'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { loadAccounts } = require('./config');
const { saveSessionCookies } = require('./qr-cookies');

async function registerQrAccount(configPath, { session, name, idFactory } = {}, deps = {}) {
  const accountName = typeof name === 'string' ? name.trim() : '';
  if (!accountName) throw new Error('Nama akun wajib diisi.');
  const io = deps.fs || fs;
  const source = await io.readFile(configPath, 'utf8');
  let raw;
  try { raw = JSON.parse(source); } catch { throw new Error('Configuration could not be read as JSON'); }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Configuration root must be a JSON object');
  const accounts = loadAccounts(configPath, { requireFile: true });
  const configured = Array.isArray(raw.ACCOUNTS) ? raw.ACCOUNTS : [];
  const ids = new Set(accounts.map(item => item.id));
  const usedPaths = new Set(accounts.map(item => path.resolve(item.cookiesFile)));
  let id, relativeCookieFile, destination, nextNumericId = 1;
  for (let attempts = 0; attempts < 100; attempts++) {
    if (idFactory) id = idFactory();
    else {
      while (ids.has(String(nextNumericId))) nextNumericId++;
      id = String(nextNumericId++);
    }
    if (typeof id !== 'string' || !/^[a-z0-9_-]{1,24}$/.test(id) || ids.has(id)) continue;
    relativeCookieFile = path.join('sessions', `${id}.json`);
    destination = path.resolve(path.dirname(configPath), relativeCookieFile);
    if (usedPaths.has(destination)) continue;
    try { await io.access(destination); } catch (error) { if (error.code === 'ENOENT') break; throw error; }
    destination = null;
  }
  if (!destination) throw new Error('Tidak dapat membuat ID akun atau file sesi yang unik.');
  const next = { ...raw };
  if (!Array.isArray(raw.ACCOUNTS)) {
    const old = accounts[0];
    next.ACCOUNTS = [{
      ID: old.id, NAME: old.name,
      COOKIES_FILE: old.cookiesFile,
      TARGET_USERS: [...old.targetUsers], MESSAGE_TO_SEND: old.messageToSend,
      TARGET_SEND_TIME_HM: [old.targetSendTime.hour, old.targetSendTime.minute],
    }];
  } else next.ACCOUNTS = [...raw.ACCOUNTS];
  next.ACCOUNTS.push({ ID: id, NAME: accountName, COOKIES_FILE: relativeCookieFile, TARGET_USERS: [], MESSAGE_TO_SEND: '🔥', TARGET_SEND_TIME_HM: [12, 0] });
  const temp = `${configPath}.qr-${randomUUID()}.tmp`;
  let saved = false;
  try {
    await (deps.save || saveSessionCookies)(destination, session, { exclusive: true });
    saved = true;
    const handle = await io.open(temp, 'wx', 0o600);
    try { await handle.writeFile(`${JSON.stringify(next, null, 2)}\n`, 'utf8'); }
    finally { await handle.close(); }
    const current = await io.readFile(configPath, 'utf8');
    if (current !== source) throw new Error('Konfigurasi berubah selama login QR; akun tidak didaftarkan. Jalankan login QR kembali.');
    await io.rename(temp, configPath);
  } catch (error) {
    await io.unlink(temp).catch(() => {});
    if (saved) await io.unlink(destination).catch(() => {});
    throw error;
  }
  return { id, name: accountName, cookiesFile: relativeCookieFile, migratedLegacy: !Array.isArray(raw.ACCOUNTS) };
}

module.exports = { registerQrAccount };
