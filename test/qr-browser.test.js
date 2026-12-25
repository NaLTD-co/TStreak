'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const { findBrowser, launchQrBrowser } = require('../src/qr-browser');

test('invalid explicit browser path fails rather than falling back', () => {
  assert.throws(() => findBrowser({
    env: { TIKTOK_CHROME_PATH: 'missing.exe', PATH: '/bin' }, platform: 'linux',
    isExecutable: file => file === '/bin/google-chrome',
  }), /TIKTOK_CHROME_PATH/);
});

function fixture(portFile) {
  const child = new EventEmitter();
  child.exitCode = null;
  child.signalCode = null;
  child.kill = () => { child.signalCode = 'SIGTERM'; child.emit('exit', null, 'SIGTERM'); };
  const state = { child };
  state.deps = {
    findBrowser: () => 'chrome', startupMs: 40, pollMs: 5,
    spawn(file, args, opts) {
      assert.equal(file, 'chrome');
      assert.equal(opts.shell, false);
      state.args = args;
      state.profile = args.find(arg => arg.startsWith('--user-data-dir=')).slice(16);
      if (portFile) fs.writeFileSync(path.join(state.profile, 'DevToolsActivePort'), portFile);
      return child;
    },
    connect: async url => {
      assert.equal(url, 'ws://127.0.0.1:41234/devtools/browser/mock-id');
      return {
        async request(method) {
          if (method === 'Browser.close') { child.kill(); return {}; }
          if (method === 'Target.getTargets') return { targetInfos: [{ type: 'page', url: 'https://www.tiktok.com/login/qrcode', targetId: 'page-1' }] };
          if (method === 'Target.attachToTarget') return { sessionId: 'session-1' };
          if (method === 'Runtime.evaluate') return { result: { value: { width: 2, height: 2, data: [0, 0, 0, 255, 255, 255, 255, 255, 0, 0, 0, 255, 255, 255, 255, 255] } } };
          assert.equal(method, 'Storage.getCookies');
          return { cookies: [{ name: 'sessionid', value: 'test-only' }] };
        },
        close() {},
      };
    },
  };
  return state;
}

test('browser uses an isolated profile and the official QR page', async () => {
  const one = fixture('41234\n/devtools/browser/mock-id');
  const two = fixture('41234\n/devtools/browser/mock-id');
  const first = await launchQrBrowser({}, one.deps);
  try {
    const second = await launchQrBrowser({}, two.deps);
    try {
      assert.notEqual(one.profile, two.profile);
      assert.ok(one.args.includes('https://www.tiktok.com/login/qrcode'));
      assert.ok(one.args.includes('--remote-debugging-address=127.0.0.1'));
      assert.ok(one.args.includes('--remote-debugging-port=0'));
      assert.ok(!one.args.some(arg => arg.startsWith('--headless')));
      assert.ok(!one.args.includes('--no-sandbox'));
      assert.deepEqual(await first.readCookies(), [{ name: 'sessionid', value: 'test-only' }]);
    } finally { await second.close(); }
  } finally { await first.close(); }
});

test('visible browser reads the QR payload from the TikTok login page', async () => {
  const f = fixture('41234\n/devtools/browser/mock-id');
  let evaluated;
  let runtimeParams;
  f.deps.connect = async () => ({
    async request(method, params) {
      if (method === 'Browser.close') { f.child.kill(); return {}; }
      if (method === 'Target.getTargets') return { targetInfos: [{ type: 'page', url: 'https://www.tiktok.com/login/qrcode', targetId: 'page-1' }] };
      if (method === 'Target.attachToTarget') return { sessionId: 'session-1' };
      if (method === 'Runtime.evaluate') {
        evaluated = params.params.expression;
        runtimeParams = params;
        return { result: { value: { width: 2, height: 2, data: [0, 0, 0, 255, 255, 255, 255, 255, 0, 0, 0, 255, 255, 255, 255, 255] } } };
      }
      return { cookies: [] };
    },
    close() {},
  });
  f.deps.decodeQr = image => {
    assert.equal(image.width, 2);
    return 'https://www.tiktok.com/login/qrcode?token=synthetic-qr-payload';
  };
  const browser = await launchQrBrowser({}, f.deps);
  try {
    assert.ok(!f.args.some(arg => arg.startsWith('--headless')));
    assert.equal(await browser.readQrPayload(), 'https://www.tiktok.com/login/qrcode?token=synthetic-qr-payload');
    assert.match(evaluated, /canvas|getImageData/i);
    assert.equal(runtimeParams.sessionId, 'session-1');
  } finally { await browser.close(); }
});

test('startup cleans up when DevTools never becomes ready', async () => {
  const f = fixture();
  await assert.rejects(launchQrBrowser({}, f.deps), /DevTools/);
  assert.equal(fs.existsSync(f.profile), false);
  assert.equal(f.child.signalCode, 'SIGTERM');
});

test('startup cleans up when the browser exits early', async () => {
  const f = fixture();
  const spawn = f.deps.spawn;
  f.deps.spawn = (...args) => {
    const child = spawn(...args);
    queueMicrotask(() => child.kill());
    return child;
  };
  await assert.rejects(launchQrBrowser({}, f.deps), /ditutup/);
  assert.equal(fs.existsSync(f.profile), false);
});

test('close is idempotent and removes the profile after browser exit', async () => {
  const f = fixture('41234\n/devtools/browser/mock-id');
  const browser = await launchQrBrowser({}, f.deps);
  await Promise.all([browser.close(), browser.close()]);
  assert.equal(f.child.signalCode, 'SIGTERM');
  assert.equal(fs.existsSync(f.profile), false);
});
