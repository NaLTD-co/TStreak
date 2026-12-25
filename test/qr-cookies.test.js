'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { selectSessionCookies, saveSessionCookies } = require('../src/qr-cookies');

const session = { name: 'sessionid', value: 'test-session', path: '/', domain: '.tiktok.com', expires: -1 };

test('selects only allowlisted, unexpired TikTok cookies usable by the loader', () => {
  const result = selectSessionCookies([
    session,
    { ...session, name: 'sid_tt', value: 'valid-sid', domain: 'www.tiktok.com', expires: 2_000 },
    { ...session, name: 'sid_tt', value: 'wrong-sid', domain: 'tiktok.com.example' },
    { ...session, name: 'unneeded', value: 'not-for-the-bot' },
    { ...session, name: 'ttwid', expires: 999 },
    { ...session, name: 'uid_tt', path: '/login' },
    { ...session, name: 'odin_tt', value: 'unsafe; value' },
    { ...session, name: 'msToken', partitionKey: { topLevelSite: 'https://other.example' } },
  ], { now: 1_000_000 });
  assert.deepEqual(result, [
    { name: 'sessionid', value: 'test-session', path: '/', domain: '.tiktok.com' },
    { name: 'sid_tt', value: 'valid-sid', path: '/', domain: 'www.tiktok.com' },
  ]);
});

test('requires a valid and unambiguous sessionid', () => {
  assert.equal(selectSessionCookies([{ ...session, name: 'sid_tt' }]), null);
  assert.equal(selectSessionCookies([{ ...session, value: '' }]), null);
  assert.equal(selectSessionCookies([session, { ...session, value: 'other', domain: 'www.tiktok.com' }]), null);
});

async function tempDir(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'qr-cookie-test-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}

test('writes a loader-compatible array and backs up the old bytes', async t => {
  const dir = await tempDir(t);
  const file = path.join(dir, 'custom.json');
  const old = ' [{"name":"sessionid","value":"old-session"}]\n';
  await fs.writeFile(file, old);
  const { backupPath } = await saveSessionCookies(file, selectSessionCookies([session]));
  assert.match(path.basename(backupPath), /^custom\.json\.qr-.+\.bak$/);
  assert.equal(await fs.readFile(backupPath, 'utf8'), old);
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(TIKTOK_|WRITE_ENV_FILE$|NODE_OPTIONS$)/i.test(key)));
  const result = execFileSync(process.execPath, ['-e', `
    const { loadAuth } = require(process.argv[1]);
    const auth = loadAuth({ folder: process.argv[2], cookiePath: process.argv[3] });
    process.stdout.write(auth.cookies.sessionid);
  `, require.resolve('../src/auth'), dir, file], { env, encoding: 'utf8' });
  assert.equal(result, 'test-session');
});

test('failed replacement preserves the previous file and removes staging', async t => {
  const dir = await tempDir(t);
  const file = path.join(dir, 'cookies.json');
  await fs.writeFile(file, 'previous session bytes');
  await assert.rejects(saveSessionCookies(file, selectSessionCookies([session]), {
    rename: async () => { throw new Error('test rename failure'); },
  }), /test rename failure/);
  assert.equal(await fs.readFile(file, 'utf8'), 'previous session bytes');
  const names = await fs.readdir(dir);
  assert.equal(names.filter(name => name.endsWith('.bak')).length, 1);
  assert.equal(names.some(name => name.endsWith('.tmp')), false);
});

test('does not replace existing login data with an incomplete session', async t => {
  const dir = await tempDir(t);
  const file = path.join(dir, 'cookies.json');
  await fs.writeFile(file, 'previous session bytes');
  await assert.rejects(saveSessionCookies(file, []), /sessionid/);
  assert.equal(await fs.readFile(file, 'utf8'), 'previous session bytes');
  assert.deepEqual(await fs.readdir(dir), ['cookies.json']);
});
