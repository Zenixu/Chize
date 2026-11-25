const test = require('node:test');
const assert = require('node:assert/strict');
const {
  cleanTrackTitle,
  pickLyrics,
  fetchLyrics,
  buildLyricsEmbed,
} = require('../src/music/lyrics');

test('judul dibersihkan dari label video', () => {
  assert.equal(cleanTrackTitle('Nadin Amizah - Bertaut (Official Music Video)'), 'Nadin Amizah - Bertaut');
  assert.equal(cleanTrackTitle(null), '');
});

test('pilih hasil pertama yang punya lirik', () => {
  const chosen = pickLyrics([
    { trackName: 'Kosong', artistName: 'A', plainLyrics: '' },
    { trackName: 'Bertaut', artistName: 'Nadin Amizah', plainLyrics: 'baris pertama' },
  ]);
  assert.equal(chosen.title, 'Bertaut');
  assert.equal(chosen.lyrics, 'baris pertama');
  assert.equal(pickLyrics([]), null);
});

test('fetchLyrics memakai query bebas dari user', async () => {
  const originalFetch = global.fetch;
  let url;
  global.fetch = async (requestUrl) => {
    url = requestUrl;
    return {
      ok: true,
      json: async () => [{ trackName: 'Lagu', artistName: 'Artis', plainLyrics: 'lirik' }],
    };
  };

  try {
    const result = await fetchLyrics({ query: 'juicy luicy LizMerchant' });
    assert.match(url, /q=juicy\+luicy\+LizMerchant/);
    assert.equal(result.lyrics, 'lirik');
  } finally {
    global.fetch = originalFetch;
  }
});

test('embed lirik memotong teks panjang', () => {
  const embed = buildLyricsEmbed({
    title: 'Lagu',
    artist: 'Artis',
    lyrics: 'a'.repeat(5000),
  }).toJSON();
  assert.match(embed.title, /Lirik/);
  assert.ok(embed.description.length <= 4096);
});
