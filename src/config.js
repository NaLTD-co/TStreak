'use strict';
const fs = require('node:fs');
const path = require('node:path');

const CONFIG_PATH = path.join('data', 'config.json');
const DEFAULT_MESSAGE = '🔥';
const text = v => (typeof v === 'string' ? v : '');
function bool(v, name) {
  if (typeof v !== 'boolean') throw new Error(`${name} must be true or false`);
  return v;
}
function uniqueUsers(value) {
  if (!Array.isArray(value)) throw new Error('TARGET_USERS must be an array');
  const users = [], seen = new Set();
  for (const item of value) {
    const u = text(item).trim();
    const key = u.toLowerCase();
    if (u && !seen.has(key)) { seen.add(key); users.push(u); }
  }
  return users;
}
function parseTime(value) {
  if (!Array.isArray(value) || value.length !== 2) throw new Error('TARGET_SEND_TIME_HM must be [hour, minute]');
  const h = Number(value[0]), m = Number(value[1]);
  if (!Number.isInteger(h) || !Number.isInteger(m) || h < 0 || h > 23 || m < 0 || m > 59) {
    throw new Error('TARGET_SEND_TIME_HM must be [hour, minute]');
  }
  return { hour: h, minute: m };
}
function resolvePath(value, configPath) {
  const p = text(value) || '.';
  if (path.isAbsolute(p)) return p;
  const parts = p.split(/[\\/]/).filter(Boolean);
  if (parts[0] === 'data') return p;
  return path.join(path.dirname(configPath), p);
}
function readJsonObject(p, { requireFile = false } = {}) {
  if (!requireFile && !fs.existsSync(p)) {
    const example = path.join(path.dirname(p), 'config.example.json');
    if (fs.existsSync(example)) p = example;
    else return {};
  }
  let data;
  try { data = JSON.parse(fs.readFileSync(p, 'utf8')); }
  catch (error) {
    if (requireFile && error.code === 'ENOENT') throw new Error(`Missing configuration file: ${p}`);
    throw new Error('Configuration could not be read as JSON');
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Configuration root must be a JSON object');
  return data;
}

class BotConfig {
  constructor(o = {}) {
    this.testMode = o.testMode ?? false;
    this.targetUsers = o.targetUsers ?? [];
    this.messageToSend = o.messageToSend || DEFAULT_MESSAGE;
    this.targetSendTime = o.targetSendTime ?? { hour: 12, minute: 0 };
    this.cookiesFile = o.cookiesFile ?? path.join('data', 'cookies.json');
    this.logFilename = o.logFilename ?? path.join('data', 'tiktok_bot.log');
  }
  static load(p = CONFIG_PATH) {
    return BotConfig.fromLegacy(readJsonObject(p), p);
  }
  static fromLegacy(v, p) {
    return new BotConfig({
      testMode: bool(v.TEST_MODE ?? false, 'TEST_MODE'),
      targetUsers: uniqueUsers(v.TARGET_USERS ?? []),
      messageToSend: text(v.MESSAGE_TO_SEND) || DEFAULT_MESSAGE,
      targetSendTime: parseTime(v.TARGET_SEND_TIME_HM ?? [12, 0]),
      cookiesFile: resolvePath(v.COOKIES_FILE ?? 'cookies.json', p),
      logFilename: resolvePath(v.LOG_FILENAME ?? path.join('data', 'tiktok_bot.log'), p),
    });
  }
}

function loadAccounts(p = CONFIG_PATH, options) {
  const raw = readJsonObject(p, options);
  if (!Object.hasOwn(raw, 'ACCOUNTS')) {
    return [Object.assign(BotConfig.fromLegacy(raw, p), { id: 'default', name: 'Default', legacy: true })];
  }
  if (!Array.isArray(raw.ACCOUNTS) || !raw.ACCOUNTS.length) throw new Error('ACCOUNTS must be a nonempty array');
  const testMode = bool(raw.TEST_MODE ?? false, 'TEST_MODE');
  const logFilename = resolvePath(raw.LOG_FILENAME ?? path.join('data', 'tiktok_bot.log'), p);
  const ids = new Set(), files = new Set();
  return raw.ACCOUNTS.map((v, i) => {
    const section = `ACCOUNTS[${i}]`;
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error(`${section} must be an object`);
    const id = text(v.ID);
    if (!/^[a-z0-9_-]{1,24}$/.test(id) || ids.has(id)) throw new Error(`${section}.ID must be unique and match [a-z0-9_-]{1,24}`);
    ids.add(id);
    const name = text(v.NAME).trim();
    if (!name || name.length > 60 || /[\r\n]/.test(name)) throw new Error(`${section}.NAME must have 1–60 characters on one line`);
    if (!text(v.COOKIES_FILE).trim() || text(v.COOKIES_FILE).includes('\0')) throw new Error(`${section}.COOKIES_FILE must be a file path`);
    const cookiesFile = path.resolve(path.dirname(p), v.COOKIES_FILE.trim());
    let canonical = cookiesFile;
    try { canonical = fs.realpathSync(cookiesFile); } catch {}
    if (process.platform === 'win32') canonical = canonical.toLowerCase();
    if (files.has(canonical)) throw new Error(`${section}.COOKIES_FILE is already used by another account`);
    files.add(canonical);
    if (!Array.isArray(v.TARGET_USERS) || v.TARGET_USERS.some(u => !text(u).trim())) throw new Error(`${section}.TARGET_USERS must be an array of nonempty strings`);
    if (!text(v.MESSAGE_TO_SEND).trim()) throw new Error(`${section}.MESSAGE_TO_SEND must not be empty`);
    if (!Array.isArray(v.TARGET_SEND_TIME_HM) || !v.TARGET_SEND_TIME_HM.every(Number.isInteger)) throw new Error(`${section}.TARGET_SEND_TIME_HM must contain integers`);
    return Object.assign(new BotConfig({
      testMode, logFilename, cookiesFile, targetUsers: uniqueUsers(v.TARGET_USERS),
      messageToSend: v.MESSAGE_TO_SEND, targetSendTime: parseTime(v.TARGET_SEND_TIME_HM),
    }), { id, name, legacy: false });
  });
}
function isAccountActive(config) { return config.legacy !== false || config.targetUsers.length > 0; }
module.exports = { BotConfig, CONFIG_PATH, loadAccounts, isAccountActive };
