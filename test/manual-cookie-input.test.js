'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable, Writable } = require('node:stream');
const { readPastedCookieArray } = require('../src/manual-cookie-input');

const cookie = { name: 'sessionid', value: 'synthetic-session', domain: '.tiktok.com', path: '/' };
function outputSink() {
  let text = '';
  const output = new Writable({ write(chunk, _encoding, callback) { text += chunk.toString(); callback(); } });
  return { output, get text() { return text; } };
}

test('accepts a multiline JSON cookie array without echoing cookie contents', async () => {
  const sink = outputSink();
  const input = Readable.from([`[\n  ${JSON.stringify(cookie)}\n]\n`]);
  const result = await readPastedCookieArray({ input, output: sink.output });
  assert.deepEqual(result, [cookie]);
  assert.equal(sink.text.includes(cookie.value), false);
});

test('rejects malformed JSON after the user terminates the paste', async () => {
  const sink = outputSink();
  await assert.rejects(readPastedCookieArray({ input: Readable.from(['[{\n', '\n']), output: sink.output }), /JSON cookie/i);
});

test('rejects JSON arrays without a valid session cookie', async () => {
  const sink = outputSink();
  await assert.rejects(readPastedCookieArray({ input: Readable.from(['[]\n']), output: sink.output }), /sessionid/i);
});

test('rejects EOF before a complete cookie array is entered', async () => {
  const sink = outputSink();
  await assert.rejects(readPastedCookieArray({ input: Readable.from(['[\n']), output: sink.output }), /input berakhir/i);
});
