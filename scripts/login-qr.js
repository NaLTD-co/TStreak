'use strict';
const path = require('node:path');
const { loadAccounts } = require('../src/config');
const { runQrLogin } = require('../src/qr-login');
const { registerQrAccount } = require('../src/account-registration');
const { readAccountName } = require('../src/terminal-prompts');
const qr = require('qrcode-terminal');

function renderQr(payload) {
  return new Promise((resolve, reject) => qr.generate(payload, { small: true }, output => {
    if (typeof output !== 'string' || !output.trim()) return reject(new Error('QR terminal tidak dapat dirender.'));
    process.stdout.write(`${output}\n`);
    resolve();
  }));
}

function printQrLink(payload) {
  console.log('\nPERINGATAN: URL berikut adalah kredensial login sementara. Jangan bagikan.');
  console.log(`Buka URL QR ini di perangkat lain:\n${payload}\n`);
}

async function main() {
  let config;
  try {
    [config] = loadAccounts(undefined, { requireFile: true });
  }
  catch (error) {
    console.error(`Konfigurasi bot tidak valid: ${error.message}`);
    process.exitCode = 2;
    return;
  }
  const controller = new AbortController();
  const stop = signal => controller.abort(new Error(`Login dibatalkan (${signal}).`));
  const onInt = () => stop('Ctrl+C');
  const onTerm = () => stop('SIGTERM');
  process.once('SIGINT', onInt);
  process.once('SIGTERM', onTerm);
  console.log('Menyiapkan QR TikTok di terminal dengan Chrome/Brave.');
  try {
    let session;
    await runQrLogin({ cookieFile: 'pending-session.json', signal: controller.signal, renderQr, onQrLink: printQrLink,
      onStatus: text => console.error(text) }, {
      save: async (_file, value) => { session = value; return { backupPath: null }; },
    });
    process.stdout.write('Masukkan nama untuk akun TikTok ini: ');
    const name = await readAccountName();
    const account = await registerQrAccount(path.join('data', 'config.json'), { session, name });
    console.log(`Login QR berhasil. Akun ${account.id} (${account.name}) ditambahkan dan menunggu target di Telegram.`);
    console.log('Pilih akun dengan /use <id>, lalu tambahkan target dengan /add <username>.');
  } catch (error) {
    if (controller.signal.aborted) console.error('Login QR dibatalkan.');
    else if (/TIKTOK_CHROME_PATH|Chrome atau Brave|Jendela login|DevTools|browser|QR TikTok|Payload QR|Canvas QR|QR terminal/i.test(error.message)) {
      console.error(error.message);
    } else console.error('Login QR gagal. Periksa browser dan coba lagi.');
    process.exitCode = 1;
  } finally {
    process.removeListener('SIGINT', onInt);
    process.removeListener('SIGTERM', onTerm);
  }
}

main().catch(() => {
  console.error('Login QR gagal.');
  process.exitCode = 1;
});
