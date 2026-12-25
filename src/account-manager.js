'use strict';
const { StreakBot } = require('./bot');
const { isAccountActive } = require('./config');

class AccountManager {
  constructor(configs, { createBot = config => new StreakBot(config) } = {}) {
    this.records = new Map();
    this.lastScheduledDay = new Map();
    for (const config of configs) {
      const { id, name } = config;
      if (!id || this.records.has(id)) throw new Error('Invalid or duplicate account ID');
      this.records.set(id, { id, name, config, bot: createBot(config) });
    }
  }
  get(id) { return this.records.get(id) ?? null; }
  list() { return [...this.records.values()]; }

  async run(id, { force = false, note } = {}) {
    const record = this.get(id);
    if (!record) throw new Error('Account not found');
    return record.bot.runCycle(force, note);
  }

  async runAll({ force = false, note } = {}) {
    const results = [];
    for (const { id } of this.list()) {
      try { results.push({ id, count: await this.run(id, { force, note: note && (line => note(line, id)) }) }); }
      catch (error) { results.push({ id, error }); }
    }
    return results;
  }

  due(now) {
    const day = now.toDateString();
    return this.list().filter(({ id, config, bot }) => {
      if (!isAccountActive(config) || bot._busy || this.lastScheduledDay.get(id) === day) return false;
      const { hour, minute } = config.targetSendTime;
      const target = new Date(now);
      target.setHours(hour, minute, 0, 0);
      return now >= target && now - target < 120_000;
    });
  }

  claimDue(now) {
    const due = this.due(now);
    for (const { id } of due) this.lastScheduledDay.set(id, now.toDateString());
    return due;
  }
}

module.exports = { AccountManager };
