const { MUSIC_QUEUE_LIMIT } = require('../config');

const YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be',
]);
const SPOTIFY_HOST = 'open.spotify.com';
const SPOTIFY_KINDS = new Set(['track', 'album', 'playlist']);

/**
 * Cek apakah teks tampak seperti URL.
 * @param {string} input teks dari user
 * @returns {boolean} true bila diawali http/https atau spotify URI
 */
function looksLikeUrl(input) {
  return /^https?:\/\//i.test(input) || /^spotify:[a-z]+:/i.test(input);
}

/**
 * Parse URL dengan aman.
 * @param {string} input teks URL
 * @returns {?URL} URL atau null bila invalid
 */
function parseUrl(input) {
  try {
    return new URL(input);
  } catch {
    return null;
  }
}

/**
 * Klasifikasikan identifier YouTube.
 * @param {URL} url URL YouTube
 * @returns {object} hasil klasifikasi atau error
 */
function classifyYoutube(url) {
  const host = url.hostname.toLowerCase();
  if (host === 'youtu.be') {
    const id = url.pathname.split('/').filter(Boolean)[0];
    return id
      ? { source: 'youtube', kind: 'track', identifier: `https://www.youtube.com/watch?v=${id}` }
      : { error: '❌ Invalid YouTube link.' };
  }

  const parts = url.pathname.split('/').filter(Boolean);
  if (url.pathname === '/watch') {
    const id = url.searchParams.get('v');
    if (!id) return { error: '❌ That YouTube link has no video.' };
    const list = url.searchParams.get('list');
    if (list?.startsWith('RD')) {
      return {
        source: 'youtube',
        kind: 'playlist',
        identifier: `https://www.youtube.com/watch?v=${id}&list=${list}`,
      };
    }
    return id
      ? { source: 'youtube', kind: 'track', identifier: `https://www.youtube.com/watch?v=${id}` }
      : { error: '❌ That YouTube link has no video.' };
  }
  if (parts[0] === 'playlist') {
    const list = url.searchParams.get('list');
    return list
      ? { source: 'youtube', kind: 'playlist', identifier: `https://www.youtube.com/playlist?list=${list}` }
      : { error: '❌ That YouTube playlist link has no ID.' };
  }
  for (const prefix of ['shorts', 'embed', 'live']) {
    if (parts[0] === prefix && parts[1]) {
      return { source: 'youtube', kind: 'track', identifier: `https://www.youtube.com/watch?v=${parts[1]}` };
    }
  }
  const mix = url.searchParams.get('list');
  if (mix && mix.startsWith('RD')) {
    return { source: 'youtube', kind: 'playlist', identifier: `https://www.youtube.com/playlist?list=${mix}` };
  }
  return { error: '❌ Unsupported YouTube link format.' };
}

/**
 * Klasifikasikan identifier Spotify.
 * @param {string} input URL atau URI Spotify
 * @returns {object} hasil klasifikasi atau error
 */
function classifySpotify(input) {
  let kind;
  let id;

  if (input.startsWith('spotify:')) {
    const parts = input.split(':');
    kind = parts[1]?.toLowerCase();
    id = parts[2];
  } else {
    const url = parseUrl(input);
    if (!url || url.hostname.toLowerCase() !== SPOTIFY_HOST) {
      return { error: '❌ Unknown Spotify host.' };
    }
    const parts = url.pathname.split('/').filter(Boolean);
    const index = parts.findIndex((part) => SPOTIFY_KINDS.has(part));
    if (index < 0) return { error: '❌ That Spotify link is not a track, album, or playlist.' };
    kind = parts[index];
    id = parts[index + 1];
  }

  if (!SPOTIFY_KINDS.has(kind) || !id) {
    return { error: '❌ Invalid Spotify link.' };
  }
  return {
    source: 'spotify',
    kind,
    identifier: `https://open.spotify.com/${kind}/${id}`,
  };
}

/**
 * Ubah input user jadi identifier Lavalink.
 * @param {string} input URL atau teks dari user
 * @returns {object} hasil dengan identifier atau error
 */
function classifyInput(input) {
  const text = input.trim();
  if (!text) return { error: '❌ Enter a YouTube/Spotify link or a song name.' };

  if (!looksLikeUrl(text)) {
    return { source: 'youtube', kind: 'search', identifier: `ytsearch:${text}` };
  }

  const url = parseUrl(text);
  if (text.startsWith('spotify:')) return classifySpotify(text);
  if (!url) return { error: '❌ Invalid URL.' };

  const host = url.hostname.toLowerCase();
  if (YOUTUBE_HOSTS.has(host)) return classifyYoutube(url);
  if (host === SPOTIFY_HOST) return classifySpotify(text);
  return { error: '❌ Only YouTube and Spotify links are supported.' };
}

/**
 * Ambil daftar lagu dari hasil resolve Lavalink.
 * @param {object} result hasil node.rest.resolve
 * @returns {{tracks: Array<object>, name: string, error: ?string}} lagu atau error
 */
function extractTracks(result) {
  if (!result) return { tracks: [], name: '', error: 'empty' };
  if (result.loadType === 'track') {
    return { tracks: [result.data], name: result.data?.info?.title ?? 'Lagu', error: null };
  }
  if (result.loadType === 'playlist') {
    return { tracks: result.data?.tracks ?? [], name: result.data?.info?.name ?? 'Playlist', error: null };
  }
  if (result.loadType === 'search') {
    return { tracks: result.data ?? [], name: 'Search results', error: null };
  }
  return { tracks: [], name: '', error: result.loadType === 'error' ? 'error' : 'empty' };
}

/**
 * Potong jumlah lagu sesuai sisa slot queue.
 * @param {Array<object>} tracks lagu dari Lavalink
 * @param {number} currentSize jumlah lagu yang sudah ada
 * @returns {{accepted: Array<object>, skipped: number}} hasil pemotongan
 */
function limitTracks(tracks, currentSize) {
  const slot = Math.max(0, MUSIC_QUEUE_LIMIT - currentSize);
  return { accepted: tracks.slice(0, slot), skipped: Math.max(0, tracks.length - slot) };
}

module.exports = { classifyInput, extractTracks, limitTracks, looksLikeUrl, parseUrl };
