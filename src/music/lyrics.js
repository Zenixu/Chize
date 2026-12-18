const { EmbedBuilder } = require('discord.js');

const LYRICS_API = 'https://lrclib.net/api/search';
const LYRICS_TIMEOUT_MS = 10000;
const LYRICS_MAX_LENGTH = 3800;
const EMBED_COLOR = 0x5865f2;

/**
 * Buanglabel video dari judul lagu agar pencarian lebih cocok.
 * @param {string} title judul dari metadata player
 * @returns {string} judul bersih
 */
function cleanTrackTitle(title) {
  return String(title ?? '').replace(/\s*[([][^\])]*[)\]]/g, '').trim();
}

/**
 * Pilih hasil pertama yang punya lirik polos.
 * @param {Array<object>} results hasil pencarian LRCLIB
 * @returns {?{title: string, artist: string, lyrics: string}} lirik terpilih
 */
function pickLyrics(results) {
  const match = Array.isArray(results)
    ? results.find((item) => typeof item?.plainLyrics === 'string' && item.plainLyrics.trim())
    : null;
  if (!match) return null;
  return {
    title: match.trackName ?? 'Lagu tidak diketahui',
    artist: match.artistName ?? '-',
    lyrics: match.plainLyrics,
  };
}

/**
 * Cari lirik lewat API publik LRCLIB tanpa kredensial.
 * @param {object} options opsi pencarian
 * @param {string} options.title judul lagu
 * @param {string} options.artist nama artis
 * @param {string} options.query teks bebas dari user
 * @returns {Promise<?object>} lirik atau null bila tidak ketemu
 * @throws {Error} bila request gagal
 */
async function fetchLyrics({ title = '', artist = '', query = '' } = {}) {
  const params = new URLSearchParams();
  if (query) {
    params.set('q', query);
  } else {
    params.set('track_name', cleanTrackTitle(title));
    if (artist && artist !== '-') params.set('artist_name', artist);
  }

  const response = await fetch(`${LYRICS_API}?${params}`, {
    headers: { 'User-Agent': 'Chize/1.0 (Discord music bot)' },
    signal: AbortSignal.timeout(LYRICS_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`Gagal mengambil lirik: HTTP ${response.status}`);
  return pickLyrics(await response.json());
}

/**
 * Susun embed lirik dengan batas panjang Discord.
 * @param {object} data lirik yang sudah dipilih
 * @returns {EmbedBuilder} embed lirik
 */
function buildLyricsEmbed({ title, artist, lyrics }) {
  const text = lyrics.length > LYRICS_MAX_LENGTH
    ? `${lyrics.slice(0, LYRICS_MAX_LENGTH)}\n…`
    : lyrics;
  return new EmbedBuilder()
    .setColor(EMBED_COLOR)
    .setTitle(`🎤 Lirik — ${title}`)
    .setDescription(`**${artist}**\n\n${text}`);
}

module.exports = {
  cleanTrackTitle,
  pickLyrics,
  fetchLyrics,
  buildLyricsEmbed,
};
