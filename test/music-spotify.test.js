const test = require('node:test');
const assert = require('node:assert/strict');
const {
  buildEmbedUrl,
  parseSpotifyEmbed,
  resolveSpotifyQueue,
  resolveSpotifyQueueFast,
} = require('../src/music/spotify');

/**
 * Buat HTML embed palsu berisi daftar lagu.
 * @param {Array<object>} tracks daftar lagu
 * @returns {string} HTML embed
 */
function embedHtml(tracks) {
  const data = { props: { pageProps: { state: { data: { entity: {
    name: 'Playlist uji',
    trackList: tracks,
  } } } } } };
  return `<html><script id="__NEXT_DATA__" type="application/json">${JSON.stringify(data)}</script></html>`;
}

test('URL Spotify normal diubah ke URL embed', () => {
  assert.equal(
    buildEmbedUrl('https://open.spotify.com/playlist/73dWAsHY8DWpl3BCb1jpNC'),
    'https://open.spotify.com/embed/playlist/73dWAsHY8DWpl3BCb1jpNC',
  );
  assert.equal(buildEmbedUrl('https://open.spotify.com/artist/abc'), null);
  assert.equal(buildEmbedUrl('bukan-url'), null);
});

test('embed playlist diurai jadi query artis dan judul', () => {
  const html = embedHtml([
    { subtitle: 'Sal Priadi', title: 'Kita usahakan rumah itu' },
    { subtitle: 'Nadin Amizah', title: 'Bertaut' },
  ]);
  const parsed = parseSpotifyEmbed(html);
  assert.equal(parsed.name, 'Playlist uji');
  assert.deepEqual(parsed.queries, [
    'Sal Priadi - Kita usahakan rumah itu',
    'Nadin Amizah - Bertaut',
  ]);
});

test('resolve cepat putar hasil pertama sebelum menunggu lagu lain, lalu menjaga urutan', async () => {
  const originalFetch = global.fetch;
  const html = embedHtml([
    { subtitle: 'A', title: 'Satu' },
    { subtitle: 'B', title: 'Dua' },
    { subtitle: 'C', title: 'Tiga' },
  ]);
  global.fetch = async () => ({ ok: true, text: async () => html });
  const resolved = [];
  const queued = [];

  try {
    const staged = await resolveSpotifyQueueFast(
      'https://open.spotify.com/playlist/abc',
      async (identifier) => {
        const query = decodeURIComponent(identifier.slice('ytsearch:'.length));
        resolved.push(query);
        await new Promise((done) => setTimeout(done, query.endsWith('Satu') ? 2 : 10));
        return { loadType: 'search', data: [{ info: { title: query } }] };
      },
      undefined,
      async (track) => queued.push(track.info.title),
    );
    assert.equal(staged.first.info.title, 'A - Satu');
    await staged.remaining;
    assert.deepEqual(queued, ['B - Dua', 'C - Tiga']);
    assert.equal(resolved.length, 3);
  } finally {
    global.fetch = originalFetch;
  }
});

test('embed rusah atau tanpa data tidak menghasilkan query', () => {
  assert.deepEqual(parseSpotifyEmbed('<html></html>'), { name: '', queries: [] });
  assert.deepEqual(parseSpotifyEmbed('<script id="__NEXT_DATA__">{'), { name: '', queries: [] });
});

test('resolve diulang sekali bila Lavalink balas kosong', async () => {
  const html = embedHtml([{ subtitle: 'A', title: 'Satu' }]);
  const originalFetch = global.fetch;
  global.fetch = async () => ({ ok: true, text: async () => html });
  let calls = 0;

  try {
    const result = await resolveSpotifyQueue(
      'https://open.spotify.com/playlist/abc',
      () => {
        calls += 1;
        return Promise.resolve(calls === 1
          ? { loadType: 'empty' }
          : { loadType: 'search', data: [{ info: { title: 'A - Satu' } }] });
      },
    );
    assert.equal(calls, 2);
    assert.equal(result.tracks.length, 1);
  } finally {
    global.fetch = originalFetch;
  }
});

test('lagu yang gagal di-resolve dilewati', async () => {
  const html = embedHtml([
    { subtitle: 'A', title: 'Satu' },
    { subtitle: 'B', title: 'Dua' },
  ]);
  const originalFetch = global.fetch;
  global.fetch = async () => ({ ok: true, text: async () => html });

  try {
    const result = await resolveSpotifyQueue(
      'https://open.spotify.com/playlist/abc',
      (query) => query.includes('Dua')
        ? Promise.reject(new Error('gagal'))
        : Promise.resolve({ loadType: 'search', data: [{ info: { title: query } }] }),
    );
    assert.equal(result.error, null);
    assert.equal(result.name, 'Playlist uji');
    assert.equal(result.tracks.length, 1);
    assert.equal(result.tracks[0].info.title, 'ytsearch:A - Satu');
  } finally {
    global.fetch = originalFetch;
  }
});
