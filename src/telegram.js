'use strict';
// Telegram remote control: Bot API long polling, zero npm dependencies.
// Only IDs listed in TELEGRAM_ADMIN_IDS may run commands.
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { left } = require('./streaks');

const API = 'https://api.telegram.org';
const CONFIG_PATH = path.join('data', 'config.json');
const HELP = [
  'Available commands:',
  '/accounts: lihat daftar akun TikTok',
  '/use <id>: pilih akun untuk chat ini',
  '/status — account, session health, schedule',
  '/streaks — latest streak list',
  '/friends — list DM contacts',
  '/whois <username> — profile info',
  '/dm <username> <text> — send a one-off DM',
  '/run — run one cycle now',
  '/force — message every streak contact now',
  '/targets — show the TARGET_USERS list',
  '/add <username> — add a target',
  '/del <username> — remove a target',
  '/msg <text> — change the streak message',
  '/time HH:MM — change the daily send time',
  '/menu — show the button keyboard',
  '/hide — hide the button keyboard',
  '/logs — last 15 log lines',
  '/id — show chat/user ID',
].join('\n');

const COMMANDS = [
  { command: 'accounts', description: 'Lihat akun TikTok dan siklusnya' },
  { command: 'use', description: 'Pilih akun: /use id' },
  { command: 'status', description: 'Account, session health, schedule' },
  { command: 'streaks', description: 'Latest streak list with time left' },
  { command: 'friends', description: 'List DM contacts' },
  { command: 'whois', description: 'Profile info: /whois username' },
  { command: 'dm', description: 'One-off DM: /dm username text' },
  { command: 'run', description: 'Run one cycle now' },
  { command: 'force', description: 'Message every streak contact now' },
  { command: 'targets', description: 'Show the TARGET_USERS list' },
  { command: 'add', description: 'Add a target: /add username' },
  { command: 'del', description: 'Remove a target: /del username' },
  { command: 'msg', description: 'Change streak message: /msg text' },
  { command: 'time', description: 'Change daily send time: /time HH:MM' },
  { command: 'menu', description: 'Show the button keyboard' },
  { command: 'hide', description: 'Hide the button keyboard' },
  { command: 'logs', description: 'Last 15 log lines' },
  { command: 'id', description: 'Show chat/user ID' },
  { command: 'help', description: 'Command list' },
];

const MENU_ROWS = [
  ['📊 Status', '🔥 Streaks'],
  ['👥 Friends', '▶️ Run'],
  ['🎯 Targets', '⚙️ Help'],
  ['🙈 Hide menu'],
];
const MENU_LABELS = {
  '📊 Status': '/status',
  '🔥 Streaks': '/streaks',
  '👥 Friends': '/friends',
  '▶️ Run': '/run',
  '🎯 Targets': '/targets',
  '⚙️ Help': '/help',
  '🙈 Hide menu': '/hide',
};
const kb = rows => ({ inline_keyboard: rows.map(r => r.map(([text, data]) => ({ text, callback_data: data }))) });
const STATUS_KB = kb([
  [['🔄 Refresh', 'status'], ['▶️ Run', 'run']],
  [['🔥 Streaks', 'streaks'], ['👥 Friends', 'friends']],
  [['⚠️ Force send…', 'force_ask']],
]);
const LIST_KB = what => kb([[['🔄 Refresh', what], ['▶️ Run', 'run']]]);
const DONE_KB = kb([[['📊 Status', 'status'], ['🔥 Streaks', 'streaks']]]);
const ACCOUNT_MENU = [['Status', '/status'], ['Streak', '/streaks'], ['Teman', '/friends'], ['Jalankan', '/run'], ['Target', '/targets']];
const ACCOUNT_COMMANDS = new Set(['/status', '/streaks', '/friends', '/whois', '/dm', '/run', '/force', '/targets', '/add', '/del', '/msg', '/time']);
const CALLBACK_COMMANDS = new Map(['status', 'streaks', 'friends', 'run'].map(action => [action, `/${action}`]));

function loadSettings(configPath = CONFIG_PATH) {
  let raw = {};
  try { raw = JSON.parse(fs.readFileSync(configPath, 'utf8')); } catch {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) raw = {};
  const env = k => String(process.env[k] ?? '').trim();
  const token = env('TELEGRAM_BOT_TOKEN') || (typeof raw.TELEGRAM_BOT_TOKEN === 'string' ? raw.TELEGRAM_BOT_TOKEN.trim() : '');
  let admins = raw.TELEGRAM_ADMIN_IDS;
  if (env('TELEGRAM_ADMIN_IDS')) admins = env('TELEGRAM_ADMIN_IDS').split(',');
  const ids = (Array.isArray(admins) ? admins : [])
    .map(v => Number(String(v).trim()))
    .filter(v => Number.isSafeInteger(v) && v !== 0);
  const notifyRaw = env('TELEGRAM_NOTIFY') || String(raw.TELEGRAM_NOTIFY ?? true);
  const notify = !/^(0|false|off|no)$/i.test(notifyRaw);
  return { token, admins: [...new Set(ids)], notify };
}

function patchConfig(patch, configPath = CONFIG_PATH, accountId) {
  let raw = {};
  try { raw = JSON.parse(fs.readFileSync(configPath, 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT' || accountId) throw new Error('Tidak dapat membaca konfigurasi.'); }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Konfigurasi tidak valid.');
  if (accountId) {
    const matches = Array.isArray(raw.ACCOUNTS) ? raw.ACCOUNTS.filter(row => row?.ID === accountId) : [];
    if (matches.length !== 1) throw new Error('Akun tidak ditemukan di konfigurasi.');
    Object.assign(matches[0], patch);
  } else {
    if (Object.hasOwn(raw, 'ACCOUNTS')) throw new Error('Konfigurasi akun berubah.');
    Object.assign(raw, patch);
  }
  fs.mkdirSync(path.dirname(path.resolve(configPath)), { recursive: true });
  fs.writeFileSync(configPath, JSON.stringify(raw, null, 2) + '\n', 'utf8');
}

const hhmm = t => `${String(t.hour).padStart(2, '0')}:${String(t.minute).padStart(2, '0')}`;

class TelegramController {
  constructor({ token, admins = [], notify = true, bot, accountManager, log = console, configPath = CONFIG_PATH }) {
    this.token = token;
    this.admins = admins;
    this.notify = notify;
    const fallback = bot && { id: 'default', name: 'Default', config: bot.config, bot };
    this.accounts = accountManager ?? { list: () => fallback ? [fallback] : [], get: id => id === 'default' ? fallback : null };
    this.selected = new Map();
    this.menuVersion = randomBytes(6).toString('hex');
    this.forcePrompts = new Map();
    this.log = log;
    this.configPath = configPath;
    this.offset = 0;
    this.running = false;
    this.controllers = new Set();
    this.lastTask = Promise.resolve();
  }
  async call(method, payload = {}) {
    const ctrl = new AbortController();
    this.controllers.add(ctrl);
    const timer = setTimeout(() => ctrl.abort(), 40000);
    try {
      const res = await fetch(`${API}/bot${this.token}/${method}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: ctrl.signal,
      });
      const data = await res.json();
      if (!data.ok) throw new Error(data.description || `telegram ${method} failed`);
      return data.result;
    } finally {
      clearTimeout(timer);
      this.controllers.delete(ctrl);
    }
  }
  async send(chatId, text, extra = {}) {
    const chunks = String(text).match(/[\s\S]{1,3500}/g) || ['(empty)'];
    let result;
    for (let i = 0; i < chunks.length; i++) {
      const payload = { chat_id: chatId, text: chunks[i], disable_web_page_preview: true };
      if (extra.reply_markup && i === chunks.length - 1) payload.reply_markup = extra.reply_markup;
      try { result = await this.call('sendMessage', payload); }
      catch (e) { this.log.error(`Telegram send: ${e.message}`); }
    }
    return result;
  }
  async edit(chatId, messageId, text) {
    try { await this.call('editMessageText', { chat_id: chatId, message_id: messageId, text }); }
    catch (e) { this.log.error(`Telegram edit: ${e.message}`); }
  }
  async notifyAdmins(text) {
    if (!this.notify) return;
    for (const id of this.admins) await this.send(id, text);
  }
  isAdmin(message) {
    return this.admins.includes(message.from?.id);
  }
  async registerCommands() {
    try { await this.call('setMyCommands', { commands: COMMANDS }); }
    catch (e) { this.log.error(`Telegram setMyCommands: ${e.message}`); }
  }
  scope(message) { return `${message.from.id}:${message.chat.id}`; }
  selectedAccount(message) {
    const id = this.selected.get(this.scope(message));
    if (id) return this.accounts.get(id);
    const accounts = this.accounts.list();
    return accounts.length === 1 ? accounts[0] : null;
  }
  controls(record, markup) {
    return { inline_keyboard: markup.inline_keyboard.map(row => row.map(button => ({
      ...button, callback_data: `${this.menuVersion}:${record.id}:${button.callback_data}`,
    }))) };
  }
  async handle(message) {
    let text = String(message.text || '').trim();
    const accountButton = ACCOUNT_MENU.find(([label]) => text.startsWith(`${label} [`));
    let boundId;
    if (accountButton) {
      const match = text.match(/\[([a-z0-9_-]{1,24})\]$/);
      boundId = match?.[1] ?? '';
      text = accountButton[1];
    }
    const legacyButton = Object.hasOwn(MENU_LABELS, text);
    if (legacyButton) text = MENU_LABELS[text];
    if (!text.startsWith('/')) return;
    const chatId = message.chat.id;
    const [cmdRaw, ...rest] = text.split(/\s+/);
    const cmd = cmdRaw.split('@')[0].toLowerCase();
    const arg = rest.join(' ').trim();
    if (cmd === '/id') return this.send(chatId, `Chat ID: ${chatId}\nUser ID: ${message.from?.id ?? '?'}`);
    if (!this.isAdmin(message)) {
      if (cmd === '/help' || cmd === '/start') {
        return this.send(chatId, 'This bot is private. Get your ID with /id, then ask an admin to add it to TELEGRAM_ADMIN_IDS.');
      }
      return; // strangers are ignored silently
    }
    if (legacyButton && ACCOUNT_COMMANDS.has(cmd) && this.accounts.list().some(a => a.config.legacy === false)) {
      return this.send(chatId, 'Tombol ini tidak terikat ke akun. Buka ulang /menu.');
    }
    const record = boundId === undefined ? this.selectedAccount(message) : this.accounts.get(boundId);
    switch (cmd) {
      case '/start':
      case '/help':
        return this.send(chatId, HELP, { reply_markup: kb([[['Daftar akun', 'accounts'], ['Tampilkan menu', 'menu']]]) });
      case '/menu': {
        const accountMenu = this.accounts.list().some(a => a.config.legacy === false);
        const buttons = record && ACCOUNT_MENU.map(([label]) => `${label} [${record.id}]`);
        const keyboard = !accountMenu ? MENU_ROWS : [
          ...(buttons ? [buttons.slice(0, 2), buttons.slice(2, 4), buttons.slice(4)] : []),
          ['/accounts', '/help', '/hide'],
        ];
        return this.send(chatId, accountMenu ? (record ? `Menu akun: ${record.name} (${record.id})` : 'Pilih akun dengan /use <id> untuk membuka menu akun.') : '⌨️ Menu keyboard enabled. Tap a button instead of typing.', {
          reply_markup: { keyboard, resize_keyboard: true, is_persistent: true },
        });
      }
      case '/hide':
        return this.send(chatId, '🙈 Menu keyboard hidden. Bring it back with /menu.', {
          reply_markup: { remove_keyboard: true },
        });
      case '/accounts': {
        const accounts = this.accounts.list();
        if (!accounts.length) return this.send(chatId, 'Belum ada akun TikTok. Tambahkan akun di konfigurasi bot.');
        const lines = accounts.map(a => {
          const session = a.bot.auth.okSess() ? 'cookie tersedia, belum tentu valid' : 'tidak ada sesi';
          const pending = a.config.legacy === false && a.config.targetUsers.length === 0;
          return `${a.id}: ${a.name}. ${pending ? 'menunggu target' : session}; ${a.bot._busy ? 'siklus berjalan' : 'tidak sedang berjalan'}${a === record ? ' (dipilih)' : ''}`;
        });
        return this.send(chatId, ['Akun TikTok', ...lines, '', 'Pilih akun dengan /use <id>. Gunakan /status untuk memeriksa sesi.'].join('\n'));
      }
      case '/use': {
        const account = this.accounts.get(arg);
        if (!account) return this.send(chatId, 'Akun tidak ditemukan. Lihat ID akun dengan /accounts, lalu gunakan /use <id>.');
        this.selected.set(this.scope(message), account.id);
        return this.send(chatId, `Akun dipilih: ${account.name} (${account.id}). Ketik /menu untuk memperbarui tombol akun.`);
      }
      case '/logs': {
        try {
          const file = this.accounts.list()[0]?.config.logFilename;
          const lines = fs.readFileSync(file, 'utf8').trimEnd().split('\n');
          return this.send(chatId, lines.slice(-15).join('\n') || '(log empty)');
        } catch { return this.send(chatId, 'Log file not found yet.'); }
      }
    }
    if (!ACCOUNT_COMMANDS.has(cmd)) return this.send(chatId, 'Unknown command. Try /help');
    if (!record) return this.send(chatId, 'Pilih akun dengan /accounts lalu /use <id>. Untuk tombol lama, buka ulang /menu.');
    return this.handleAccountCommand(record, chatId, cmd, arg);
  }
  async handleAccountCommand(record, chatId, cmd, arg = '') {
    const { bot, config: cfg } = record;
    const respond = (text, markup) => this.send(chatId, cfg.legacy === false ? `[${record.id}] ${text}` : text,
      markup ? { reply_markup: this.controls(record, markup) } : {});
    const persist = patch => {
      try { patchConfig(patch, this.configPath, cfg.legacy === false ? record.id : undefined); return true; }
      catch { return false; }
    };
    switch (cmd) {
      case '/status': {
        if (cfg.legacy === false && !cfg.targetUsers.length) return respond([
          'Status: menunggu target.', 'Tambahkan target dengan /add <username> untuk mengaktifkan akun.',
          `Daily schedule: ${hhmm(cfg.targetSendTime)} (TZ=${process.env.TZ || 'server'})`,
        ].join('\n'));
        const sess = await bot.ready();
        const who = bot.auth.user.username || bot.auth.user.id || '?';
        return respond([
          `Account: @${who}`,
          `Session: ${sess || 'valid'}`,
          `Daily schedule: ${hhmm(cfg.targetSendTime)} (TZ=${process.env.TZ || 'server'})`,
          `Message: ${bot.msg}`,
          `Targets: ${cfg.targetUsers.length ? cfg.targetUsers.map(u => '@' + u).join(', ') : '(all streak contacts)'}`,
          `Cycle running: ${bot._busy ? 'yes' : 'no'}`,
        ].join('\n'), STATUS_KB);
      }
      case '/streaks': {
        try {
          const rows = await bot.streaks.fetch();
          if (!rows.length) return respond('No active streaks.', LIST_KB('streaks'));
          const lines = rows.map(r =>
            `${r.is_group ? 'group ' : ''}${r.peer || r.id} — ${r.streak} days — ${r.status} — ${left(r.send_before || r.day_end)} left`);
          return respond(`Streaks (${rows.length}):\n` + lines.join('\n'), LIST_KB('streaks'));
        } catch (e) { return respond(`Failed to fetch streaks: ${e.message}`); }
      }
      case '/friends': {
        try {
          const convs = await bot.inbox.load();
          const entries = Object.values(convs);
          if (!entries.length) return respond('No conversations found.', LIST_KB('friends'));
          const my = String(bot.auth.user.id || '');
          const lines = await Promise.all(entries.slice(0, 50).map(async c => {
            let peer = '';
            if (c.cid.startsWith('0:1:')) {
              const p = c.cid.split(':');
              if (p.length >= 4) peer = p[2] === my ? p[3] : p[2];
            }
            const st = bot.streaks.rows[peer]?.streak;
            let label = `${peer ? `ID: ${peer}` : c.cid} — ${c.type === 2 ? 'group' : 'dm'}`;
            if (c.type !== 2 && peer && /^[0-9]+$/.test(peer) && typeof bot.inbox.profileInfoById === 'function') {
              try {
                const profile = await bot.inbox.profileInfoById(peer);
                if (profile?.username) label = `ID: ${peer} — @${profile.username} — dm`;
              } catch {}
            }
            return `${label}${st ? ` — ${st}d streak` : ''}`;
          }));
          return respond(`Conversations (${entries.length}):\n` + lines.join('\n'), LIST_KB('friends'));
        } catch (e) { return respond(`Failed to load conversations: ${e.message}`); }
      }
      case '/whois': {
        if (!arg) return this.send(chatId, 'Example: /whois username');
        try {
          const p = await bot.inbox.profileInfo(arg.split(/\s+/)[0]);
          return respond([
            `@${p.username} (${p.uid})`,
            `Nickname: ${p.nickname || '-'}`,
            `Followers: ${p.followers} | Following: ${p.following}`,
            `Hearts: ${p.hearts} | Videos: ${p.videos}`,
            `Verified: ${p.verified ? 'yes' : 'no'} | Private: ${p.privateAccount ? 'yes' : 'no'}`,
            p.signature ? `Bio: ${p.signature}` : null,
          ].filter(Boolean).join('\n'));
        } catch (e) { return this.send(chatId, `Lookup failed: ${e.message}`); }
      }
      case '/dm': {
        const sp = arg.indexOf(' ');
        const uname = sp === -1 ? '' : arg.slice(0, sp);
        const body = sp === -1 ? '' : arg.slice(sp + 1).trim();
        if (!uname || !body) return this.send(chatId, 'Example: /dm username hello there');
        try {
          const uid = await bot.inbox.resolveUsername(uname);
          const res = await bot.inbox.send(uid, body);
          if (res.ok) return respond(`Delivered to @${uname} (id ${res.message_id}).`);
          if (res.code === -4 && res.msg === 'no direct conversation') return respond(`DM langsung dengan @${uname} tidak ditemukan. Pesan ke grup tidak dikirim.`);
          if (res.code === -4) return respond(`Percakapan dengan @${uname} belum ditemukan. Buka chat dengan mereka sekali di aplikasi terlebih dahulu.`);
          return respond(`Send failed: code=${res.code} msg=${res.msg}`);
        } catch (e) { return respond(`Lookup failed: ${e.message}`); }
      }
      case '/run':
      case '/force': {
        if (cfg.legacy === false && !cfg.targetUsers.length) return respond('Akun menunggu target. Tambahkan target dengan /add <username>; tidak ada pesan yang dikirim.');
        if (bot._busy) return respond('A cycle is already running, wait for it to finish.');
        const force = cmd === '/force';
        const notes = [];
        const work = bot.runCycle(force, m => notes.push(m)).then(count => ({ count }), error => ({ error }));
        const progress = respond(force ? (cfg.targetUsers.length ? 'Mengirim ke target DM yang dikonfigurasi...' : 'Force-sending to every streak contact...') : 'Running one cycle...');
        this.lastTask = (async () => {
          await progress;
          const result = await work;
          if (result.error) await respond(`Cycle failed: ${result.error.message}`);
          else await respond(`Done: ${result.count} action(s).\n` + notes.slice(-12).join('\n'), DONE_KB);
        })();
        return progress;
      }
      case '/targets':
        return respond(cfg.targetUsers.length
          ? 'Targets:\n' + cfg.targetUsers.map(u => '@' + u).join('\n')
          : cfg.legacy === false ? 'Belum ada target. Akun menunggu pengaturan dan tidak akan mengirim.' : 'TARGET_USERS is empty (maintain-all-streaks mode).');
      case '/add': {
        const u = arg.replace(/^@/, '').trim();
        if (!/^[A-Za-z0-9._]{1,24}$/.test(u)) return this.send(chatId, 'Invalid username. Example: /add friend_name');
        if (cfg.targetUsers.some(x => x.toLowerCase() === u.toLowerCase())) return this.send(chatId, `@${u} is already a target.`);
        const users = [...cfg.targetUsers, u];
        if (!persist({ TARGET_USERS: users })) return respond('Tidak dapat menyimpan target. Periksa konfigurasi akun.');
        cfg.targetUsers = users;
        return respond(`Added: @${u}`);
      }
      case '/del': {
        const u = arg.replace(/^@/, '').trim().toLowerCase();
        const users = cfg.targetUsers.filter(x => x.toLowerCase() !== u);
        if (users.length === cfg.targetUsers.length) return respond(`@${u} is not in the target list.`);
        if (!persist({ TARGET_USERS: users })) return respond('Tidak dapat menyimpan target. Periksa konfigurasi akun.');
        cfg.targetUsers = users;
        return respond(`Removed: @${u}${cfg.legacy === false && !users.length ? '. Akun kembali menunggu target.' : ''}`);
      }
      case '/msg': {
        if (!arg) return this.send(chatId, 'Example: /msg 🔥 keeping our streak alive');
        if (!persist({ MESSAGE_TO_SEND: arg })) return respond('Tidak dapat menyimpan pesan. Periksa konfigurasi akun.');
        cfg.messageToSend = arg;
        bot.msg = arg;
        return respond(`Message changed: ${arg}`);
      }
      case '/time': {
        const m = arg.match(/^(\d{1,2}):(\d{2})$/);
        const h = m ? Number(m[1]) : NaN, mi = m ? Number(m[2]) : NaN;
        if (!m || h > 23 || mi > 59) return this.send(chatId, 'Wrong format. Example: /time 12:30');
        if (!persist({ TARGET_SEND_TIME_HM: [h, mi] })) return respond('Tidak dapat menyimpan jadwal. Periksa konfigurasi akun.');
        cfg.targetSendTime = { hour: h, minute: mi };
        return respond(`Daily schedule changed: ${hhmm(cfg.targetSendTime)} (TZ=${process.env.TZ || 'server'})`);
      }
      default:
        return this.send(chatId, 'Unknown command. Try /help');
    }
  }
  async handleCallback(cq) {
    const ack = text => this.call('answerCallbackQuery', { callback_query_id: cq.id, ...(text ? { text } : {}) }).catch(() => {});
    const pseudo = { from: cq.from, chat: cq.message?.chat || {} };
    if (!this.isAdmin(pseudo)) return ack('Not authorized.');
    const chatId = cq.message?.chat?.id;
    if (!chatId) return ack();
    const data = String(cq.data || '');
    if (data === 'menu' || data === 'accounts') {
      await ack();
      return this.handle({ ...pseudo, text: `/${data}` });
    }
    const [version, id, action, nonce, extra] = data.split(':');
    const record = version === this.menuVersion && this.accounts.get(id);
    if (!record || extra !== undefined) return ack('Tombol sudah tidak berlaku. Buka ulang /menu.');
    const command = CALLBACK_COMMANDS.get(action);
    if (command && nonce === undefined) {
      await ack();
      return this.handleAccountCommand(record, chatId, command);
    }
    const now = Date.now();
    if (action === 'force_ask' && nonce === undefined) {
      for (const [key, prompt] of this.forcePrompts) if (prompt.expires <= now) this.forcePrompts.delete(key);
      await ack();
      const key = randomBytes(6).toString('hex');
      const recipients = record.config.targetUsers.length ? 'target DM akun ini' : 'semua kontak streak akun ini, termasuk grup';
      const reply = await this.send(chatId, `[${id}] Kirim pesan sekarang ke ${recipients}?`, {
        reply_markup: this.controls(record, kb([[['Ya, kirim', `force_yes:${key}`], ['Batal', `force_no:${key}`]]])),
      });
      if (reply?.message_id) this.forcePrompts.set(key, { record, scope: this.scope(pseudo), messageId: reply.message_id, expires: now + 120_000 });
      return;
    }
    const prompt = this.forcePrompts.get(nonce);
    if (!['force_yes', 'force_no'].includes(action) || !prompt || prompt.expires <= now || prompt.record !== record ||
        prompt.scope !== this.scope(pseudo) || prompt.messageId !== cq.message.message_id) {
      return ack('Konfirmasi tidak berlaku. Buka ulang /status.');
    }
    this.forcePrompts.delete(nonce);
    await ack();
    if (action === 'force_no') return this.edit(chatId, prompt.messageId, `[${id}] Pengiriman dibatalkan.`);
    await this.edit(chatId, prompt.messageId, `[${id}] Pengiriman dikonfirmasi.`);
    return this.handleAccountCommand(record, chatId, '/force');
  }
  async start() {
    if (this.running) return;
    this.running = true;
    this.log.info(`Telegram control active (admins: ${this.admins.length ? this.admins.join(', ') : 'NOT SET — all commands will be rejected'})`);
    await this.registerCommands();
    let backoff = 3000;
    while (this.running) {
      try {
        const updates = await this.call('getUpdates', { offset: this.offset, timeout: 25, allowed_updates: ['message', 'callback_query'] });
        backoff = 3000;
        for (const u of updates) {
          this.offset = u.update_id + 1;
          try {
            if (u.message) await this.handle(u.message);
            else if (u.callback_query) await this.handleCallback(u.callback_query);
          } catch (e) { this.log.error(`Telegram handler: ${e.message}`); }
        }
      } catch (e) {
        if (!this.running) break;
        this.log.error(`Telegram polling: ${e.message}`);
        await new Promise(r => setTimeout(r, backoff));
        backoff = Math.min(backoff * 2, 30000);
      }
    }
  }
  stop() {
    this.running = false;
    for (const c of this.controllers) c.abort();
  }
}
module.exports = { TelegramController, loadSettings, patchConfig };
