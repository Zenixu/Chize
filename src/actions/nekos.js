const { EmbedBuilder } = require('discord.js');

const API_BASE = 'https://nekos.best/api/v2';
const REQUEST_TIMEOUT_MS = 5000;
const ACTION_ENDPOINTS = new Map([
  ['baka', 'baka'],
  ['cuddle', 'cuddle'],
  ['feed', 'feed'],
  ['hug', 'hug'],
  ['kiss', 'kiss'],
  ['pat', 'pat'],
  ['poke', 'poke'],
  ['slap', 'slap'],
  ['tickle', 'tickle'],
]);

/**
 * Cek apakah URL GIF berasal dari host API yang dipercaya.
 * @param {string} url URL dari respons API
 * @returns {boolean} true bila URL HTTPS nekos.best
 */
function isTrustedGifUrl(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:'
      && parsed.hostname === 'nekos.best'
      && parsed.pathname.startsWith('/api/v2/');
  } catch {
    return false;
  }
}

/**
 * Ambil satu GIF anime dari endpoint action yang diizinkan.
 * @param {string} action nama action dari command user
 * @returns {Promise<string>} URL GIF HTTPS
 * @throws {Error} bila action tidak dikenal atau API gagal
 */
async function fetchActionGif(action) {
  const endpoint = ACTION_ENDPOINTS.get(action);
  if (!endpoint) throw new Error('Action tidak dikenal.');

  const response = await fetch(`${API_BASE}/${endpoint}`, {
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);

  const body = await response.json();
  const url = Array.isArray(body?.results) ? body.results[0]?.url : null;
  if (!isTrustedGifUrl(url)) throw new Error('URL GIF tidak valid.');
  return url;
}

/**
 * Susun embed action dengan GIF.
 * @param {object} options opsi embed
 * @param {string} options.action nama action
 * @param {string} options.authorId ID pengirim
 * @param {string} options.targetId ID target
 * @param {string} options.gifUrl URL GIF terverifikasi
 * @returns {object} payload balasan Discord
 */
function buildActionPayload({ action, authorId, targetId, gifUrl }) {
  const embed = new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle(`🎬 ${action}`)
    .setDescription(`<@${authorId}> melakukan **${action}** kepada <@${targetId}>.`)
    .setImage(gifUrl);
  return { embeds: [embed] };
}

module.exports = {
  ACTION_ENDPOINTS,
  isTrustedGifUrl,
  fetchActionGif,
  buildActionPayload,
};
