const {
  MUSIC_EMPTY_CHANNEL_TIMEOUT_MS,
  MUSIC_IDLE_TIMEOUT_MS,
} = require('../config');
const runtime = require('./runtime');
const texts = require('./texts');
const { getState, enqueue } = require('./state');
const { schedulePersist } = require('./persistence');
const { getTextChannel, sendTemporaryToChannel } = require('./shared');
const { resolveAutoplay } = require('./autoplay');
const {
  addTracks, advance, nextTrack, clearQueue,
} = require('./queue');
const { buildNowPlayingEmbed, buildNowPlayingControls } = require('./embed');
const { defaultListeningTracker } = require('./listening');

const attachedPlayers = new Set();

/**
 * Batalkan timer idle dan empty channel.
 * @param {object} state state music
 * @returns {void}
 */
function clearLeaveTimers(state) {
  clearTimeout(state.idleTimer);
  clearTimeout(state.emptyTimer);
  state.idleTimer = null;
  state.emptyTimer = null;
}

/**
 * Jadwalkan bot keluar setelah queue habis.
 * @param {string} guildId ID guild
 * @returns {void}
 */
function scheduleIdleLeave(guildId) {
  const state = getState(guildId);
  clearTimeout(state.idleTimer);
  state.idleTimer = setTimeout(() => {
    if (state.loadingPlaylist) return;
    runtime.shoukaku.leaveVoiceChannel(guildId).catch(() => null);
    clearQueue(state.queue);
    schedulePersist(guildId, state);
    state.sessionOwnerId = null;
  }, MUSIC_IDLE_TIMEOUT_MS);
  state.idleTimer.unref?.();
}

/**
 * Cek apakah masih ada manusia di voice channel bot.
 * @param {string} guildId ID guild
 * @param {string} channelId ID voice channel
 * @returns {boolean} true bila masih ada manusia
 */
function hasHumansInVoice(guildId, channelId) {
  const guild = runtime.client.guilds.cache.get(guildId);
  if (!guild) return false;
  return guild.voiceStates.cache.some(
    (voiceState) => voiceState.channelId === channelId && !voiceState.member?.user?.bot,
  );
}

/**
 * Jadwalkan bot keluar bila voice channel kosong.
 * @param {string} guildId ID guild
 * @returns {void}
 */
function scheduleEmptyLeave(guildId) {
  const state = getState(guildId);
  const channelId = runtime.shoukaku.connections.get(guildId)?.channelId;
  if (!channelId || hasHumansInVoice(guildId, channelId)) return;
  clearTimeout(state.emptyTimer);
  state.emptyTimer = setTimeout(() => {
    if (hasHumansInVoice(guildId, channelId)) return;
    runtime.shoukaku.leaveVoiceChannel(guildId).catch(() => null);
    clearQueue(state.queue);
    schedulePersist(guildId, state);
    state.sessionOwnerId = null;
  }, MUSIC_EMPTY_CHANNEL_TIMEOUT_MS);
  state.emptyTimer.unref?.();
}

/**
 * Mainkan lagu yang sedang aktif di state guild.
 * @param {string} guildId ID guild
 * @returns {Promise<void>} selesai setelah perintah play dikirim
 */
async function playCurrent(guildId, startPositionMs = 0) {
  const state = getState(guildId);
  const player = runtime.shoukaku.players.get(guildId);
  const track = state.queue.current;
  if (!player || !track) return;
  if (player.paused) await player.setPaused(false);
  await player.playTrack({ track: { encoded: track.encoded }, position: Math.max(0, startPositionMs) });
}

/**
 * Perbarui embed now playing.
 * @param {string} guildId ID guild
 * @returns {Promise<void>} selesai setelah embed diperbarui
 */
async function updateNowPlaying(guildId) {
  const state = getState(guildId);
  const player = runtime.shoukaku.players.get(guildId);
  const track = state.queue.current;
  if (!player || !track) return;

  const payload = {
    embeds: [buildNowPlayingEmbed({
      track,
      position: player.position ?? 0,
      queuePosition: 1,
      queueSize: state.queue.tracks.length + 1,
      volume: state.volume,
      loop: state.loopMode,
      autoplay: state.autoplay,
      paused: player.paused,
    })],
    components: buildNowPlayingControls(player.paused, state.autoplay, state.loopMode),
  };

  if (state.controlMessage) {
    await state.controlMessage.edit(payload).catch(() => null);
    return;
  }
  const channel = await getTextChannel(guildId);
  if (!channel?.send) return;
  state.controlMessage = await channel.send(payload).catch(() => null);
}

/**
 * Hapus embed now playing lama sebelum lagu berikutnya.
 * @param {object} state state music guild
 * @returns {Promise<void>} selesai setelah pesan lama dihapus
 */
async function clearNowPlayingMessage(state) {
  if (!state.controlMessage) return;
  await state.controlMessage.delete().catch(() => null);
  state.controlMessage = null;
}

/**
 * Isi antrean kosong dengan lagu serupa saat autoplay dinyalakan,
 * supaya antrean langsung terlihat dan tidak menunggu lagu selesai.
 * @param {string} guildId ID guild
 * @returns {Promise<number>} jumlah lagu yang ditambahkan
 */
async function fillAutoplayQueue(guildId) {
  const state = getState(guildId);
  if (!state.autoplay || state.autoplayLoading) return 0;
  if (state.queue.tracks.length > 0 || !state.queue.current) return 0;
  const node = runtime.shoukaku.options.nodeResolver(runtime.shoukaku.nodes);
  if (!node) return 0;
  state.autoplayLoading = true;
  try {
    const tracks = await resolveAutoplay(node, state.queue.current, state.queue.history);
    const { accepted } = addTracks(state.queue, tracks, state.autoplayRequester);
    if (accepted) {
      await sendTemporaryToChannel(guildId, texts.autoplayAdded(accepted));
    }
    return accepted;
  } catch (error) {
    console.error('Music autoplay:', error.message);
    return 0;
  } finally {
    state.autoplayLoading = false;
  }
}

/**
 * Lanjut ke lagu berikutnya.
 * @param {string} guildId ID guild
 * @param {object} options opsi lanjutan
 * @param {boolean} options.loop apakah ini akhir lagu alami, bukan skip manual
 * @returns {Promise<void>} selesai setelah lagu berikutnya diputar
 */
async function playNext(guildId, { loop = false } = {}) {
  const state = getState(guildId);
  clearTimeout(state.idleTimer);
  // Track berganti: vote skip lama tidak berlaku untuk track berikutnya.
  state.skipVotes?.clear();
  state.skipVoteTrackKey = null;
  if (loop && state.loopMode === 'track' && state.queue.current) {
    await playCurrent(guildId);
    await updateNowPlaying(guildId);
    return;
  }
  const next = nextTrack(state.queue, loop ? state.loopMode : 'off');
  if (!next) {
    if (state.loadingPlaylist) return;
    if (state.autoplay && !state.autoplayLoading) {
      const previous = state.queue.history.at(-1);
      const node = runtime.shoukaku.options.nodeResolver(runtime.shoukaku.nodes);
      if (previous && node) {
        state.autoplayLoading = true;
        try {
          const tracks = await resolveAutoplay(node, previous, state.queue.history);
          for (const track of tracks) {
            if (!track.info) track.info = {};
            track.info.requester = state.autoplayRequester ?? previous.info?.requester ?? null;
          }
          const { accepted } = addTracks(state.queue, tracks, state.autoplayRequester ?? previous.info?.requester ?? null);
          if (accepted && advance(state.queue)) {
            await clearNowPlayingMessage(state);
            await playCurrent(guildId);
            await updateNowPlaying(guildId);
            await sendTemporaryToChannel(guildId, texts.autoplayAdded(accepted));
            return;
          }
        } catch (error) {
          console.error('Music autoplay:', error.message);
        } finally {
          state.autoplayLoading = false;
        }
      }
    }
    await sendTemporaryToChannel(guildId, texts.queueEnded);
    scheduleIdleLeave(guildId);
    return;
  }
  await clearNowPlayingMessage(state);
  await playCurrent(guildId);
  await updateNowPlaying(guildId);
}

/**
 * Cek apakah event gagal masih perlu diproses.
 * @param {object} state state music guild
 * @param {string} key kunci lagu yang gagal
 * @param {number} now waktu saat ini dalam ms
 * @returns {boolean} true bila event belum pernah ditangani
 */
function shouldHandleFailure(state, key, now = Date.now()) {
  if (state.lastFailureKey === key && now - state.lastFailureAt < 5000) return false;
  state.lastFailureKey = key;
  state.lastFailureAt = now;
  return true;
}

/**
 * Tangani gagal putar sekali per lagu agar end dan exception tidak dobel.
 * @param {string} guildId ID guild
 * @param {object} event event player
 * @param {string} notice pesan ke user
 * @returns {void}
 */
function handleFailedTrack(guildId, event, notice) {
  const state = getState(guildId);
  const key = event?.track?.encoded ?? event?.track ?? `${guildId}:unknown`;
  if (!shouldHandleFailure(state, key)) return;
  enqueue(guildId, async () => {
    await sendTemporaryToChannel(guildId, notice);
    await playNext(guildId);
  }).catch((error) => console.error('Music failure:', error.message));
}

/**
 * Pasang event player Shoukaku untuk satu guild.
 * @param {string} guildId ID guild
 * @param {import('shoukaku').Player} player player
 * @returns {void}
 */
function attachPlayerEvents(guildId, player) {
  if (attachedPlayers.has(guildId)) return;
  attachedPlayers.add(guildId);

  player.on('end', (data) => {
    if (data.reason === 'finished') {
      enqueue(guildId, () => playNext(guildId, { loop: true })).catch((error) => {
        console.error('Music end:', error.message);
      });
    }
  });

  player.on('stuck', (data) => {
    handleFailedTrack(guildId, data, texts.trackStuck);
  });

  player.on('exception', (data) => {
    handleFailedTrack(guildId, data, texts.trackFailed);
  });
}

/**
 * Hentikan music dan bersihkan state guild.
 * @param {string} guildId ID guild
 * @returns {Promise<void>} selesai setelah state dibersihkan
 */
async function stopMusic(guildId) {
  const state = getState(guildId);
  state.skipVotes?.clear();
  state.skipVoteTrackKey = null;
  // Tulis akumulasi waktu dengar sebelum sesi berakhir.
  await defaultListeningTracker.flushGuild(guildId).catch(() => null);
  clearTimeout(state.sleepTimer);
  state.sleepTimer = null;
  state.sleepUntil = null;
  state.loadingPlaylist = false;
  state.playlistLoadId += 1;
  clearQueue(state.queue);
  state.sessionOwnerId = null;
  await runtime.shoukaku.leaveVoiceChannel(guildId).catch(() => null);
  if (state.controlMessage) {
    await state.controlMessage.delete().catch(() => null);
    state.controlMessage = null;
  }
  if (state.queueMessage) {
    await state.queueMessage.delete().catch(() => null);
    state.queueMessage = null;
  }
  state.queuePage = 0;
}

module.exports = { clearLeaveTimers, scheduleEmptyLeave, playCurrent, updateNowPlaying, clearNowPlayingMessage, fillAutoplayQueue, playNext, shouldHandleFailure, attachPlayerEvents, stopMusic };
