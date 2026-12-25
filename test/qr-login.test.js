'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { runQrLogin } = require('../src/qr-login');

const cookies = [{ name: 'sessionid', value: 'test-session', domain: '.tiktok.com', path: '/' }];

test('waits for QR approval and saves cookies to the configured path once', async () => {
  let reads = 0, saves = 0, closes = 0, savedFile, selected;
  const result = await runQrLogin({ cookieFile: 'data/private-cookies.json', pollMs: 0 }, {
    launch: async () => ({
      readQrPayload: async () => 'synthetic-payload',
      readCookies: async () => ++reads < 2 ? [] : cookies,
      close: async () => { closes += 1; },
    }),
    select: value => value.length ? value : null,
    save: async (file, value) => { saves += 1; savedFile = file; selected = value; return { backupPath: null }; },
    renderQr: () => {},
    delay: async () => {},
  });
  assert.equal(reads, 2);
  assert.equal(saves, 1);
  assert.equal(closes, 1);
  assert.equal(savedFile, 'data/private-cookies.json');
  assert.deepEqual(selected, cookies);
  assert.deepEqual(result, { backupPath: null });
});

test('renders each changed terminal QR payload once and never logs its contents', async () => {
  let reads = 0;
  const rendered = [], statuses = [];
  const result = await runQrLogin({
    cookieFile: 'data/private-cookies.json', timeoutMs: 1000, pollMs: 0,
    renderQr: value => rendered.push(value), onStatus: text => statuses.push(text),
  }, {
    launch: async () => ({
      readQrPayload: async () => reads < 2 ? 'synthetic-qr-a' : 'synthetic-qr-b',
      readCookies: async () => ++reads < 3 ? [] : cookies,
      close: async () => {},
    }),
    select: value => value.length ? value : null,
    save: async () => ({ backupPath: null }),
    delay: async () => {},
  });
  assert.deepEqual(rendered, ['synthetic-qr-a', 'synthetic-qr-b']);
  assert.ok(statuses.length > 0);
  assert.equal(statuses.join('\n').includes('synthetic-qr'), false);
  assert.deepEqual(result, { backupPath: null });
});

test('reports each changed QR link once without putting it in status text', async () => {
  let reads = 0;
  const links = [], statuses = [];
  await runQrLogin({
    cookieFile: 'data/private-cookies.json', timeoutMs: 1000, pollMs: 0,
    renderQr: () => {}, onQrLink: value => links.push(value), onStatus: text => statuses.push(text),
  }, {
    launch: async () => ({
      readQrPayload: async () => reads < 2 ? 'https://www.tiktok.com/login/qrcode?token=a' : 'https://www.tiktok.com/login/qrcode?token=b',
      readCookies: async () => ++reads < 3 ? [] : cookies,
      close: async () => {},
    }),
    select: value => value.length ? value : null,
    save: async () => ({ backupPath: null }),
    delay: async () => {},
  });
  assert.deepEqual(links, [
    'https://www.tiktok.com/login/qrcode?token=a',
    'https://www.tiktok.com/login/qrcode?token=b',
  ]);
  assert.equal(statuses.join('\n').includes('token='), false);
});

test('does not save cookies when the browser cannot provide a TikTok QR payload', async () => {
  let saves = 0, closes = 0;
  await assert.rejects(runQrLogin({ cookieFile: 'private.json' }, {
    launch: async () => ({
      readQrPayload: async () => { throw new Error('QR TikTok tidak ditemukan.'); },
      readCookies: async () => cookies,
      close: async () => { closes += 1; },
    }),
    save: async () => { saves += 1; },
    renderQr: () => {},
  }), /QR TikTok tidak ditemukan/);
  assert.equal(saves, 0);
  assert.equal(closes, 1);
});

test('reports when sessionid arrives after QR approval without exposing its value', async () => {
  let now = 0, reads = 0;
  const statuses = [];
  const result = await runQrLogin({
    cookieFile: 'private.json', timeoutMs: 60_000, pollMs: 10_000, statusIntervalMs: 10_000,
    renderQr: () => {}, onStatus: text => statuses.push(text),
  }, {
    now: () => now,
    launch: async () => ({
      readQrPayload: async () => 'synthetic-qr',
      readCookies: async () => ++reads < 2 ? [] : cookies,
      close: async () => {},
    }),
    select: value => value.length ? value : null,
    save: async () => ({ backupPath: null }),
    delay: async ms => { now += ms; },
  });
  assert.deepEqual(result, { backupPath: null });
  assert.match(statuses.join('\n'), /belum menerima cookie sessionid/i);
  assert.match(statuses.join('\n'), /sessionid sudah diterima/i);
  assert.doesNotMatch(statuses.join('\n'), /test-session/);
});

test('timeout does not save a partial session and closes the browser', async () => {
  let saves = 0, closes = 0;
  await assert.rejects(runQrLogin({ cookieFile: 'ignored.json', timeoutMs: 0 }, {
    launch: async () => ({ readQrPayload: async () => 'synthetic-payload', readCookies: async () => [], close: async () => { closes += 1; } }),
    save: async () => { saves += 1; }, delay: async () => {}, renderQr: () => {},
  }), /waktu login QR habis/i);
  assert.equal(saves, 0);
  assert.equal(closes, 1);
});

test('cancellation while waiting does not save and closes the browser', async () => {
  const controller = new AbortController();
  let saves = 0, closes = 0;
  await assert.rejects(runQrLogin({ cookieFile: 'ignored.json', signal: controller.signal }, {
    launch: async () => ({
      readQrPayload: async () => 'synthetic-qr',
      readCookies: async () => [],
      close: async () => { closes += 1; },
    }),
    save: async () => { saves += 1; },
    renderQr: () => {},
    delay: async (_ms, { signal }) => {
      controller.abort(new Error('stop requested'));
      signal.throwIfAborted();
    },
  }), /stop requested/);
  assert.equal(saves, 0);
  assert.equal(closes, 1);
});

test('save failure still closes the browser and preserves the error', async () => {
  let closes = 0;
  await assert.rejects(runQrLogin({ cookieFile: 'ignored.json' }, {
    launch: async () => ({ readCookies: async () => cookies, readQrPayload: async () => 'synthetic-qr', close: async () => { closes += 1; } }),
    select: value => value,
    renderQr: () => {},
    save: async () => { throw new Error('storage unavailable'); },
  }), /storage unavailable/);
  assert.equal(closes, 1);
});

test('the package script runs the standalone CLI without starting the bot', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'qr-cli-test-'));
  try {
  await fs.mkdir(path.join(dir, 'data'));
  await fs.writeFile(path.join(dir, 'package.json'), JSON.stringify({
    scripts: { 'login:qr': `node "${path.join(process.cwd(), 'scripts', 'login-qr.js')}"` },
  }));
  await fs.writeFile(path.join(dir, 'data', 'config.json'), JSON.stringify({ COOKIES_FILE: 'private.json' }));
  const browser = path.join(dir, 'does-not-exist.exe');
  const run = spawnSync(process.execPath, [path.join(process.cwd(), 'scripts', 'login-qr.js')], {
    cwd: dir, encoding: 'utf8', timeout: 10_000,
    env: { ...process.env, TIKTOK_CHROME_PATH: browser, RUN_ON_START: '1' },
  });
  assert.notEqual(run.status, 0);
  assert.equal(JSON.parse(readFileSync(path.join(process.cwd(), 'package.json'), 'utf8')).scripts['login:qr'], 'node scripts/login-qr.js');
  assert.equal(JSON.parse(readFileSync(path.join(process.cwd(), 'package.json'), 'utf8')).scripts['login:manual'], 'node scripts/login-manual.js');
  assert.match(run.stderr + run.stdout, /TIKTOK_CHROME_PATH/);
  assert.doesNotMatch(run.stderr + run.stdout, /Service running|Executing cycle|Startup cycle/);
  assert.equal(await fs.stat(path.join(dir, 'data', 'private.json')).catch(() => null), null);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});
