'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { COOKIE_NAMES } = require('./auth');

const allowedNames = new Set(COOKIE_NAMES);
const allowedDomains = new Set(['tiktok.com', 'www.tiktok.com']);
const cookieValue = /^[\x21\x23-\x2b\x2d-\x3a\x3c-\x5b\x5d-\x7e]+$/;

function selectSessionCookies(rawCookies, { now = Date.now() } = {}) {
  if (!Array.isArray(rawCookies)) return null;
  const selected = new Map();
  const conflicting = new Set();
  for (const cookie of rawCookies) {
    if (!cookie || !allowedNames.has(cookie.name) || cookie.path !== '/' || cookie.partitionKey || cookie.partitionKeyOpaque) continue;
    const { name, value, domain, expires } = cookie;
    if (typeof domain !== 'string' || !allowedDomains.has(domain.toLowerCase().replace(/^\./, ''))) continue;
    if (typeof value !== 'string' || !cookieValue.test(value)) continue;
    if (expires != null && expires !== -1 && (!Number.isFinite(expires) || expires * 1_000 <= now)) continue;
    if (selected.has(name) && selected.get(name).value !== value) conflicting.add(name);
    if (!selected.has(name)) selected.set(name, { name, value, path: '/', domain });
  }
  if (conflicting.has('sessionid') || !selected.has('sessionid')) return null;
  return [...selected.values()].filter(cookie => !conflicting.has(cookie.name));
}

async function saveSessionCookies(file, cookies, { rename = fs.rename, link = fs.link, signal, exclusive = false } = {}) {
  const session = selectSessionCookies(cookies);
  if (!session) throw new Error('Sesi QR tidak memiliki sessionid yang valid.');
  const destination = path.resolve(file);
  await fs.mkdir(path.dirname(destination), { recursive: true, mode: 0o700 });
  const prefix = `${destination}.qr-${randomUUID()}`;
  const staging = `${prefix}.tmp`;
  let staged = false;
  let backupPath = null;
  try {
    signal?.throwIfAborted();
    const previous = await fs.lstat(destination).catch(error => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    if (exclusive && previous) throw new Error('File cookie tujuan sudah ada; tidak ada file yang ditimpa.');
    if (previous && !previous.isFile()) throw new Error('Tujuan penyimpanan cookie bukan file biasa.');
    const handle = await fs.open(staging, 'wx', 0o600);
    staged = true;
    try { await handle.writeFile(`${JSON.stringify(session, null, 2)}\n`, 'utf8'); }
    finally { await handle.close(); }
    if (previous) {
      const bytes = await fs.readFile(destination);
      const backup = await fs.open(`${prefix}.bak`, 'wx', 0o600);
      backupPath = `${prefix}.bak`;
      try {
        try { await backup.writeFile(bytes); }
        finally { await backup.close(); }
      } catch (error) {
        await fs.unlink(backupPath);
        throw error;
      }
    }
    signal?.throwIfAborted();
    if (exclusive) {
      await link(staging, destination);
      try { await fs.unlink(staging); }
      catch (error) { await fs.unlink(destination).catch(() => {}); throw error; }
      staged = false;
    } else {
      await rename(staging, destination);
      staged = false;
    }
    return { backupPath };
  } finally {
    if (staged) await fs.unlink(staging);
  }
}

module.exports = { selectSessionCookies, saveSessionCookies };
