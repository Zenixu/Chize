const { AUTOPLAY_TRACK_LIMIT } = require('../config');
const { extractTracks } = require('./router');
const { resolveWithRetry } = require('./resolve');

const YOUTUBE_ID_PATTERN = /^[a-zA-Z0-9_-]{11}$/;

/**
 * Ambil ID video YouTube dari metadata track.
 * @param {object} track track Lavalink
 * @returns {?string} ID video atau null
 */
function getYoutubeId(track) {
  const info = track?.info ?? track ?? {};
  if (YOUTUBE_ID_PATTERN.test(info.identifier ?? '')) return info.identifier;
  try {
    const url = new URL(info.uri ?? '');
    if (!['youtube.com', 'www.youtube.com', 'music.youtube.com'].includes(url.hostname)) return null;
    const id = url.searchParams.get('v') ?? url.pathname.split('/').filter(Boolean)[1];
    return YOUTUBE_ID_PATTERN.test(id ?? '') ? id : null;
  } catch {
    return null;
  }
}

/**
 * Bangun identifier mix YouTube dari satu lagu.
 * @param {object} track track Lavalink
 * @returns {?string} identifier mix atau null bila bukan YouTube
 */
function buildMixIdentifier(track) {
  const id = getYoutubeId(track);
  return id ? `https://www.youtube.com/watch?v=${id}&list=RD${id}` : null;
}

/**
 * Pilih lagu autoplay yang belum dipakai.
 * @param {Array<object>} tracks kandidat dari Lavalink
 * @param {object} current lagu yang baru selesai
 * @param {Array<object>} history riwayat lagu
 * @param {number} limit batas lagu
 * @returns {Array<object>} lagu autoplay
 */
function filterAutoplayTracks(tracks, current, history = [], limit = AUTOPLAY_TRACK_LIMIT) {
  const seen = new Set();
  for (const track of history) {
    const id = getYoutubeId(track);
    if (id) seen.add(id);
    if (track?.encoded) seen.add(track.encoded);
  }
  const currentId = getYoutubeId(current);
  if (currentId) seen.add(currentId);
  if (current?.encoded) seen.add(current.encoded);

  const accepted = [];
  for (const track of tracks) {
    const id = getYoutubeId(track);
    const key = track?.encoded ?? id;
    if (!key || seen.has(key) || (id && seen.has(id))) continue;
    seen.add(key);
    if (id) seen.add(id);
    accepted.push(track);
    if (accepted.length >= limit) break;
  }
  return accepted;
}

/**
 * Ambil lagu serupa dari mix YouTube.
 * @param {object} node node Lavalink
 * @param {object} current lagu yang baru selesai
 * @param {Array<object>} history riwayat lagu
 * @returns {Promise<Array<object>>} lagu autoplay
 */
async function resolveAutoplay(node, current, history) {
  const identifier = buildMixIdentifier(current);
  if (!identifier || !node?.rest?.resolve) return [];
  const result = await resolveWithRetry(node, identifier);
  const extracted = extractTracks(result);
  return filterAutoplayTracks(extracted.tracks, current, history);
}

module.exports = {
  AUTOPLAY_TRACK_LIMIT,
  getYoutubeId,
  buildMixIdentifier,
  filterAutoplayTracks,
  resolveAutoplay,
};
