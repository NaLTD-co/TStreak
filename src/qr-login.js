'use strict';
const { setTimeout: delay } = require('node:timers/promises');
const { launchQrBrowser } = require('./qr-browser');
const { selectSessionCookies, saveSessionCookies } = require('./qr-cookies');

async function runQrLogin({ cookieFile, signal, timeoutMs = 300_000, pollMs = 1_000, statusIntervalMs = 10_000, renderQr, onQrLink, onStatus }, deps = {}) {
  if (typeof cookieFile !== 'string' || !cookieFile.trim()) throw new Error('Lokasi file cookie belum dikonfigurasi.');
  const launch = deps.launch || launchQrBrowser;
  const select = deps.select || selectSessionCookies;
  const save = deps.save || saveSessionCookies;
  const wait = deps.delay || delay;
  const now = deps.now || Date.now;
  const render = renderQr || deps.renderQr;
  const qrLink = onQrLink || deps.onQrLink || (() => {});
  const status = onStatus || deps.onStatus || (() => {});
  if (typeof render !== 'function') throw new Error('Renderer QR terminal belum dikonfigurasi.');
  signal?.throwIfAborted();
  const browser = await launch({ signal });
  const deadline = now() + Math.max(0, timeoutMs);
  let lastPayload;
  let lastStatusAt = -Infinity;
  try {
    while (true) {
      signal?.throwIfAborted();
      if (now() >= deadline) throw new Error('Waktu login QR habis. Jalankan kembali untuk meminta QR baru.');
      const payload = await browser.readQrPayload();
      signal?.throwIfAborted();
      if (payload && payload !== lastPayload) {
        await render(payload);
        qrLink(payload);
        status('Pindai QR TikTok di atas dan setujui permintaan login.');
        lastPayload = payload;
      }
      const cookies = await browser.readCookies();
      signal?.throwIfAborted();
      const session = select(cookies);
      if (session) {
        status('Cookie sessionid sudah diterima. Menyimpan sesi login...');
        signal?.throwIfAborted();
        const result = await save(cookieFile, session, { signal });
        return result;
      }
      if (now() - lastStatusAt >= Math.max(1_000, statusIntervalMs)) {
        const hasSessionId = Array.isArray(cookies) && cookies.some(cookie => cookie?.name === 'sessionid');
        status(hasSessionId
          ? 'Cookie sessionid terlihat, tetapi belum lolos validasi sesi. Login masih menunggu.'
          : 'Menunggu persetujuan TikTok; browser belum menerima cookie sessionid.');
        lastStatusAt = now();
      }
      const remaining = deadline - now();
      await wait(Math.min(Math.max(1, pollMs), remaining), { signal });
    }
  } finally {
    await browser.close();
  }
}

module.exports = { runQrLogin };
