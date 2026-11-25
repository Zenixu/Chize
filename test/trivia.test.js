const test = require('node:test');
const assert = require('node:assert/strict');
const {
  normalizeAnswer,
  initialRevealCount,
  maskWord,
  scoreForElapsed,
  pickLetterPositions,
  pickQuestion,
  answerMatches,
} = require('../src/games/trivia');

test('normalisasi jawaban abaikan kapital, aksen, dan spasi ganda', () => {
  assert.equal(normalizeAnswer('  BANGKA   BELITUNG '), 'bangka belitung');
  assert.equal(normalizeAnswer('Yogyakarta!'), 'yogyakarta');
});

test('jumlah huruf awal mengikuti rentang panjang', () => {
  assert.equal(initialRevealCount('apel'), 1);
  assert.equal(initialRevealCount('pisang'), 2);
  assert.equal(initialRevealCount('semangka'), 3);
  assert.equal(initialRevealCount('Bangka Belitung'), 3);
});

test('mask mengelompokkan huruf per kata', () => {
  assert.equal(maskWord('KOTA', new Set([0, 3])), 'K--A');
  assert.equal(maskWord('Bangka Belitung', new Set([0, 7])), 'B----- B-------');
});

test('jawaban boleh nama penuh atau salah satu bagian nama', () => {
  assert.equal(answerMatches('Bangka Belitung', 'bangka belitung'), true);
  assert.equal(answerMatches('Bangka Belitung', 'bangka'), true);
  assert.equal(answerMatches('Bangka Belitung', 'belitung'), true);
  assert.equal(answerMatches('Bangka Belitung', 'jakarta'), false);
});

test('skor turun per tahap 15 detik', () => {
  assert.equal(scoreForElapsed(0), 15);
  assert.equal(scoreForElapsed(14999), 15);
  assert.equal(scoreForElapsed(15000), 10);
  assert.equal(scoreForElapsed(30000), 5);
  assert.equal(scoreForElapsed(45000), 0);
});

test('posisi huruf acak unik dan tidak membuka spasi', () => {
  const positions = pickLetterPositions('Bangka Belitung', 4);
  assert.equal(positions.length, 4);
  assert.equal(new Set(positions).size, 4);
  assert.ok(positions.every((index) => /\p{L}/u.test('Bangka Belitung'[index])));
});

test('kategori random pilih soal dari kategori yang tersedia tanpa pengulangan', () => {
  const used = new Set();
  const question = pickQuestion('random', used);
  assert.ok(['kota', 'buah', 'benda', 'hewan'].includes(question.category));
  assert.ok(question.word);
  assert.ok(used.has(normalizeAnswer(question.word)));
});

test('katalog trivia cukup banyak dan tanpa duplikat', () => {
  for (const name of ['cities', 'fruits', 'objects', 'animals']) {
    const words = require(`../data/trivia/${name}.json`);
    const normalized = words.map((word) => normalizeAnswer(word));
    assert.equal(new Set(normalized).size, normalized.length, `${name} punya duplikat`);
    assert.ok(words.length >= 20, `${name} terlalu sedikit`);
  }
  assert.ok(require('../data/trivia/cities.json').length >= 90);
  assert.ok(require('../data/trivia/objects.json').length >= 100);
  assert.ok(require('../data/trivia/animals.json').length >= 100);
});
