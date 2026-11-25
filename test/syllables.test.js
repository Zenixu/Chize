const test = require('node:test');
const assert = require('node:assert/strict');
const { getLastSyllable, getLastEnglishSyllable, isValidWord } = require('../src/games/syllables');
const wordSet = new Set(require('../data/words.json'));
const englishWordSet = new Set(require('../data/words.en.json'));

// Aturan suku kata rawan salah pada diftong, digraf, dan gugus konsonan.
test('suku kata terakhir cocok dengan contoh KBBI', () => {
  const cases = [
    ['nasi', 'si'],
    ['jagung', 'gung'],
    ['demokrasi', 'si'],
    ['terbang', 'bang'],
    ['bangsa', 'sa'],
    ['kucing', 'cing'],
    ['berbagai', 'gai'],
    ['nyawa', 'wa'],
    ['instruksi', 'si'],
  ];

  for (const [word, expected] of cases) {
    assert.equal(getLastSyllable(word), expected, word);
  }
});

test('validasi kata menolak kata di luar kamus', () => {
  const dictionary = new Set(['nasi', 'singa', 'kucing', 'berbagai']);

  assert.equal(isValidWord('NASI', dictionary), true);
  assert.equal(isValidWord('nasi ', dictionary), true);
  assert.equal(isValidWord('makanan', dictionary), false);
  assert.equal(isValidWord('ai', dictionary), false);
  assert.equal(isValidWord('na-si', dictionary), false);
});

test('kamus lokal hanya berisi kata KBBI', () => {
  assert.equal(isValidWord('makan', wordSet), true);
  assert.equal(isValidWord('nasi', wordSet), true);
  assert.equal(isValidWord('kutuhujoxu', wordSet), false);
  assert.equal(isValidWord('abahabah', wordSet), false);
});

test('suku kata Inggris mengikuti pola kata umum', () => {
  const cases = [
    ['cat', 'cat'],
    ['apple', 'ple'],
    ['computer', 'ter'],
    ['nation', 'tion'],
    ['beautiful', 'ful'],
    ['make', 'make'],
    ['chain', 'chain'],
  ];

  for (const [word, expected] of cases) {
    assert.equal(getLastEnglishSyllable(word), expected, word);
  }
});

test('kamus Inggris menerima kata Inggris dan menolak kata Indonesia', () => {
  assert.equal(isValidWord('computer', englishWordSet), true);
  assert.equal(isValidWord('KRAB', englishWordSet), false);
  assert.equal(isValidWord('kucing', englishWordSet), false);
});
