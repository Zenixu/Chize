// Command favorit: simpan lagu yang sedang diputar, daftar, putar lagi,
// hapus. Dipakai prefix (c!favorite/c!favorites/c!unfavorite), slash
// (/favorite, /favorites, /unfavorite), tombol ⭐ Favorite, dan select
// menu daftar favorit. Semua UI Inggris.

const runtime = require('../runtime');
const texts = require('../texts');
const { getState } = require('../state');
const { replyTemporary, validateVoice } = require('../shared');
const { advance } = require('../queue');
const { trackInfo, buildFavoritesEmbed, buildFavoritesControls } = require('../embed');
const {
  clearLeaveTimers, playCurrent, updateNowPlaying, attachPlayerEvents,
} = require('../player');
const { defaultFavoritesStore, FAVORITES_LIMIT } = require('../favorites');

/**
 * Simpan lagu yang sedang diputar ke favorit user.
 * @param {string} guildId ID guild
 * @param {string} userId ID user
 * @returns {Promise<string>} pesan hasil untuk user
 */
async function saveCurrentToFavorites(guildId, userId) {
  const track = getState(guildId).queue.current;
  if (!track) return texts.nothingPlaying;
  const result = await defaultFavoritesStore.addFavorite(userId, track);
  if (!result) return texts.favoritesUnavailable;
  const title = trackInfo(track).title;
  if (result.duplicate) return texts.favoriteDuplicate(title);
  if (result.full) return texts.favoritesFull(FAVORITES_LIMIT);
  return texts.favoriteSaved(title, result.count);
}

/**
 * Putar satu track favorit: gabung voice bila belum, antre di depan
 * bila sedang ada lagu, langsung main bila idle.
 * Pemanggil harus di dalam enqueue guild.
 * @param {object} message pesan/adapter pemicu (guild, member, author)
 * @param {object} track track favorit
 * @returns {Promise<string>} pesan hasil untuk user
 */
async function playFavoriteTrack(message, track) {
  const guildId = message.guild.id;
  const state = getState(guildId);
  const voiceError = validateVoice(message);
  if (voiceError) return voiceError;
  state.channelId = message.channel.id;
  clearLeaveTimers(state);

  let player = runtime.shoukaku.players.get(guildId);
  if (!player) {
    player = await runtime.shoukaku.joinVoiceChannel({
      guildId,
      channelId: message.member.voice.channel.id,
      shardId: 0,
    });
    attachPlayerEvents(guildId, player);
    state.sessionOwnerId = message.author.id;
  }
  const queued = {
    encoded: track.encoded,
    info: { ...track.info, requester: message.author.id },
  };
  state.queue.tracks.unshift(queued);
  if (!state.queue.current) {
    advance(state.queue);
    await playCurrent(guildId);
    await updateNowPlaying(guildId);
    return texts.favoritePlaying(trackInfo(queued).title);
  }
  await updateNowPlaying(guildId);
  return texts.favoriteQueued(trackInfo(queued).title);
}

/**
 * Tangani command favorit dari prefix/slash.
 * @param {object} message pesan/adapter pemicu
 * @param {string} command favorite|favorites|unfavorite
 * @param {string} args argumen (nomor untuk favorites/unfavorite)
 * @returns {Promise<void>} selesai setelah dibalas
 */
async function handleFavoritesCommand(message, command, args) {
  const guildId = message.guild.id;
  const userId = message.author.id;

  if (command === 'favorite') {
    await message.reply(await saveCurrentToFavorites(guildId, userId));
    return;
  }

  if (command === 'unfavorite') {
    const number = Number(args);
    if (!Number.isInteger(number) || number < 1) {
      await replyTemporary(message, texts.favoriteInvalidNumber, 5000);
      return;
    }
    const result = await defaultFavoritesStore.removeFavorite(userId, number);
    if (!result) {
      await replyTemporary(message, texts.favoritesUnavailable, 5000);
      return;
    }
    if (!result.removed) {
      await replyTemporary(message, texts.favoriteInvalidNumber, 5000);
      return;
    }
    await message.reply(texts.favoriteRemoved(trackInfo(result.removed).title));
    return;
  }

  // favorites: tanpa nomor tampilkan daftar, dengan nomor putar.
  const favorites = await defaultFavoritesStore.listFavorites(userId);
  if (!favorites) {
    await replyTemporary(message, texts.favoritesUnavailable, 5000);
    return;
  }
  if (!favorites.length) {
    await replyTemporary(message, texts.favoritesEmpty, 8000);
    return;
  }
  if (args) {
    const track = favorites[Number(args) - 1];
    if (!track) {
      await replyTemporary(message, texts.favoriteInvalidNumber, 5000);
      return;
    }
    await message.reply(await playFavoriteTrack(message, track));
    return;
  }
  const displayName = message.member?.displayName
    ?? message.author.globalName
    ?? message.author.username
    ?? 'Your';
  const listMessage = await message.reply({
    embeds: [buildFavoritesEmbed({ displayName, tracks: favorites })],
    components: buildFavoritesControls(favorites),
  }).catch(() => null);
  if (listMessage?.delete) {
    const timer = setTimeout(() => listMessage.delete().catch(() => null), 60000);
    timer.unref?.();
  }
}

module.exports = { saveCurrentToFavorites, playFavoriteTrack, handleFavoritesCommand };
