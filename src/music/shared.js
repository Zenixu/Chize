const runtime = require('./runtime');
const texts = require('./texts');
const { getState } = require('./state');
const { fetchLyrics, buildLyricsEmbed } = require('./lyrics');
const { paginateQueue } = require('./queue');
const { buildQueueEmbed, buildQueueControls, trackInfo } = require('./embed');

/**
 * Balas pesan lalu hapus setelah jeda singkat.
 * @param {import('discord.js').Message} message pesan pemicu
 * @param {string} content isi balasan
 * @param {number} delayMs jeda penghapusan
 * @returns {Promise<void>} selesai setelah balasan dikirim
 */
async function replyTemporary(message, content, delayMs = 2500) {
  const reply = await message.reply(content).catch(() => null);
  if (!reply?.delete) return;
  const timer = setTimeout(() => reply.delete().catch(() => null), delayMs);
  timer.unref?.();
}

/**
 * Ambil channel teks tempat perintah music terakhir dipakai.
 * @param {string} guildId ID guild
 * @returns {Promise<?import('discord.js').TextChannel>} channel atau null
 */
async function getTextChannel(guildId) {
  const channelId = getState(guildId).channelId;
  if (!channelId || !runtime.client) return null;
  return runtime.client.channels.fetch(channelId).catch(() => null);
}

/**
 * Kirim pesan sementara ke channel music.
 * @param {string} guildId ID guild
 * @param {string} content isi pesan
 * @param {number} delayMs jeda penghapusan
 * @returns {Promise<void>} selesai setelah pesan dikirim
 */
async function sendTemporaryToChannel(guildId, content, delayMs = 5000) {
  const channel = await getTextChannel(guildId);
  if (!channel?.send) return;
  const sent = await channel.send(content).catch(() => null);
  if (!sent?.delete) return;
  const timer = setTimeout(() => sent.delete().catch(() => null), delayMs);
  timer.unref?.();
}

const QUEUE_MESSAGE_TTL_MS = 60000;

/**
 * Jadwalkan embed queue hilang setelah 1 menit tanpa interaksi.
 * Panggil setiap embed queue dikirim/di-edit/diinteraksi supaya timer reset.
 * @param {object} state state guild
 * @returns {void}
 */
function touchQueueMessage(state) {
  clearTimeout(state.queueTimer);
  state.queueTimer = null;
  if (!state.queueMessage) return;
  const message = state.queueMessage;
  state.queueTimer = setTimeout(() => {
    if (state.queueMessage?.id === message.id) state.queueMessage = null;
    state.queueTimer = null;
    message.delete().catch(() => null);
  }, QUEUE_MESSAGE_TTL_MS);
  state.queueTimer.unref?.();
}

/**
 * Ambil payload embed lirik untuk lagu yang sedang diputar atau query user.
 * @param {string} query teks dari user
 * @param {?object} track lagu yang sedang diputar
 * @returns {Promise<?object>} payload balasan atau null bila tidak ada lirik
 */
async function lyricsPayload(query, track) {
  const info = track ? trackInfo(track) : null;
  if (!query && !info) return null;

  let found;
  try {
    found = await fetchLyrics({
      query,
      title: info?.title ?? '',
      artist: info?.author ?? '',
    });
  } catch (error) {
    console.error('Music lyrics:', error.message);
    return null;
  }
  return found ? { embeds: [buildLyricsEmbed(found)] } : null;
}

/**
 * Validasi voice channel user sebelum memutar music.
 * @param {import('discord.js').Message} message pesan pemicu
 * @returns {?string} pesan error atau null bila valid
 */
function validateVoice(message) {
  const voiceChannel = message.member?.voice?.channel;
  if (!voiceChannel) return texts.joinVoiceFirst;

  const botChannelId = runtime.shoukaku.connections.get(message.guild.id)?.channelId;
  if (botChannelId && botChannelId !== voiceChannel.id) {
    return texts.otherVoiceChannel;
  }
  const permissions = voiceChannel.permissionsFor(runtime.client.user);
  if (!permissions?.has(['Connect', 'Speak'])) {
    return texts.needPermissions;
  }
  return null;
}

/**
 * Susun payload embed queue untuk guild.
 * @param {string} guildId ID guild
 * @returns {object} payload Discord
 */
function queuePayload(guildId) {
  const state = getState(guildId);
  const page = paginateQueue(state.queue, state.queuePage);
  state.queuePage = page.page;
  return {
    embeds: [buildQueueEmbed({ guildName: runtime.client.guilds.cache.get(guildId)?.name ?? 'Chize', page })],
    components: buildQueueControls(page).map((row) => row.toJSON()),
  };
}

module.exports = {
  replyTemporary, getTextChannel, sendTemporaryToChannel, lyricsPayload,
  validateVoice, queuePayload, touchQueueMessage, QUEUE_MESSAGE_TTL_MS,
};
