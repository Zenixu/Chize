const { MessageFlags } = require('discord.js');
const { Shoukaku, Connectors } = require('shoukaku');
const {
  MUSIC_EMPTY_CHANNEL_TIMEOUT_MS,
  MUSIC_IDLE_TIMEOUT_MS,
} = require('../config');
const { classifyInput, extractTracks } = require('./router');
const { resolveSpotifyQueueFast } = require('./spotify');
const { resolveAutoplay } = require('./autoplay');
const { resolveWithRetry } = require('./resolve');
const { shouldSkipTrack } = require('./authorization');
const {
  parseSleepDuration,
  parseSeekPosition,
  MUSIC_SLASH_COMMAND_NAMES,
  registerMusicSlashCommands,
  handleMusicSlashCommand: routeMusicSlashCommand,
} = require('./slash');
const { fetchLyrics, buildLyricsEmbed } = require('./lyrics');
const {
  createQueue,
  addTracks,
  promoteTrack,
  removeTrack,
  clearUpcomingTracks,
  advance,
  nextTrack,
  clearQueue,
  shuffleQueue,
  paginateQueue,
  recentHistory,
} = require('./queue');
const {
  buildNowPlayingEmbed,
  buildNowPlayingControls,
  buildSearchPicker,
  buildQueueEmbed,
  buildQueueControls,
  trackInfo,
} = require('./embed');

const shoukakuOptions = {
  resume: true,
  resumeTimeout: 30,
  reconnectTries: 3,
  reconnectInterval: 5,
  restTimeout: 60,
  moveOnDisconnect: false,
  voiceConnectionTimeout: 15,
};

const states = new Map();
const attachedPlayers = new Set();
let client;
let shoukaku;

/**
 * Ambil atau buat state music untuk satu guild.
 * @param {string} guildId ID guild
 * @returns {object} state music
 */
function getState(guildId) {
  if (!states.has(guildId)) {
    states.set(guildId, {
      queue: createQueue(),
      queuePage: 0,
      volume: 100,
      loopMode: 'off',
      autoplay: false,
      autoplayRequester: null,
      autoplayLoading: false,
      loadingPlaylist: false,
      playlistLoadId: 0,
      channelId: null,
      controlMessage: null,
      queueMessage: null,
      emptyTimer: null,
      idleTimer: null,
      sleepTimer: null,
      sleepUntil: null,
      lastFailureKey: null,
      lastFailureAt: 0,
      ops: Promise.resolve(),
    });
  }
  return states.get(guildId);
}

/**
 * Jalankan operasi music per guild secara berurutan.
 * @param {string} guildId ID guild
 * @param {Function} task fungsi async yang dijalankan
 * @returns {Promise<unknown>} hasil operasi
 */
function enqueue(guildId, task) {
  const state = getState(guildId);
  state.ops = state.ops.then(task, task);
  return state.ops;
}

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
  if (!channelId || !client) return null;
  return client.channels.fetch(channelId).catch(() => null);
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
    shoukaku.leaveVoiceChannel(guildId).catch(() => null);
    clearQueue(state.queue);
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
  const guild = client.guilds.cache.get(guildId);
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
  const channelId = shoukaku.connections.get(guildId)?.channelId;
  if (!channelId || hasHumansInVoice(guildId, channelId)) return;
  clearTimeout(state.emptyTimer);
  state.emptyTimer = setTimeout(() => {
    if (hasHumansInVoice(guildId, channelId)) return;
    shoukaku.leaveVoiceChannel(guildId).catch(() => null);
    clearQueue(state.queue);
  }, MUSIC_EMPTY_CHANNEL_TIMEOUT_MS);
  state.emptyTimer.unref?.();
}

/**
 * Mainkan lagu yang sedang aktif di state guild.
 * @param {string} guildId ID guild
 * @returns {Promise<void>} selesai setelah perintah play dikirim
 */
async function playCurrent(guildId) {
  const state = getState(guildId);
  const player = shoukaku.players.get(guildId);
  const track = state.queue.current;
  if (!player || !track) return;
  if (player.paused) await player.setPaused(false);
  await player.playTrack({ track: { encoded: track.encoded } });
}

/**
 * Perbarui embed now playing.
 * @param {string} guildId ID guild
 * @returns {Promise<void>} selesai setelah embed diperbarui
 */
async function updateNowPlaying(guildId) {
  const state = getState(guildId);
  const player = shoukaku.players.get(guildId);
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
  const node = shoukaku.options.nodeResolver(shoukaku.nodes);
  if (!node) return 0;
  state.autoplayLoading = true;
  try {
    const tracks = await resolveAutoplay(node, state.queue.current, state.queue.history);
    const { accepted } = addTracks(state.queue, tracks, state.autoplayRequester);
    if (accepted) {
      await sendTemporaryToChannel(guildId, `🎼 Autoplay: ${accepted} lagu serupa ditambahkan ke antrean.`);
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
      const node = shoukaku.options.nodeResolver(shoukaku.nodes);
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
            await sendTemporaryToChannel(guildId, `🎼 Autoplay: ${accepted} lagu serupa ditambahkan.`);
            return;
          }
        } catch (error) {
          console.error('Music autoplay:', error.message);
        } finally {
          state.autoplayLoading = false;
        }
      }
    }
    await sendTemporaryToChannel(guildId, '🎼 Antrean habis. Chize keluar dalam 60 detik.');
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
    handleFailedTrack(guildId, data, '⚠️ Lagu macet. Chize lanjut ke lagu berikutnya.');
  });

  player.on('exception', (data) => {
    handleFailedTrack(guildId, data, '⚠️ Lagu bermasalah. Chize lanjut ke lagu berikutnya.');
  });
}

/**
 * Validasi voice channel user sebelum memutar music.
 * @param {import('discord.js').Message} message pesan pemicu
 * @returns {?string} pesan error atau null bila valid
 */
function validateVoice(message) {
  const voiceChannel = message.member?.voice?.channel;
  if (!voiceChannel) return '❌ Masuk voice channel dulu ya.';

  const botChannelId = shoukaku.connections.get(message.guild.id)?.channelId;
  if (botChannelId && botChannelId !== voiceChannel.id) {
    return '❌ Chize sedang di voice channel lain.';
  }
  const permissions = voiceChannel.permissionsFor(client.user);
  if (!permissions?.has(['Connect', 'Speak'])) {
    return '❌ Chize butuh permission Connect dan Speak di voice channel itu.';
  }
  return null;
}

/**
 * Proses command c!play.
 * @param {import('discord.js').Message} message pesan pemicu
 * @param {string} input URL atau query
 * @returns {Promise<void>} selesai setelah lagu masuk queue
 */
async function handlePlay(message, input) {
  const guildId = message.guild.id;
  if (!shoukaku) {
    await replyTemporary(message, '❌ Music belum siap. Coba lagi sebentar.', 10000);
    return;
  }
  await enqueue(guildId, async () => {
    const voiceError = validateVoice(message);
    if (voiceError) {
      await replyTemporary(message, voiceError);
      return;
    }

    const route = classifyInput(input);
    if (route.error) {
      await replyTemporary(message, route.error);
      return;
    }
    const node = shoukaku.options.nodeResolver(shoukaku.nodes);
    if (!node) {
      await replyTemporary(message, '❌ Music belum siap. Coba lagi sebentar.', 10000);
      return;
    }

    const state = getState(guildId);
    state.channelId = message.channel.id;
    clearLeaveTimers(state);

    let player = shoukaku.players.get(guildId);
    if (!player) {
      player = await shoukaku.joinVoiceChannel({
        guildId,
        channelId: message.member.voice.channel.id,
        shardId: 0,
      });
      attachPlayerEvents(guildId, player);
    }

    if (route.source === 'spotify') {
      if (state.loadingPlaylist) {
        await replyTemporary(message, '⏳ Playlist lain masih dimuat. Tunggu sebentar.', 5000);
        return;
      }
      state.loadingPlaylist = true;
      const loadId = ++state.playlistLoadId;
      const staged = await resolveSpotifyQueueFast(
        route.identifier,
        (identifier) => resolveWithRetry(node, identifier),
        undefined,
        async (track) => enqueue(guildId, async () => {
          if (loadId !== state.playlistLoadId) return;
          if (!track.info) track.info = {};
          track.info.requester = message.author.id;
          addTracks(state.queue, [track], message.author.id);
          if (!state.queue.current) {
            advance(state.queue);
            await playCurrent(guildId);
          }
          await updateNowPlaying(guildId);
        }),
      );
      if ('error' in staged) {
        state.loadingPlaylist = false;
        await replyTemporary(
          message,
          staged.error === 'error'
            ? '❌ Playlist Spotify tidak bisa dibaca. Pastikan playlist public.'
            : '❌ Lagu pertama playlist tidak bisa ditemukan di YouTube.',
          8000,
        );
        return;
      }

      if (!state.queue.current) {
        state.queue.current = staged.first;
        staged.first.info.requester = message.author.id;
        await playCurrent(guildId);
        await updateNowPlaying(guildId);
      } else {
        staged.first.info.requester = message.author.id;
        addTracks(state.queue, [staged.first], message.author.id);
      }
      await message.reply(`🎵 Playlist ${staged.name} dimuat. Lagu pertama mulai; lagu berikutnya masuk antrean bertahap.`);
      staged.remaining
        .then(() => enqueue(guildId, async () => {
          if (loadId !== state.playlistLoadId) return;
          state.loadingPlaylist = false;
          await updateNowPlaying(guildId);
        }))
        .catch((error) => {
          console.error('Spotify playlist resolve:', error.message);
          enqueue(guildId, async () => {
            if (loadId !== state.playlistLoadId) return;
            state.loadingPlaylist = false;
            await updateNowPlaying(guildId);
          }).catch((queueError) => console.error('Spotify playlist queue:', queueError.message));
        });
      return;
    }

    let result;
    try {
      result = await resolveWithRetry(node, route.identifier);
    } catch (error) {
      console.error('Music resolve:', error.message);
      await replyTemporary(message, '❌ Music belum siap. Coba lagi sebentar.', 10000);
      return;
    }
    const extracted = extractTracks(result);
    if (extracted.error === 'empty') {
      await replyTemporary(message, `❌ Tidak ditemukan lagu untuk ${input}.`, 5000);
      return;
    }
    if (extracted.error === 'error') {
      await replyTemporary(message, '❌ Gagal memuat sumber. Coba source lain.', 10000);
      return;
    }

    if (route.kind === 'search') {
      const tracks = extracted.tracks.slice(0, 10);
      if (!tracks.length) {
        await replyTemporary(message, `❌ Tidak ditemukan lagu untuk ${input}.`, 5000);
        return;
      }
      state.searchPickers ??= new Map();
      for (const picker of state.searchPickers.values()) clearTimeout(picker.timer);
      state.searchPickers.clear();
      for (const track of tracks) {
        if (!track.info) track.info = {};
        track.info.requester = message.author.id;
      }
      const pickerMessage = await message.reply(buildSearchPicker(input, tracks));
      const timer = setTimeout(() => state.searchPickers.delete(pickerMessage.id), 60000);
      timer.unref?.();
      state.searchPickers.set(pickerMessage.id, {
        requesterId: message.author.id,
        channelId: message.channel.id,
        voiceChannelId: message.member.voice.channel.id,
        tracks,
        timer,
      });
      return;
    }

    const tracks = extracted.tracks;
    for (const track of tracks) {
      if (!track.info) track.info = {};
      track.info.requester = message.author.id;
    }
    const { accepted, skipped } = addTracks(state.queue, tracks, message.author.id);
    if (!accepted) {
      await replyTemporary(message, '❌ Queue sudah penuh (500 lagu).', 5000);
      return;
    }
    if (!state.queue.current) {
      advance(state.queue);
      await playCurrent(guildId);
    }
    await updateNowPlaying(guildId);
    const skippedText = skipped ? ` (${skipped} lagu terpotong)` : '';
    await message.reply(`🎵 Ditambahkan ${accepted} lagu dari ${extracted.name}${skippedText}.`);
  });
}

/**
 * Hentikan music dan bersihkan state guild.
 * @param {string} guildId ID guild
 * @returns {Promise<void>} selesai setelah state dibersihkan
 */
async function stopMusic(guildId) {
  const state = getState(guildId);
  clearTimeout(state.sleepTimer);
  state.sleepTimer = null;
  state.sleepUntil = null;
  state.loadingPlaylist = false;
  state.playlistLoadId += 1;
  clearQueue(state.queue);
  await shoukaku.leaveVoiceChannel(guildId).catch(() => null);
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
    embeds: [buildQueueEmbed({ guildName: client.guilds.cache.get(guildId)?.name ?? 'Chize', page })],
    components: buildQueueControls(page).map((row) => row.toJSON()),
  };
}

/**
 * Proses tombol dan select menu music.
 * @param {import('discord.js').Interaction} interaction interaksi Discord
 * @returns {Promise<void>} selesai setelah interaksi diproses
 */
async function handleMusicInteraction(interaction) {
  if (!shoukaku) {
    await interaction.reply({ content: '❌ Music belum siap.', flags: MessageFlags.Ephemeral }).catch(() => null);
    return;
  }
  if (interaction.customId === 'music_lyrics') {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral }).catch(() => null);
    if (!interaction.deferred) return;
    const track = getState(interaction.guild.id).queue.current;
    const payload = await lyricsPayload('', track);
    await interaction.editReply(payload ?? { content: '❌ Lirik tidak ditemukan.' }).catch(() => null);
    return;
  }

  if (interaction.customId === 'music_pick') {
    const state = getState(interaction.guild.id);
    const picker = state.searchPickers?.get(interaction.message.id);
    if (!picker) {
      await interaction.reply({ content: '⌛ Pilihan lagu sudah kedaluwarsa. Cari lagi.', flags: MessageFlags.Ephemeral }).catch(() => null);
      return;
    }
    if (picker.requesterId !== interaction.user.id) {
      await interaction.reply({ content: '❌ Hanya peminta lagu yang bisa memilih.', flags: MessageFlags.Ephemeral }).catch(() => null);
      return;
    }
    const track = picker.tracks[Number(interaction.values?.[0])];
    if (!track) {
      await interaction.reply({ content: '❌ Pilihan lagu tidak valid.', flags: MessageFlags.Ephemeral }).catch(() => null);
      return;
    }
    clearTimeout(picker.timer);
    state.searchPickers.delete(interaction.message.id);
    await interaction.deferUpdate().catch(() => null);
    await interaction.message.edit({ components: [] }).catch(() => null);
    await enqueue(interaction.guild.id, async () => {
      const player = shoukaku.players.get(interaction.guild.id);
      const voiceChannelId = client.guilds.cache.get(interaction.guild.id)?.members.cache.get(picker.requesterId)?.voice.channelId;
      if (!voiceChannelId || voiceChannelId !== picker.voiceChannelId) {
        await sendTemporaryToChannel(picker.channelId, '❌ Masuk voice channel yang sama seperti saat mencari lagu.');
        return;
      }
      track.info.requester = picker.requesterId;
      addTracks(state.queue, [track], picker.requesterId);
      clearLeaveTimers(state);
      if (!player) {
        const joined = await shoukaku.joinVoiceChannel({
          guildId: interaction.guild.id,
          channelId: picker.voiceChannelId,
          shardId: 0,
        });
        attachPlayerEvents(interaction.guild.id, joined);
      }
      if (!state.queue.current) {
        advance(state.queue);
        await playCurrent(interaction.guild.id);
      }
      await updateNowPlaying(interaction.guild.id);
      await sendTemporaryToChannel(interaction.guild.id, `🎵 Diputar: ${trackInfo(track).title}`);
    });
    return;
  }

  const guildId = interaction.guild.id;
  await enqueue(guildId, async () => {
    const state = getState(guildId);
    const player = shoukaku.players.get(guildId);

    if (interaction.customId === 'music_close') {
      await interaction.message.delete().catch(() => null);
      if (state.queueMessage?.id === interaction.message.id) state.queueMessage = null;
      if (state.controlMessage?.id === interaction.message.id) state.controlMessage = null;
      return;
    }
    if (interaction.customId === 'music_promote') {
      const index = Number(interaction.values?.[0]);
      const moved = promoteTrack(state.queue, index);
      if (!moved) {
        await interaction.reply({ content: '❌ Lagu tidak ditemukan di antrean.', flags: MessageFlags.Ephemeral }).catch(() => null);
        return;
      }
      state.queuePage = 0;
      await interaction.deferUpdate().catch(() => null);
      await playNext(guildId);
      if (state.queueMessage) {
        await state.queueMessage.edit(queuePayload(guildId)).catch(() => null);
      }
      await sendTemporaryToChannel(guildId, `⏭ Memutar ${trackInfo(moved).title}.`);
      return;
    }

    await interaction.deferUpdate().catch(() => null);

    switch (interaction.customId) {
      case 'music_pause':
        if (player) await player.setPaused(!player.paused);
        await updateNowPlaying(guildId);
        break;
      case 'music_skip': {
        if (!shouldSkipTrack(state.queue.current, interaction.user.id)) {
          await interaction.followUp({ content: '❌ Hanya peminta lagu ini yang bisa skip.', flags: MessageFlags.Ephemeral }).catch(() => null);
          break;
        }
        if (player) await playNext(guildId);
        break;
      }
      case 'music_previous': {
        const previous = state.queue.history.at(-1);
        if (!previous) {
          await interaction.followUp({ content: '❌ Belum ada lagu sebelumnya.', flags: MessageFlags.Ephemeral }).catch(() => null);
          break;
        }
        state.queue.history.pop();
        state.queue.tracks.unshift(previous);
        await playNext(guildId);
        break;
      }
      case 'music_loop': {
        state.loopMode = state.loopMode === 'off' ? 'track' : state.loopMode === 'track' ? 'queue' : 'off';
        await updateNowPlaying(guildId);
        break;
      }
      case 'music_stop':
        await stopMusic(guildId);
        break;
      case 'music_shuffle':
        shuffleQueue(state.queue);
        state.queuePage = 0;
        if (state.queueMessage) await state.queueMessage.edit(queuePayload(guildId)).catch(() => null);
        break;
      case 'music_voldown':
      case 'music_volup': {
        const step = interaction.customId === 'music_volup' ? 10 : -10;
        state.volume = Math.min(100, Math.max(0, state.volume + step));
        await player?.setGlobalVolume(state.volume);
        await updateNowPlaying(guildId);
        break;
      }
      case 'music_autoplay': {
        state.autoplay = !state.autoplay;
        if (state.autoplay) state.autoplayRequester = interaction.user.id;
        await updateNowPlaying(guildId);
        if (state.autoplay) await fillAutoplayQueue(guildId);
        break;
      }
      case 'music_queue': {
        const channel = await getTextChannel(guildId);
        if (channel?.send) {
          state.queueMessage = await channel.send(queuePayload(guildId)).catch(() => null);
        }
        break;
      }
      case 'music_prev':
      case 'music_next': {
        state.queuePage += interaction.customId === 'music_next' ? 1 : -1;
        if (state.queueMessage) {
          await state.queueMessage.edit(queuePayload(guildId)).catch(() => null);
        }
        break;
      }
      case 'playnext': {
        const moved = promoteTrack(state.queue, Number(args) - 1);
        if (!moved) {
          await replyTemporary(message, '❌ Nomor lagu tidak valid. Cek `c!queue`.', 5000);
          return;
        }
        state.queuePage = 0;
        await playNext(guildId);
        if (state.queueMessage) {
          await state.queueMessage.edit(queuePayload(guildId)).catch(() => null);
        }
        await message.reply(`⏭ Memutar ${trackInfo(moved).title}.`);
        break;
      }
      case 'history': {
        const recent = recentHistory(state.queue, 10);
        if (!recent.length) {
          await replyTemporary(message, '❌ Belum ada lagu yang selesai diputar.', 5000);
          return;
        }
        const nomor = Number(args);
        if (args) {
          const track = recent[nomor - 1];
          if (!track) {
            await replyTemporary(message, '❌ Nomor history tidak valid. Cek `c!history`.', 5000);
            return;
          }
          if (!player) {
            await replyTemporary(message, '❌ Putar lagu dulu, baru history bisa diputar ulang.', 5000);
            return;
          }
          track.info ??= {};
          track.info.requester = message.author.id;
          state.queue.tracks.unshift(track);
          if (!state.queue.current) {
            advance(state.queue);
            await playCurrent(guildId);
            await updateNowPlaying(guildId);
          }
          await message.reply(`🎵 ${trackInfo(track).title} dimasukkan ke depan antrean.`);
          return;
        }
        const lines = recent.map((track, index) => {
          const info = trackInfo(track);
          return `**${index + 1}.** ${info.title} — ${info.author}`;
        });
        await message.reply(
          `🕘 **History lagu** (terbaru dulu)\n${lines.join('\n')}\nPutar ulang: \`c!history <nomor>\` atau \`/history nomor:<nomor>\`.`,
        );
        break;
      }
      case 'sleep': {
        const parsed = parseSleepDuration(args);
        if (parsed.error) {
          await replyTemporary(message, parsed.error, 8000);
          return;
        }
        clearTimeout(state.sleepTimer);
        state.sleepTimer = null;
        state.sleepUntil = null;
        if (parsed.off) {
          await message.reply('💤 Sleep timer cancelled.');
          return;
        }
        if (!player) {
          await replyTemporary(message, '❌ Tidak ada music yang sedang diputar.', 5000);
          return;
        }
        state.sleepUntil = Date.now() + parsed.ms;
        state.sleepTimer = setTimeout(() => {
          enqueue(guildId, async () => {
            await sendTemporaryToChannel(guildId, '💤 Sleep timer finished. Chize stops and leaves the voice channel.');
            await stopMusic(guildId);
          }).catch((error) => console.error('Music sleep:', error.message));
        }, parsed.ms);
        state.sleepTimer.unref?.();
        await message.reply(`💤 Sleep timer: Chize will stop in ${parsed.label}. Cancel with \`/sleep duration:off\`.`);
        break;
      }
      case 'seek': {
        const position = parseSeekPosition(args);
        if (position === null) {
          await replyTemporary(message, '❌ Format seek tidak dikenal. Pakai `c!seek 1:30` atau `c!seek 90`.', 5000);
          return;
        }
        const length = trackInfo(state.queue.current).length;
        if (length && position >= length) {
          await replyTemporary(message, '❌ Posisi seek melebihi durasi lagu.', 5000);
          return;
        }
        await player.seekTo(position);
        await updateNowPlaying(guildId);
        await message.reply(`⏩ Seek ke ${Math.floor(position / 60000)}:${String(Math.floor(position / 1000) % 60).padStart(2, '0')}.`);
        break;
      }
      case 'previous': {
        const previous = state.queue.history.at(-1);
        if (!previous) {
          await replyTemporary(message, '❌ Belum ada lagu sebelumnya.', 5000);
          return;
        }
        state.queue.history.pop();
        state.queue.tracks.unshift(previous);
        await playNext(guildId);
        await message.reply(`⏮ Memutar lagi ${trackInfo(previous).title}.`);
        break;
      }
      default:
        break;
    }
  });
}

/**
 * Inisialisasi Shoukaku dan event voice.
 * @param {import('discord.js').Client} discordClient client bot
 * @returns {?import('shoukaku').Shoukaku} manager music atau null bila config kosong
 */
function initMusic(discordClient) {
  client = discordClient;
  const host = process.env.LAVALINK_HOST;
  const port = process.env.LAVALINK_PORT ?? '2333';
  const password = process.env.LAVALINK_PASSWORD;
  if (!host || !password) {
    console.warn('Music nonaktif: LAVALINK_HOST atau LAVALINK_PASSWORD kosong.');
    return null;
  }

  shoukaku = new Shoukaku(new Connectors.DiscordJS(client), [
    { name: 'local', url: `${host}:${port}`, auth: password, secure: false },
  ], shoukakuOptions);

  shoukaku.on('ready', (name) => {
    console.log(`Lavalink node ${name} terhubung.`);
  });
  shoukaku.on('error', (name, error) => {
    console.error(`Lavalink ${name}:`, error?.message ?? error);
  });

  client.on('voiceStateUpdate', (oldState, newState) => {
    const guildId = newState.guild.id;
    const botChannelId = shoukaku.connections.get(guildId)?.channelId;
    if (!botChannelId) return;
    if (oldState.channelId === botChannelId && newState.channelId !== botChannelId) {
      scheduleEmptyLeave(guildId);
    }
    if (newState.channelId === botChannelId) {
      clearTimeout(getState(guildId).emptyTimer);
    }
  });

  return shoukaku;
}

/**
 * Proses command music selain play.
 * @param {import('discord.js').Message} message pesan pemicu
 * @param {string} command nama command tanpa prefix
 * @param {string} args argumen mentah
 * @returns {Promise<void>} selesai setelah command diproses
 */
async function handleMusicCommand(message, command, args) {
  const guildId = message.guild.id;
  if (!shoukaku) {
    await replyTemporary(message, '❌ Music belum siap. Coba lagi sebentar.', 10000);
    return;
  }
  await enqueue(guildId, async () => {
    const state = getState(guildId);
    const player = shoukaku.players.get(guildId);
    if (!player && !['queue', 'join', 'lyrics', 'autoplay', 'history', 'sleep'].includes(command)) {
      await replyTemporary(message, '❌ Tidak ada music yang sedang diputar.');
      return;
    }
    state.channelId = message.channel.id;

    switch (command) {
      case 'join': {
        const voiceError = validateVoice(message);
        if (voiceError) {
          await replyTemporary(message, voiceError);
          return;
        }
        const channelId = message.member.voice.channel.id;
        if (shoukaku.connections.get(guildId)?.channelId === channelId) {
          await message.reply('✅ Chize sudah ada di voice channel ini.');
          return;
        }
        const joined = await shoukaku.joinVoiceChannel({ guildId, channelId, shardId: 0 });
        attachPlayerEvents(guildId, joined);
        await message.reply(`✅ Chize masuk ke <#${channelId}>.`);
        break;
      }
      case 'pause':
      case 'resume':
        await player.setPaused(command === 'pause');
        await updateNowPlaying(guildId);
        break;
      case 'skip': {
        if (!shouldSkipTrack(state.queue.current, message.author.id)) {
          await replyTemporary(message, '❌ Hanya peminta lagu ini yang bisa skip.');
          return;
        }
        await playNext(guildId);
        break;
      }
      case 'stop':
        await stopMusic(guildId);
        await message.reply('🛑 Music dihentikan.');
        return;
      case 'queue': {
        state.queuePage = 0;
        const channel = await getTextChannel(guildId);
        if (channel?.send) state.queueMessage = await channel.send(queuePayload(guildId)).catch(() => null);
        break;
      }
      case 'np':
        await updateNowPlaying(guildId);
        break;
      case 'lyrics': {
        const payload = await lyricsPayload(args, state.queue.current);
        if (!payload) {
          await replyTemporary(
            message,
            args ? '❌ Lirik tidak ditemukan.' : '❌ Masukkan judul lagu atau putar lagu dulu.',
            5000,
          );
          return;
        }
        await message.reply(payload);
        break;
      }
      case 'remove': {
        const removed = removeTrack(state.queue, Number(args) - 1);
        if (!removed) {
          await replyTemporary(message, '❌ Nomor lagu tidak valid. Cek `c!queue`.', 5000);
          return;
        }
        state.queuePage = 0;
        if (state.queueMessage) {
          await state.queueMessage.edit(queuePayload(guildId)).catch(() => null);
        }
        await message.reply(`🗑 ${trackInfo(removed).title} dibuang dari antrean.`);
        break;
      }
      case 'clear': {
        const count = clearUpcomingTracks(state.queue);
        state.queuePage = 0;
        if (state.queueMessage) {
          await state.queueMessage.edit(queuePayload(guildId)).catch(() => null);
        }
        await message.reply(`🗑 ${count} lagu dibuang dari antrean. Lagu saat ini tetap diputar.`);
        break;
      }
      case 'loop': {
        const mode = args.toLowerCase();
        if (!['', 'off', 'track', 'queue'].includes(mode)) {
          await replyTemporary(message, '❌ Pakai: `c!loop`, `c!loop track`, `c!loop queue`, atau `c!loop off`.', 5000);
          return;
        }
        state.loopMode = mode === '' ? (state.loopMode === 'off' ? 'track' : 'off') : mode;
        await updateNowPlaying(guildId);
        await message.reply(`🔁 Loop: ${state.loopMode}.`);
        break;
      }
      case 'autoplay': {
        const mode = args.toLowerCase();
        if (!['', 'on', 'off', 'enable', 'disable'].includes(mode)) {
          await replyTemporary(message, '❌ Pakai: `c!autoplay`, `c!autoplay enable`, atau `c!autoplay disable`.', 5000);
          return;
        }
        state.autoplay = mode === '' ? !state.autoplay : (mode === 'on' || mode === 'enable');
        if (state.autoplay) state.autoplayRequester = message.author.id;
        await updateNowPlaying(guildId);
        if (state.autoplay) await fillAutoplayQueue(guildId);
        await message.reply(`🎼 autoplay *${state.autoplay ? 'enable' : 'disable'}*`);
        break;
      }
      case 'shuffle':
        shuffleQueue(state.queue);
        state.queuePage = 0;
        if (state.queueMessage) await state.queueMessage.edit(queuePayload(guildId)).catch(() => null);
        break;
      case 'volume': {
        const value = Number(args);
        if (!Number.isInteger(value) || value < 0 || value > 100) {
          await replyTemporary(message, '❌ Volume harus angka 0 sampai 100.');
          return;
        }
        state.volume = value;
        await player.setGlobalVolume(value);
        await updateNowPlaying(guildId);
        break;
      }
      default:
        break;
    }
  });
}

/**
 * Proses slash command musik memakai handler prefix yang sama.
 * @param {import('discord.js').ChatInputCommandInteraction} interaction interaksi slash
 * @returns {Promise<void>} selesai setelah command diproses
 */
function handleMusicSlashCommand(interaction) {
  return routeMusicSlashCommand(interaction, { handlePlay, handleMusicCommand });
}

module.exports = {
  initMusic,
  handlePlay,
  handleMusicCommand,
  handleMusicInteraction,
  handleMusicSlashCommand,
  MUSIC_SLASH_COMMAND_NAMES,
  registerMusicSlashCommands,
  stopMusic,
  shouldHandleFailure,
  clearNowPlayingMessage,
  shouldSkipTrack,
};
