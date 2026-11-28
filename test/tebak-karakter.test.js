const test = require('node:test');
const assert = require('node:assert/strict');
const {
  normalize,
  isValidCharacter,
  pickCharacter,
  matchesAnswer,
  maskName,
  buildSetupPayload,
  buildRoundPayload,
} = require('../src/games/tebakKarakter');
const { buildCatalog } = require('../scripts/refresh-tebak-karakter');

/**
 * Buat entri karakter katalog untuk pengujian.
 * @param {object} overrides nilai pengganti
 * @returns {object} karakter valid untuk test
 */
function character(overrides = {}) {
  return {
    malCharacterId: 1,
    name: 'Mai Sakurajima',
    aliases: ['Mai'],
    animeTitle: 'Seishun Buta Yarou',
    animeTitleEnglish: 'Rascal Does Not Dream',
    animeMalId: 10,
    animeMembers: 100000,
    difficulty: 'easy',
    imageUrl: 'https://s4.anilist.co/file/anilistcdn/character/large/b1-test.png',
    ...overrides,
  };
}

test('normalisasi dan aliases menerima nama penuh atau nama depan', () => {
  assert.equal(normalize('  Mái   Sakurajima! '), 'mai sakurajima');
  assert.equal(matchesAnswer(character(), 'Mai'), true);
  assert.equal(matchesAnswer(character(), 'Mai Sakurajima'), true);
  assert.equal(matchesAnswer(character({ aliases: ['Mai'] }), 'Sakurajima'), true);
});

test('katalog menolak URL gambar di luar host tepercaya', () => {
  assert.equal(isValidCharacter(character()), true);
  assert.equal(isValidCharacter(character({ imageUrl: 'https://evil.example/image.jpg' })), false);
  assert.equal(isValidCharacter(character({ imageUrl: 'http://s4.anilist.co/x.jpg' })), false);
});

test('pemilihan karakter membatasi mode dan mencegah pengulangan', () => {
  const source = [character(), character({ malCharacterId: 2, difficulty: 'hard' })];
  const first = pickCharacter('easy', new Set(), source);
  assert.equal(first.malCharacterId, 1);
  assert.equal(pickCharacter('easy', new Set([1]), source), null);
  assert.equal(pickCharacter('normal', new Set(), source), null);
});

test('tebakan typo satu huruf pada satu token diterima', () => {
  assert.equal(matchesAnswer(character({ name: 'Naruto Uzumaki', aliases: [] }), 'maruto'), true);
  assert.equal(matchesAnswer(character({ name: 'Eleanor', aliases: [] }), 'Eleiner'), true);
  assert.equal(matchesAnswer(character({ name: 'Naruto', aliases: [] }), 'Maruto'), true);
  assert.equal(matchesAnswer(character({ name: 'Eleanor', aliases: [] }), 'Eleinerr'), false);
  assert.equal(matchesAnswer(character({ name: 'Naruto Uzumaki', aliases: [] }), 'maruto uzumaki'), false);
});

test('pola nama mempertahankan spasi', () => {
  assert.equal(maskName('Mai Sakurajima'), '___ __________');
  assert.equal(maskName('Kou Yamori'), '___ ______');
  assert.equal(maskName('Satoru Gojou'), '______ _____');
});

test('lobby menampilkan kesulitan dan pilihan ronde', () => {
  const payload = buildSetupPayload({ difficulty: 'normal', rounds: 7 });
  const embed = payload.embeds[0].toJSON();
  assert.match(embed.fields[0].value, /normal/);
  assert.match(embed.fields[1].value, /7/);
  const roundOptions = payload.components[1].components[0].toJSON().options;
  assert.deepEqual(roundOptions.map((option) => option.value), ['5', '7', '9']);
});

test('pesan ronde tampilkan gambar, bukan metadata jawaban', () => {
  const payload = buildRoundPayload({ roundIndex: 1, rounds: 5, character: character() });
  const embed = payload.embeds[0].toJSON();
  const button = payload.components[0].components[0].toJSON();
  assert.equal(button.custom_id, 'tk_skip');
  assert.equal(embed.image.url, character().imageUrl);
  assert.doesNotMatch(JSON.stringify(payload), /Mai Sakurajima|Seishun Buta/);
});

test('pesan ronde menampilkan sisa waktu relatif dan skip vote', () => {
  const startedAt = 1700000000000;
  const payload = buildRoundPayload({
    roundIndex: 1,
    rounds: 5,
    startedAt,
    character: character(),
    skipVotes: new Set(['u1']),
    players: new Set(['u1', 'u2']),
  });
  const embed = payload.embeds[0].toJSON();
  const deadline = Math.floor((startedAt + 30000) / 1000);
  assert.equal(embed.footer.text, `Sisa waktu: <t:${deadline}:R> · Skip vote: 1/2`);
});

test('buildCatalog memberi tingkat kesulitan dari popularitas anime', () => {
  const popularities = [500000, 200000, 10000];
  const characters = popularities.map((popularity, index) => ({
    id: index + 100,
    name: { full: `Character ${index}`, native: null, alternative: [] },
    image: { large: `https://s4.anilist.co/file/anilistcdn/character/large/b${index}.png` },
    favourites: 1000 - index,
    media: { nodes: [{
      id: index + 1,
      title: { romaji: `Anime ${index + 1}`, english: null },
      popularity,
    }] },
  }));
  const result = buildCatalog(characters);
  assert.equal(result.length, 3);
  assert.deepEqual(result.map((entry) => entry.difficulty), ['easy', 'normal', 'hard']);
});
