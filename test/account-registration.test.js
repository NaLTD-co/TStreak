'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { registerQrAccount } = require('../src/account-registration');
const dirs = [];
test.after(async () => { for (const dir of dirs) await fs.rm(dir, { recursive: true, force: true }); });

async function fixture(t, initial) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'account-register-'));
  dirs.push(dir);
  const configPath = path.join(dir, 'data', 'config.json');
  await fs.mkdir(path.dirname(configPath));
  if (initial !== undefined) await fs.writeFile(configPath, JSON.stringify(initial));
  return { dir, configPath };
}
const session = [{ name: 'sessionid', value: 'synthetic-cookie', domain: '.tiktok.com', path: '/' }];

test('rejects missing and invalid config without writing session files', async t => {
  for (const initial of [undefined, 'invalid-json']) {
    const f = await fixture(t, initial);
    if (initial === 'invalid-json') await fs.writeFile(f.configPath, initial);
    await assert.rejects(registerQrAccount(f.configPath, { session, idFactory: () => 'new-account' }));
    assert.deepEqual(await fs.readdir(path.join(f.dir, 'data')), initial === undefined ? [] : ['config.json']);
  }
});

test('allocates the lowest unused numeric ID and persists the supplied name', async t => {
  const f = await fixture(t, { BOT_TOKEN: 'synthetic', ACCOUNTS: [
    { ID: '1', NAME: 'First', COOKIES_FILE: 'old.json', TARGET_USERS: ['u'], MESSAGE_TO_SEND: 'x', TARGET_SEND_TIME_HM: [7, 0] },
    { ID: '3', NAME: 'Third', COOKIES_FILE: 'third.json', TARGET_USERS: [], MESSAGE_TO_SEND: 'x', TARGET_SEND_TIME_HM: [7, 0] },
  ] });
  const result = await registerQrAccount(f.configPath, { session, name: '  New account  ' });
  assert.equal(result.id, '2');
  assert.equal(result.name, 'New account');
  const saved = JSON.parse(await fs.readFile(f.configPath, 'utf8'));
  assert.equal(saved.BOT_TOKEN, 'synthetic');
  assert.deepEqual(saved.ACCOUNTS.map(row => row.ID), ['1', '3', '2']);
  assert.equal(saved.ACCOUNTS[2].NAME, 'New account');
  assert.deepEqual(saved.ACCOUNTS[2].TARGET_USERS, []);
  assert.deepEqual(JSON.parse(await fs.readFile(path.resolve(path.dirname(f.configPath), result.cookiesFile), 'utf8')), session);
});

test('rejects an empty account name before writing session data', async t => {
  const f = await fixture(t, { BOT_TOKEN: 'synthetic', ACCOUNTS: [{ ID: '8', NAME: 'Existing', COOKIES_FILE: 'old.json', TARGET_USERS: [], MESSAGE_TO_SEND: 'x', TARGET_SEND_TIME_HM: [7, 0] }] });
  await assert.rejects(registerQrAccount(f.configPath, { session, name: '  ' }), /nama akun/i);
  assert.deepEqual(await fs.readdir(path.join(f.dir, 'data')), ['config.json']);
});

test('migrates legacy settings and retries colliding generated IDs', async t => {
  const f = await fixture(t, { TEST_MODE: true, COOKIES_FILE: 'legacy.json', TARGET_USERS: ['legacy-user'], MESSAGE_TO_SEND: 'hello', TARGET_SEND_TIME_HM: [8, 15], TELEGRAM_BOT_TOKEN: 'synthetic' });
  await fs.writeFile(path.join(f.dir, 'data', 'legacy.json'), 'legacy-cookie');
  const ids = ['default', 'fresh'];
  const result = await registerQrAccount(f.configPath, { session, name: 'Fresh account', idFactory: () => ids.shift() });
  assert.equal(result.id, 'fresh');
  const saved = JSON.parse(await fs.readFile(f.configPath, 'utf8'));
  assert.equal(saved.TELEGRAM_BOT_TOKEN, 'synthetic');
  assert.equal(saved.TEST_MODE, true);
  assert.equal(path.resolve(path.dirname(f.configPath), saved.ACCOUNTS[0].COOKIES_FILE), path.join(f.dir, 'data', 'legacy.json'));
  assert.equal(saved.ACCOUNTS[0].TARGET_USERS[0], 'legacy-user');
  assert.equal(await fs.readFile(path.join(f.dir, 'data', 'legacy.json'), 'utf8'), 'legacy-cookie');
});
