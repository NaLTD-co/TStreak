'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { BotConfig } = require('../src/config');
const { AccountManager } = require('../src/account-manager');

const account = (id, cookiesFile = `${id}.json`) => Object.assign(new BotConfig({ cookiesFile }), { id, name: id, legacy: false });

test('each bot has independent state and reads only its own cookie file', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'streak-sessions-'));
  const previous = process.env.TIKTOK_SESSIONID;
  process.env.TIKTOK_SESSIONID = 'synthetic-environment';
  t.after(() => {
    if (previous === undefined) delete process.env.TIKTOK_SESSIONID;
    else process.env.TIKTOK_SESSIONID = previous;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const file = id => path.join(dir, `${id}.json`);
  for (const id of ['alpha', 'beta']) fs.writeFileSync(file(id), JSON.stringify([{ name: 'sessionid', value: `synthetic-${id}` }]));
  const manager = new AccountManager(['alpha', 'beta', 'missing'].map(id => account(id, file(id))));
  const [a, b, missing] = manager.list().map(r => r.bot);
  assert.equal(a.auth.cookies.sessionid, 'synthetic-alpha');
  assert.equal(b.auth.cookies.sessionid, 'synthetic-beta');
  assert.equal(missing.auth.okSess(), false);
  assert.equal(process.env.TIKTOK_SESSIONID, 'synthetic-environment');
  assert.notEqual(a.inbox, b.inbox);
  assert.notEqual(a.streaks, b.streaks);
  a.config.targetUsers.push('alpha-only');
  a.msg = 'new message';
  assert.deepEqual(b.config.targetUsers, []);
  assert.notEqual(a.msg, b.msg);
});

test('runAll is sequential and a failed account does not block the next', async () => {
  const seen = [];
  const manager = new AccountManager(['alpha', 'beta'].map(id => account(id)), {
    createBot: config => ({ config, async runCycle(force) {
      seen.push(`start:${config.id}:${force}`);
      await Promise.resolve();
      seen.push(`end:${config.id}`);
      if (config.id === 'alpha') throw new Error('offline failure');
      return 2;
    } }),
  });
  await assert.rejects(manager.run('unknown'), /account/i);
  assert.deepEqual(seen, []);
  const result = await manager.runAll({ force: true });
  assert.deepEqual(seen, ['start:alpha:true', 'end:alpha', 'start:beta:true', 'end:beta']);
  assert.match(result[0].error.message, /offline failure/);
  assert.deepEqual(result[1], { id: 'beta', count: 2 });
  assert.equal(await manager.run('beta'), 2);
});
