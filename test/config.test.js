'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { BotConfig, loadAccounts } = require('../src/config');

function fixture(t, raw) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'streak-config-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'config.json');
  fs.writeFileSync(file, JSON.stringify(raw));
  return file;
}

const alpha = { ID: 'alpha', NAME: 'Alpha', COOKIES_FILE: 'sessions/a.json', TARGET_USERS: ['first'], MESSAGE_TO_SEND: 'A', TARGET_SEND_TIME_HM: [7, 20] };
const beta = { ...alpha, ID: 'beta', NAME: 'Beta', COOKIES_FILE: 'data/b.json', TARGET_USERS: ['second'], MESSAGE_TO_SEND: 'B', TARGET_SEND_TIME_HM: [18, 45] };

test('legacy configuration retains the same options and is not rewritten', t => {
  const file = fixture(t, { ...alpha, TEST_MODE: true });
  const before = fs.readFileSync(file, 'utf8');
  const [record] = loadAccounts(file);
  assert.equal(record.id, 'default');
  assert.equal(record.legacy, true);
  for (const [key, value] of Object.entries(BotConfig.load(file))) assert.deepEqual(record[key], value);
  assert.equal(fs.readFileSync(file, 'utf8'), before);
});

test('explicit accounts retain independent values and resolve paths relative to the config', t => {
  const file = fixture(t, { ACCOUNTS: [alpha, beta], TEST_MODE: true });
  const accounts = loadAccounts(file);
  assert.deepEqual(accounts.map(a => [a.id, a.name, a.targetUsers, a.messageToSend, a.targetSendTime]), [
    ['alpha', 'Alpha', ['first'], 'A', { hour: 7, minute: 20 }],
    ['beta', 'Beta', ['second'], 'B', { hour: 18, minute: 45 }],
  ]);
  assert.deepEqual(accounts.map(a => a.cookiesFile), ['sessions/a.json', 'data/b.json'].map(p => path.resolve(path.dirname(file), p)));
  assert.ok(accounts.every(a => !a.legacy && a.testMode));
});

test('invalid explicit lists fail without falling back to a legacy account', t => {
  for (const [list, error] of [
    [[], /ACCOUNTS/], [null, /ACCOUNTS/], [[null], /ACCOUNTS/],
    [[alpha, alpha], /ID/], [[{ ...alpha, ID: '' }], /ID/],
    [[{ ...alpha, NAME: '' }], /NAME/], [[{ ...alpha, MESSAGE_TO_SEND: '' }], /MESSAGE_TO_SEND/],
    [[{ ...alpha, COOKIES_FILE: '  ' }], /COOKIES_FILE/], [[alpha, { ...beta, COOKIES_FILE: './sessions/a.json' }], /COOKIES_FILE/],
    [[{ ...alpha, TARGET_USERS: [123] }], /TARGET_USERS/], [[{ ...alpha, TARGET_USERS: [' '] }], /TARGET_USERS/],
    [[{ ...alpha, TARGET_SEND_TIME_HM: [25, 0] }], /TARGET_SEND_TIME_HM/], [[{ ...alpha, TARGET_SEND_TIME_HM: [null, 0] }], /TARGET_SEND_TIME_HM/],
  ]) assert.throws(() => loadAccounts(fixture(t, { ACCOUNTS: list })), error);
});
