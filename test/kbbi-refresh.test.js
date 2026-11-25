const test = require('node:test');
const assert = require('node:assert/strict');
const { cleanHtml, normalizeWord, findDefinition, validateSnapshot } = require('../scripts/refresh-kbbi');

test('cleanHtml mengubah markup KBBI jadi teks polos', () => {
  const html = '<b>na&#183;si</b> <em>n</em> beras yang <br/>sudah dimasak';
  assert.equal(cleanHtml(html), 'nasi n beras yang sudah dimasak');
});

test('normalizeWord menerima lema KBBI dan menolak frasa', () => {
  assert.equal(normalizeWord('kucing'), 'kucing');
  assert.equal(normalizeWord('abstrak<sup>2</sup>-2'), null);
  assert.equal(normalizeWord('daun nasi'), null);
  assert.equal(normalizeWord('ai'), null);
});

test('findDefinition mengambil arti lema yang sama saja', () => {
  const entries = [
    { w: 'daun nasi', d: '<b>daun nasi</b> tanaman' },
    { w: 'nasi', d: '<b>na&#183;si</b> n beras yang dimasak' },
  ];

  assert.match(findDefinition(entries, 'nasi'), /beras yang dimasak/);
  assert.equal(findDefinition(entries, 'krab'), null);
});

test('validateSnapshot menolak data yang tidak lengkap', () => {
  const snapshot = {
    words: ['makan', 'nasi', 'kucing', 'rumah', 'pergi', 'komputer'],
    definitions: { makan: 'arti' },
  };

  assert.throws(() => validateSnapshot(snapshot), /Snapshot terlalu kecil/);

  const withoutKrab = Array.from({ length: 50000 }, (_, index) => `kata${index}`);
  snapshot.words = [...new Set([...withoutKrab, ...snapshot.words, 'krab'])];
  snapshot.definitions = Object.fromEntries(snapshot.words.map((word) => [word, 'arti']));
  assert.throws(() => validateSnapshot(snapshot), /Kata invalid/);
});
