'use strict';
const path = require('node:path');
const { loadAccounts } = require('../src/config');
const { selectSessionCookies } = require('../src/qr-cookies');
const { readPastedCookieArray } = require('../src/manual-cookie-input');
const { readAccountName } = require('../src/terminal-prompts');
const { registerQrAccount } = require('../src/account-registration');

async function main() {
  try { loadAccounts(undefined, { requireFile: true }); }
  catch (error) {
    console.error(`Konfigurasi bot tidak valid: ${error.message}`);
    process.exitCode = 2;
    return;
  }
  try {
    const session = selectSessionCookies(await readPastedCookieArray());
    process.stdout.write('Masukkan nama untuk akun TikTok ini: ');
    const name = await readAccountName();
    const account = await registerQrAccount(path.join('data', 'config.json'), { session, name });
    console.log(`Cookie berhasil disimpan. Akun ${account.id} (${account.name}) terdaftar dan menunggu target.`);
    console.log('Pilih akun dengan /use <id>, lalu tambahkan target dengan /add <username>.');
  } catch (error) {
    console.error(`Login manual gagal: ${error.message}`);
    process.exitCode = 1;
  }
}

main().catch(() => { console.error('Login manual gagal.'); process.exitCode = 1; });
