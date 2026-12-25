'use strict';
const readline = require('node:readline');
const { selectSessionCookies } = require('./qr-cookies');

async function readPastedCookieArray({ input = process.stdin, output = process.stdout } = {}) {
  output.write('Tempel JSON cookie array. Tekan Enter pada baris kosong setelah selesai.\n');
  const lines = [];
  const reader = readline.createInterface({ input, crlfDelay: Infinity, terminal: false });
  const rawMode = Boolean(input.isTTY && typeof input.setRawMode === 'function');
  if (rawMode) input.setRawMode(true);
  try {
    for await (const line of reader) {
      if (!line.trim()) {
        if (!lines.length) continue;
        let parsed;
        try { parsed = JSON.parse(lines.join('\n')); }
        catch { throw new Error('JSON cookie tidak valid atau belum lengkap.'); }
        if (!Array.isArray(parsed)) throw new Error('Input harus berupa JSON cookie array.');
        const session = selectSessionCookies(parsed);
        if (!session) throw new Error('Cookie tidak memiliki sessionid TikTok yang valid.');
        return session;
      }
      lines.push(line);
      try {
        const parsed = JSON.parse(lines.join('\n'));
        if (!Array.isArray(parsed)) throw new Error('Input harus berupa JSON cookie array.');
        const session = selectSessionCookies(parsed);
        if (!session) throw new Error('Cookie tidak memiliki sessionid TikTok yang valid.');
        return session;
      } catch (error) {
        if (error.message.startsWith('Input harus') || error.message.startsWith('Cookie tidak')) throw error;
      }
    }
    throw new Error('Input berakhir sebelum JSON cookie lengkap diterima.');
  } finally {
    reader.close();
    if (rawMode) input.setRawMode(false);
  }
}

module.exports = { readPastedCookieArray };
