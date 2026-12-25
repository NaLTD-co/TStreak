'use strict';
// Force timezone here if your host defaults to another zone (e.g. Europe/London).
// Delete this line (or change the value) if you prefer to follow the TZ env variable.
process.env.TZ = 'Asia/Jakarta';
// Entry point: daily scheduler + Telegram control + one-shot modes.
// Node.js >= 18.17, zero npm dependencies.
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { loadAccounts } = require('./src/config');
const { AccountManager } = require('./src/account-manager');
const { TelegramController, loadSettings } = require('./src/telegram');

function createLogger(logFile) {
  fs.mkdirSync(path.dirname(path.resolve(logFile)), { recursive: true });
  const stream = fs.createWriteStream(logFile, { flags: 'a' });
  stream.on('error', () => {}); // a log write failure must never kill the bot
  const p = (n, w = 2) => String(n).padStart(w, '0');
  const stamp = () => {
    const d = new Date();
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())},${p(d.getMilliseconds(), 3)}`;
  };
  const write = (level, msg) => {
    const line = `${stamp()} - ${level} - ${msg}`;
    process.stdout.write(line + '\n');
    stream.write(line + '\n');
  };
  return {
    info: m => write('INFO', m),
    error: m => write('ERROR', m),
    close: () => stream.end(),
  };
}

function statusSnapshot(records) {
  if (records.length === 1 && records[0].config.legacy) {
    const bot = records[0].bot;
    return { user: bot.auth.user.username || bot.auth.user.id || null, streaks: bot.streaks.list().length };
  }
  return { accounts: records.length, streaks: records.reduce((sum, r) => sum + r.bot.streaks.list().length, 0) };
}

function startStatusServer(manager, log, port) {
  const started = Date.now();
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      ok: true,
      uptime_s: Math.floor((Date.now() - started) / 1000),
      ...statusSnapshot(manager.list()),
    }));
  });
  server.on('error', e => log.error(`Status server: ${e.message}`));
  server.listen(port, '0.0.0.0', () => log.info(`Status server listening on :${port}`));
  return server;
}

function parseOptions(args, testMode = false) {
  const options = { force: false, immediate: testMode, account: null };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--account') {
      if (options.account !== null || !/^[a-z0-9_-]{1,24}$/.test(args[i + 1] ?? '') || args[i + 1].startsWith('--')) {
        throw new Error('--account requires one unique account ID');
      }
      options.account = args[++i];
    } else if (arg === '--force' || arg === '--test' || arg === '--oneshot') {
      options.immediate = true;
      if (arg === '--force') options.force = true;
    } else throw new Error(`Unknown option or argument: ${arg}`);
  }
  if (options.account && !options.immediate) throw new Error('--account can only be used with --oneshot, --test, or --force');
  return options;
}

async function runImmediate(manager, options, log = { info() {}, error() {} }) {
  if (options.account) {
    const record = manager.get(options.account);
    if (!record) throw new Error('Akun tidak ditemukan');
    try { return [{ id: record.id, count: await manager.run(record.id, { force: options.force, note: line => log.info(`[${record.id}] ${line}`) }) }]; }
    catch (error) { return [{ id: record.id, error }]; }
  }
  return manager.runAll({ force: options.force, note: (line, id) => log.info(`[${id}] ${line}`) });
}

function runScheduledTick(manager, now = new Date(), { report, note } = {}) {
  return Promise.all(manager.claimDue(now).map(async ({ id }) => {
    let result;
    try { result = { id, count: await manager.run(id, { note: note && (line => note(line, id)) }) }; }
    catch (error) { result = { id, error }; }
    await report?.(result);
    return result;
  }));
}

async function main() {
  let configs, options;
  const args = process.argv.slice(2);
  try {
    configs = loadAccounts(undefined, { requireFile: true });
    options = parseOptions(args, configs.some(config => config.testMode));
    if (options.account && !configs.some(a => a.id === options.account)) throw new Error('Akun tidak ditemukan');
  }
  catch (e) {
    console.error(`ERROR - Invalid bot configuration: ${e.message}`);
    process.exitCode = 2;
    return;
  }
  const log = createLogger(configs[0].logFilename);
  process.on('unhandledRejection', err => log.error(`Unhandled rejection: ${(err && err.stack) || err}`));
  process.on('uncaughtException', err => log.error(`Uncaught exception: ${(err && err.stack) || err}`));

  const manager = new AccountManager(configs);
  const immediate = options.immediate;

  if (immediate) {
    log.info('Running in immediate execution mode (--oneshot).');
    for (const result of await runImmediate(manager, options, log)) {
      if (result.error) {
        log.error(`[${result.id}] Siklus gagal: ${result.error.message}`);
        process.exitCode = 1;
      }
      else log.info(`[${result.id}] Cycle finished: ${result.count} action(s).`);
    }
    log.close();
    return;
  }

  const port = Number(process.env.SERVER_PORT || process.env.PORT || 0);
  if (port > 0) startStatusServer(manager, log, port);

  // Optional Telegram control: enabled when TELEGRAM_BOT_TOKEN is set.
  const tgSettings = loadSettings();
  let tg = null;
  if (tgSettings.token) {
    tg = new TelegramController({ ...tgSettings, accountManager: manager, log });
    tg.start().catch(e => log.error(`Telegram: ${e.message}`));
  }

  log.info(`Service running in scheduled mode for ${configs.length} account(s) (TZ=${process.env.TZ || 'system default'}).`);

  let timer = null;
  const note = (line, id) => log.info(`[${id}] ${line}`);
  const report = origin => async ({ id, count, error }) => {
    const text = error ? `[${id}] Siklus ${origin} gagal: ${error.message}` : `[${id}] Siklus ${origin} selesai: ${count} aksi.`;
    (error ? log.error : log.info)(text);
    if (tg) await tg.notifyAdmins(text);
  };
  const tick = () => {
    runScheduledTick(manager, new Date(), { note, report: report('terjadwal') })
      .catch(e => log.error(`Gagal melaporkan hasil jadwal: ${e.message}`));
    timer = setTimeout(tick, 15_000);
  };

  const shutdown = () => {
    log.info('Shutdown signal received; stopping.');
    if (timer) clearTimeout(timer);
    if (tg) tg.stop();
    log.close();
    process.exit(0);
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
  if (process.env.RUN_ON_START === '1') {
    manager.claimDue(new Date());
    const startupReport = report('awal');
    for (const { id } of manager.list()) {
      manager.run(id, { note: line => note(line, id) }).then(
        count => startupReport({ id, count }), error => startupReport({ id, error }),
      ).catch(e => log.error(`Gagal melaporkan hasil startup: ${e.message}`));
    }
  }
  tick();
}

if (require.main === module) main().catch(e => { console.error(`ERROR - ${e.message}`); process.exitCode = 1; });
module.exports = { main, parseOptions, runImmediate, runScheduledTick, statusSnapshot };
