'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable, Writable } = require('node:stream');
const { readAccountName } = require('../src/terminal-prompts');

test('re-prompts for a nonempty trimmed account name', async () => {
  let output = '';
  const sink = new Writable({ write(chunk, _encoding, callback) { output += chunk.toString(); callback(); } });
  const name = await readAccountName({ input: Readable.from(['  \n', '  Weekend account  \n']), output: sink });
  assert.equal(name, 'Weekend account');
  assert.match(output, /tidak boleh kosong/i);
});

test('rejects EOF before an account name is provided', async () => {
  const sink = new Writable({ write(_chunk, _encoding, callback) { callback(); } });
  await assert.rejects(readAccountName({ input: Readable.from([]), output: sink }), /input berakhir/i);
});
