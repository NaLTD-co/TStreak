'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');

const QR_URL = 'https://www.tiktok.com/login/qrcode';
const executable = file => {
  try { return fs.statSync(file).isFile() && fs.accessSync(file, fs.constants.X_OK) === undefined; }
  catch { return false; }
};

function findBrowser({ env = process.env, platform = process.platform, isExecutable = executable } = {}) {
  const override = env.TIKTOK_CHROME_PATH?.trim();
  if (override) {
    const file = path.resolve(override.replace(/^"(.*)"$/, '$1'));
    if (!isExecutable(file)) throw new Error('TIKTOK_CHROME_PATH tidak menunjuk ke executable Chrome atau Brave.');
    return file;
  }
  const windows = platform === 'win32';
  const fromPath = (env.PATH || env.Path || '').split(windows ? ';' : ':').filter(Boolean);
  const names = windows ? ['chrome.exe', 'brave.exe'] : ['google-chrome', 'google-chrome-stable', 'brave-browser', 'brave'];
  const candidates = windows
    ? [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA].filter(Boolean).flatMap(dir => [
      path.join(dir, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(dir, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
    ]) : platform === 'darwin' ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser'] : [];
  return [...candidates, ...fromPath.flatMap(dir => names.map(name => path.resolve(dir, name)))].find(isExecutable) ?? null;
}

async function connect(url, { signal, timeoutMs }) {
  const WebSocket = require('ws');
  signal?.throwIfAborted();
  const socket = new WebSocket(url, { handshakeTimeout: timeoutMs, maxPayload: 2 * 1024 * 1024 });
  socket.on('error', () => {});
  try { await once(socket, 'open', { signal }); }
  catch (error) {
    socket.terminate();
    signal?.throwIfAborted();
    throw new Error('Tidak dapat terhubung ke DevTools browser.');
  }
  let nextId = 0;
  return {
    request(method, { signal, timeoutMs = 5_000, params = {}, sessionId } = {}) {
      signal?.throwIfAborted();
      if (socket.readyState !== WebSocket.OPEN) throw new Error('Jendela login ditutup.');
      const id = ++nextId;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => finish(new Error('DevTools browser tidak merespons.')), timeoutMs);
        const aborted = () => finish(signal.reason);
        const disconnected = () => finish(new Error('Jendela login ditutup.'));
        function finish(error, result) {
          clearTimeout(timer);
          socket.off('message', onMessage);
          socket.off('close', disconnected);
          signal?.removeEventListener('abort', aborted);
          if (error) reject(error);
          else resolve(result);
        }
        function onMessage(buffer) {
          let message;
          try { message = JSON.parse(buffer.toString()); } catch { return; }
          if (message?.id !== id) return;
          if (message.error) finish(new Error('DevTools browser menolak permintaan login.'));
          else finish(null, message.result);
        }
        socket.on('message', onMessage);
        socket.once('close', disconnected);
        signal?.addEventListener('abort', aborted, { once: true });
        socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }), error => { if (error) disconnected(); });
      });
    },
    close() { socket.terminate(); },
  };
}

async function launchQrBrowser({ signal }, deps = {}) {
  signal?.throwIfAborted();
  const file = (deps.findBrowser || findBrowser)();
  if (!file) throw new Error('Chrome atau Brave tidak ditemukan. Pasang salah satunya atau atur TIKTOK_CHROME_PATH.');
  const profile = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'tiktok-qr-'));
  const startupMs = deps.startupMs ?? 20_000;
  let child, devtools, shutdown;
  let exited = false;
  let spawnFailed = false;
  let finishExit;
  const exit = new Promise(resolve => { finishExit = resolve; });
  const onExit = () => { exited = true; finishExit(); };
  const close = () => shutdown ??= (async () => {
    if (devtools) {
      if (!exited) { try { await devtools.request('Browser.close', { timeoutMs: 1_000 }); } catch {} }
      devtools.close();
    }
    if (child && !exited && devtools) await Promise.race([exit, delay(1_000, undefined, { ref: false })]);
    if (child && !exited) {
      child.kill();
      await Promise.race([exit, delay(3_000)]);
      if (!exited) {
        child.kill('SIGKILL');
        await Promise.race([exit, delay(2_000)]);
      }
    }
    if (child && !exited) throw new Error('Browser login tidak dapat ditutup; profil sementara belum dihapus.');
    try { await fs.promises.rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
    catch { throw new Error('Profil sementara browser tidak dapat dihapus.'); }
  })();
  try {
    signal?.throwIfAborted();
    child = (deps.spawn || spawn)(file, [
      `--user-data-dir=${profile}`, '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0',
      '--no-first-run', '--no-default-browser-check', '--new-window', QR_URL,
    ], { shell: false, stdio: 'ignore' });
    child.once('exit', onExit);
    child.on('error', () => { if (!child.pid) { spawnFailed = true; onExit(); } });
    const deadline = Date.now() + startupMs;
    do {
      signal?.throwIfAborted();
      if (spawnFailed) throw new Error('Chrome atau Brave tidak dapat dijalankan.');
      if (exited) throw new Error('Jendela login ditutup.');
      let activePort = '';
      try { activePort = await fs.promises.readFile(path.join(profile, 'DevToolsActivePort'), 'utf8'); }
      catch (error) { if (error.code !== 'ENOENT') throw new Error('Tidak dapat membaca konfigurasi DevTools browser.'); }
      const match = /^(\d{1,5})\r?\n(\/devtools\/browser\/[a-z\d-]+)\s*$/i.exec(activePort);
      if (match && Number(match[1]) > 0 && Number(match[1]) <= 65535) {
        devtools = await (deps.connect || connect)(`ws://127.0.0.1:${Number(match[1])}${match[2]}`, {
          signal, timeoutMs: Math.max(1, deadline - Date.now()),
        });
        break;
      }
      await delay(deps.pollMs ?? 100, undefined, { signal });
    } while (Date.now() < deadline);
    signal?.throwIfAborted();
    if (!devtools) throw new Error('DevTools browser tidak siap. Coba jalankan login QR lagi.');
    const targets = await devtools.request('Target.getTargets', { signal });
    const page = targets?.targetInfos?.find(target => target.type === 'page' && target.url.startsWith(QR_URL));
    if (!page) throw new Error('Halaman QR TikTok tidak ditemukan di browser headless.');
    const attached = await devtools.request('Target.attachToTarget', {
      signal, params: { targetId: page.targetId, flatten: true },
    });
    if (typeof attached?.sessionId !== 'string') throw new Error('Tidak dapat membaca halaman QR TikTok.');
    const pageSession = attached.sessionId;
    return {
      async readQrPayload() {
        signal?.throwIfAborted();
        if (exited) throw new Error('Browser login ditutup.');
        const expression = `(() => {
          const canvas = [...document.querySelectorAll('canvas')].find(item => item.width > 0 && item.height > 0);
          if (!canvas) return null;
          const context = canvas.getContext('2d', { willReadFrequently: true });
          if (!context) return null;
          const image = context.getImageData(0, 0, canvas.width, canvas.height);
          return { width: image.width, height: image.height, data: Array.from(image.data) };
        })()`;
        const result = await devtools.request('Runtime.evaluate', {
          signal, sessionId: pageSession, params: { expression, returnByValue: true, awaitPromise: true },
        });
        const image = result?.result?.value;
        if (image === null) return null;
        if (!image || !Number.isInteger(image.width) || !Number.isInteger(image.height) || !Array.isArray(image.data)) {
          throw new Error('Canvas QR TikTok tidak dapat dibaca dari halaman. Coba lagi nanti.');
        }
        let value;
        try { value = (deps.decodeQr || (pixels => require('jsqr')(new Uint8ClampedArray(pixels.data), pixels.width, pixels.height))) (image); }
        catch { throw new Error('QR TikTok tidak dapat didekode dari canvas. Coba lagi nanti.'); }
        const payload = typeof value === 'string' ? value : value?.data;
        if (payload == null) return null;
        if (typeof payload !== 'string' || !payload.trim()) throw new Error('QR TikTok belum tersedia di halaman. Coba lagi nanti.');
        return payload;
      },
      async readCookies() {
        signal?.throwIfAborted();
        if (exited) throw new Error('Jendela login ditutup.');
        const result = await devtools.request('Storage.getCookies', { signal });
        if (!Array.isArray(result?.cookies)) throw new Error('DevTools tidak mengembalikan data sesi login.');
        return result.cookies;
      },
      close,
    };
  } catch (error) {
    await close();
    signal?.throwIfAborted();
    throw error;
  }
}

module.exports = { findBrowser, launchQrBrowser };
