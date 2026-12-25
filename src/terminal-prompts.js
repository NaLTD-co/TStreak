'use strict';
const readline = require('node:readline');

async function readAccountName({ input = process.stdin, output = process.stdout } = {}) {
  const reader = readline.createInterface({ input, output, crlfDelay: Infinity, terminal: Boolean(input.isTTY && output.isTTY) });
  try {
    for await (const line of reader) {
      const name = line.trim();
      if (name) return name;
      output.write('Nama akun tidak boleh kosong. Masukkan nama akun: ');
    }
    throw new Error('Input berakhir sebelum nama akun diberikan.');
  } finally { reader.close(); }
}

module.exports = { readAccountName };
