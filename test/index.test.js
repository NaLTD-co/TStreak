'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { AccountManager } = require('../src/account-manager');
const { StreakBot } = require('../src/bot');
const { BotConfig } = require('../src/config');
const { parseOptions, runImmediate, runScheduledTick, statusSnapshot } = require('../index');

const config = (id, hour) => ({ id, name: id, targetSendTime: { hour, minute: 0 } });
const time = (h, m, s = 0, day = 24) => new Date(2026, 11, day, h, m, s);
const harness = run => new AccountManager([config('alpha', 7), config('beta', 8)], {
  createBot: cfg => ({ config: cfg, runCycle: (force, note) => run(cfg.id, force, note) }),
});

test('scheduler launches due accounts independently and claims each date once', async () => {
  const called = [], reports = [];
  let finishAlpha;
  const block = new Promise((_, reject) => { finishAlpha = reject; });
  const manager = harness(async id => {
    called.push(id);
    if (id === 'alpha' && called.length === 1) await block;
    return 1;
  });
  const report = r => reports.push(r);
  assert.deepEqual(await runScheduledTick(manager, time(6, 59), { report }), []);
  const first = runScheduledTick(manager, time(7, 0), { report });
  await Promise.resolve();
  assert.deepEqual(called, ['alpha']);
  await runScheduledTick(manager, time(7, 1), { report });
  await runScheduledTick(manager, time(8, 0), { report });
  assert.deepEqual(called, ['alpha', 'beta']);
  assert.deepEqual(reports, [{ id: 'beta', count: 1 }]);
  finishAlpha(new Error('synthetic failure'));
  await first;
  assert.match(reports.at(-1).error.message, /synthetic failure/);
  await runScheduledTick(manager, time(7, 0, 0, 25));
  assert.deepEqual(called, ['alpha', 'beta', 'alpha']);
});

test('scheduler reads current per-account schedule and does not claim a busy cycle', async () => {
  const called = [];
  const manager = harness(async id => { called.push(id); return 0; });
  const { bot, config: cfg } = manager.get('alpha');
  cfg.targetSendTime = { hour: 8, minute: 0 };
  bot._busy = true;
  await runScheduledTick(manager, time(7, 0));
  await runScheduledTick(manager, time(8, 0));
  bot._busy = false;
  await runScheduledTick(manager, time(8, 1, 59));
  await runScheduledTick(manager, time(8, 2));
  assert.deepEqual(called, ['beta', 'alpha']);
});

test('scheduler leaves pending explicit accounts unclaimed until targets are configured', () => {
  const pending = Object.assign(new BotConfig({ targetUsers: [], targetSendTime: { hour: 7, minute: 0 } }), { id: 'pending', name: 'pending', legacy: false });
  const manager = new AccountManager([pending], { createBot: () => ({ _busy: false, runCycle: async () => 0 }) });
  const now = new Date(2026, 11, 25, 7, 0, 30);
  assert.deepEqual(manager.claimDue(now), []);
  assert.equal(manager.lastScheduledDay.has('pending'), false);
  pending.targetUsers.push('friend');
  assert.equal(manager.claimDue(now).length, 1);
});

test('scheduler reports unavailable sessions and failed streak fetches as errors, not zero actions', async () => {
  const configs = ['no_session', 'fetch_failed', 'nothing_due'].map(id => Object.assign(new BotConfig(config(id, 7)), config(id, 7)));
  const manager = new AccountManager(configs, { createBot: cfg => {
    const bot = new StreakBot(cfg, { user: {}, okSess: () => cfg.id !== 'no_session', login: async () => true });
    bot.streaks.fetch = async () => {
      if (cfg.id === 'fetch_failed') throw new Error('offline fixture');
      return [];
    };
    return bot;
  } });
  const reports = new Map();
  await runScheduledTick(manager, time(7, 0), { report: r => reports.set(r.id, r), note: () => {} });
  assert.match(reports.get('no_session').error?.message ?? '', /sesi/i);
  assert.match(reports.get('fetch_failed').error?.message ?? '', /daftar streak/i);
  assert.deepEqual(reports.get('nothing_due'), { id: 'nothing_due', count: 0 });
});

test('CLI runs all or the explicit account, with no fallback on invalid options', async () => {
  const calls = [];
  const manager = harness(async (id, force) => { calls.push([id, force]); return 1; });
  assert.equal(parseOptions([], true).immediate, true);
  await runImmediate(manager, parseOptions(['--oneshot']));
  await runImmediate(manager, parseOptions(['--account', 'beta', '--force']));
  await assert.rejects(runImmediate(manager, parseOptions(['--account', 'unknown', '--oneshot'])), /Akun tidak ditemukan/);
  for (const args of [['--account'], ['--account', 'alpha'], ['--account', '--oneshot'], ['--account', 'alpha', '--account', 'beta', '--force']]) {
    assert.throws(() => parseOptions(args), /--account/);
  }
  assert.throws(() => parseOptions(['--force', '--acount', 'alpha']), /--acount/);
  assert.throws(() => parseOptions(['--force', 'alpha']), /alpha/);
  assert.deepEqual(calls, [['alpha', false], ['beta', false], ['beta', true]]);
});

test('HTTP health does not publish multi-account identifiers', () => {
  const records = ['alpha', 'beta'].map(id => ({ id, config: {}, bot: { auth: { user: { id } }, streaks: { list: () => [{}] } } }));
  assert.deepEqual(statusSnapshot(records), { accounts: 2, streaks: 2 });
  assert.deepEqual(statusSnapshot([{ ...records[0], config: { legacy: true } }]), { user: 'alpha', streaks: 1 });
});

test('sending CLI requires a live config even with an example and a legacy session available', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'streak-no-config-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'data'));
  const guard = path.join(dir, 'offline.cjs');
  const managerModule = path.resolve(__dirname, '../src/account-manager.js');
  fs.writeFileSync(guard, `
    globalThis.fetch = () => { throw new Error('Unexpected network'); };
    const resolved = require.resolve(${JSON.stringify(managerModule)});
    require.cache[resolved] = { exports: { AccountManager: class {
      constructor() { throw new Error('Unexpected account manager construction'); }
    } } };
  `);
  for (const hasExample of [false, true]) {
    if (hasExample) fs.writeFileSync(path.join(dir, 'data/config.example.json'), '{}');
    const result = spawnSync(process.execPath, ['--require', guard, path.resolve(__dirname, '../index.js'), '--force'], {
      cwd: dir, encoding: 'utf8', timeout: 5_000,
      env: { ...process.env, TIKTOK_SESSIONID: 'synthetic-session' },
    });
    assert.equal(result.status, 2, result.stdout + result.stderr);
    assert.match(result.stderr, /data[\\/]config\.json/);
    assert.doesNotMatch(result.stdout + result.stderr, /Unexpected account manager construction/);
  }
});

test('real CLI entry point loads multi-account config and runs only the requested account offline', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'streak-cli-'));
  try {
    fs.mkdirSync(path.join(dir, 'data'));
    const accounts = ['alpha', 'beta'].map(ID => ({ ID, NAME: ID, COOKIES_FILE: `${ID}.json`, TARGET_USERS: ['friend'], MESSAGE_TO_SEND: 'hi', TARGET_SEND_TIME_HM: [7, 0] }));
    fs.writeFileSync(path.join(dir, 'data/config.json'), JSON.stringify({ ACCOUNTS: accounts }));
    const guard = path.join(dir, 'offline.cjs');
    fs.writeFileSync(guard, "globalThis.fetch = () => { throw new Error('Unexpected network'); };\n");
    const run = id => spawnSync(process.execPath, ['--require', guard, path.resolve(__dirname, '../index.js'), '--oneshot', '--account', id], { cwd: dir, encoding: 'utf8', timeout: 5_000 });
    const chosen = run('beta');
    assert.equal(chosen.status, 1, chosen.stderr);
    assert.match(chosen.stdout, /\[beta\]/);
    assert.doesNotMatch(chosen.stdout, /\[alpha\]/);
    assert.match(chosen.stdout, /\[beta\].*(gagal|failed).*(sesi|session)/i);
    assert.doesNotMatch(chosen.stdout, /finished|selesai/i);
    assert.equal(run('unknown').status, 2);
    const qr = spawnSync(process.execPath, ['--require', guard, path.resolve(__dirname, '../scripts/login-qr.js')], { cwd: dir, encoding: 'utf8', timeout: 5_000, env: { ...process.env, TIKTOK_CHROME_PATH: path.join(dir, 'missing-browser.exe') } });
    assert.equal(qr.status, 1, qr.stderr);
    assert.match(qr.stderr, /TIKTOK_CHROME_PATH/);
    assert.match(qr.stdout, /Chrome\/Brave/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
