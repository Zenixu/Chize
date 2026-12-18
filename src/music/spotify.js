const { MUSIC_QUEUE_LIMIT } = require('../config');
const { extractTracks } = require('./router');

const EMBED_BASE = 'https://open.spotify.com/embed';
const EMBED_TIMEOUT_MS = 15000;

/**
 * Ubah identifier Spotify jadi URL embed publik.
 * @param {string} identifier URL Spotify yang sudah dinormalisasi router
 * @returns {?string} URL embed atau null bila format tidak dikenal
 */
function buildEmbedUrl(identifier) {
  try {
    const parts = new URL(identifier).pathname.split('/').filter(Boolean);
    if (!['track', 'album', 'playlist'].includes(parts[0]) || !parts[1]) return null;
    return `${EMBED_BASE}/${parts[0]}/${parts[1]}`;
  } catch {
    return null;
  }
}

/**
 * Ambil daftar query "artis - judul" dari HTML embed Spotify.
 * @param {string} html HTML halaman embed
 * @param {number} limit batas jumlah lagu
 * @returns {{name: string, queries: string[]}} nama playlist dan query lagu
 */
function parseSpotifyEmbed(html, limit = MUSIC_QUEUE_LIMIT) {
  const source = String(html);
  const match = source.match(/<script\s+id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (!match) return { name: '', queries: [] };

  let entity;
  try {
    const data = JSON.parse(match[1]);
    entity = data?.props?.pageProps?.state?.data?.entity;
  } catch {
    return { name: '', queries: [] };
  }
  if (!entity) return { name: '', queries: [] };

  const name = String(entity.name ?? 'Playlist Spotify');
  const title = String(entity.title ?? entity.name ?? '').trim();
  const artists = Array.isArray(entity.artists)
    ? entity.artists.map((artist) => artist?.name ?? '').filter(Boolean).join(', ')
    : '';

  if (Array.isArray(entity.trackList) && entity.trackList.length) {
    const queries = entity.trackList.slice(0, limit).map((track) => {
      const artist = String(track.subtitle ?? '').replace(/\u00a0/g, ' ').trim();
      const trackTitle = String(track.title ?? '').trim();
      return artist && trackTitle ? `${artist} - ${trackTitle}` : trackTitle || artist;
    }).filter(Boolean);
    return { name, queries };
  }

  return { name, queries: title ? [`${artists} - ${title}`] : [] };
}

/**
 * Ambil HTML embed Spotify tanpa kredensial atau akun Premium.
 * @param {string} identifier URL Spotify yang sudah dinormalisasi router
 * @returns {Promise<string>} HTML halaman embed
 * @throws {Error} bila URL tidak dikenal atau request gagal
 */
async function fetchSpotifyEmbed(identifier) {
  const embedUrl = buildEmbedUrl(identifier);
  if (!embedUrl) throw new Error('Format link Spotify tidak didukung.');

  const response = await fetch(embedUrl, {
    headers: { 'User-Agent': 'Mozilla/5.0' },
    signal: AbortSignal.timeout(EMBED_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`Gagal mengambil embed Spotify: HTTP ${response.status}`);
  return response.text();
}

/**
 * Resolve query pertama dahulu, kemudian query lain dengan concurrency terhad.
 * @param {string[]} queries query artis dan judul
 * @param {function(string): Promise<object>} resolve fungsi resolve Lavalink
 * @param {number} concurrency maksimum pencarian paralel
 * @returns {Promise<Array<object>>} track berurutan, nilai null berarti tidak ditemukan
 */
async function resolveQueries(queries, resolve, concurrency = 3, onTrack = async () => {}) {
  const slots = queries.map(() => {
    let complete;
    const promise = new Promise((resolveSlot) => { complete = resolveSlot; });
    return { promise, complete };
  });
  let nextIndex = 0;
  const workers = Array.from({ length: Math.min(concurrency, queries.length) }, async () => {
    while (nextIndex < queries.length) {
      const index = nextIndex;
      nextIndex += 1;
      let track = null;
      for (let attempt = 0; attempt < 2 && !track; attempt += 1) {
        try {
          const result = await resolve(`ytsearch:${queries[index]}`);
          track = extractTracks(result).tracks[0] ?? null;
        } catch {
          track = null;
        }
      }
      slots[index].complete(track);
    }
  });
  const results = [];
  for (const slot of slots) {
    const track = await slot.promise;
    results.push(track);
    if (track) await onTrack(track);
  }
  await Promise.all(workers);
  return results;
}

/**
 * Siapkan lagu pertama dan pencarian sisanya tanpa menunggu playlist penuh.
 * @param {string} identifier URL Spotify yang sudah dinormalisasi router
 * @param {function(string): Promise<object>} resolve fungsi resolve Lavalink
 * @param {number} limit batas jumlah lagu
 * @returns {Promise<{name: string, first: object, remaining: Promise<Array<object>>}|{error: string}>} hasil bertahap
 */
async function resolveSpotifyQueueFast(identifier, resolve, limit = MUSIC_QUEUE_LIMIT, onTrack = async () => {}) {
  let html;
  try {
    html = await fetchSpotifyEmbed(identifier);
  } catch {
    return { error: 'error' };
  }
  const parsed = parseSpotifyEmbed(html, limit);
  if (!parsed.queries.length) return { error: 'empty' };

  const firstResults = await resolveQueries(parsed.queries.slice(0, 1), resolve, 1);
  if (!firstResults[0]) return { error: 'empty' };
  return {
    name: parsed.name,
    first: firstResults[0],
    remaining: resolveQueries(parsed.queries.slice(1), resolve, 3, onTrack),
  };
}

/**
 * Ubah link Spotify jadi daftar lagu YouTube (mode menunggu seluruh playlist).
 * @param {string} identifier URL Spotify yang sudah dinormalisasi router
 * @param {function(string): Promise<object>} resolve fungsi resolve Lavalink
 * @param {number} limit batas jumlah lagu
 * @returns {Promise<{tracks: Array<object>, name: string, error: ?string}>} hasil resolve
 */
async function resolveSpotifyQueue(identifier, resolve, limit = MUSIC_QUEUE_LIMIT) {
  const html = await fetchSpotifyEmbed(identifier).catch(() => null);
  if (!html) return { tracks: [], name: '', error: 'error' };
  const parsed = parseSpotifyEmbed(html, limit);
  if (!parsed.queries.length) return { tracks: [], name: parsed.name, error: 'empty' };
  const tracks = (await resolveQueries(parsed.queries, resolve)).filter(Boolean);
  return { tracks, name: parsed.name, error: tracks.length ? null : 'empty' };
}

module.exports = {
  buildEmbedUrl,
  parseSpotifyEmbed,
  fetchSpotifyEmbed,
  resolveSpotifyQueue,
  resolveSpotifyQueueFast,
};
