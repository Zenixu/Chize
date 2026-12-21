const { Shoukaku, Connectors } = require('shoukaku');
const runtime = require('./runtime');
const { getState } = require('./state');
const {
  scheduleEmptyLeave, stopMusic, shouldHandleFailure, clearNowPlayingMessage, playCurrent, updateNowPlaying, attachPlayerEvents,
} = require('./player');
const { shouldSkipTrack } = require('./authorization');
const { restoreAllQueues, schedulePersist } = require('./persistence');
const { advance } = require('./queue');
const { defaultListeningTracker, SAMPLE_MS } = require('./listening');
const { flushAllPersist } = require('./state');
const { handlePlay } = require('./handlers/play');
const { handleMusicCommand } = require('./handlers/prefix');
const { handleMusicInteraction } = require('./handlers/buttons');
const {
  MUSIC_SLASH_COMMAND_NAMES,
  registerMusicSlashCommands,
  handleMusicSlashCommand: routeMusicSlashCommand,
} = require('./handlers/slash');

const shoukakuOptions = {
  resume: true,
  resumeTimeout: 30,
  reconnectTries: 3,
  reconnectInterval: 5,
  restTimeout: 60,
  moveOnDisconnect: false,
  voiceConnectionTimeout: 15,
};

/**
 * Initialize Shoukaku and voice events.
 * This is the only music file that knows about the host bot's client,
 * so the rest of src/music can move to a standalone music bot as-is.
 * @param {import('discord.js').Client} discordClient bot client
 * @returns {?import('shoukaku').Shoukaku} music manager, or null when config is missing
 */
function initMusic(discordClient) {
  runtime.client = discordClient;
  const host = process.env.LAVALINK_HOST;
  const port = process.env.LAVALINK_PORT ?? '2333';
  const password = process.env.LAVALINK_PASSWORD;
  if (!host || !password) {
    console.warn('Music disabled: LAVALINK_HOST or LAVALINK_PASSWORD is empty.');
    return null;
  }

  runtime.shoukaku = new Shoukaku(new Connectors.DiscordJS(runtime.client), [
    { name: 'local', url: `${host}:${port}`, auth: password, secure: false },
  ], shoukakuOptions);

  runtime.shoukaku.on('ready', (name) => {
    console.log(`Lavalink node ${name} connected.`);
  });
  runtime.shoukaku.on('error', (name, error) => {
    console.error(`Lavalink ${name}:`, error?.message ?? error);
  });

  // Statistik waktu dengar: sample berkala siapa yang di voice bersama
  // Chize saat lagu benar-benar diputar (tidak pause, tidak deafened).
  const listeningTimer = setInterval(() => {
    for (const [guildId, player] of runtime.shoukaku.players) {
      const state = getState(guildId);
      const channelId = runtime.shoukaku.connections.get(guildId)?.channelId;
      const guild = runtime.client.guilds.cache.get(guildId);
      const listenerIds = [];
      if (channelId && guild?.voiceStates?.cache) {
        for (const voiceState of guild.voiceStates.cache.values()) {
          if (voiceState.channelId !== channelId) continue;
          if (voiceState.member?.user?.bot) continue;
          if (voiceState.selfDeaf || voiceState.serverDeaf) continue;
          listenerIds.push(voiceState.id ?? voiceState.member?.id);
        }
      }
      if (player && !player.paused && state.queue.current) schedulePersist(guildId, state);
      defaultListeningTracker.sample(guildId, {
        playing: Boolean(player && !player.paused && state.queue.current),
        track: state.queue.current,
        listenerIds: listenerIds.filter(Boolean),
      }).catch(() => null);
    }
  }, SAMPLE_MS);
  listeningTimer.unref?.();

  runtime.client.on('voiceStateUpdate', (oldState, newState) => {
    const guildId = newState.guild.id;
    const botChannelId = runtime.shoukaku.connections.get(guildId)?.channelId;
    if (!botChannelId) return;
    if (oldState.channelId === botChannelId && newState.channelId !== botChannelId) {
      scheduleEmptyLeave(guildId);
    }
    if (newState.channelId === botChannelId) {
      clearTimeout(getState(guildId).emptyTimer);
    }
  });

  return runtime.shoukaku;
}

/**
 * Route a music slash command through the same handlers as the prefix.
 * @param {import('discord.js').ChatInputCommandInteraction} interaction slash interaction
 * @returns {Promise<void>} resolves after the command is handled
 */
function handleMusicSlashCommand(interaction) {
  return routeMusicSlashCommand(interaction, { handlePlay, handleMusicCommand });
}

/**
 * Pulihkan semua antrean persisten setelah bot ready (rotasi/restart).
 * @returns {Promise<number>} jumlah guild yang antreannya dipulihkan
 */
async function restorePersistedQueues() {
  const restored = await restoreAllQueues(getState);
  // Handover nyaris tanpa jeda: bila snapshot segar (<10 menit) dan lagu
  // sedang diputar saat box lama mati, langsung join voice lagi dan
  // lanjut dari posisi tersimpan tanpa menunggu perintah user.
  for (const guild of runtime.client.guilds.cache.values()) {
    const state = getState(guild.id);
    const fresh = state.resumeSnapshotAt && Date.now() - state.resumeSnapshotAt < 10 * 60 * 1000;
    if (!fresh || !state.resumeWasPlaying || !state.voiceChannelId || !state.queue.tracks.length) continue;
    const humans = guild.voiceStates.cache.some(
      (vs) => vs.channelId === state.voiceChannelId && !vs.member?.user?.bot,
    );
    if (!humans) continue;
    try {
      const player = await runtime.shoukaku.joinVoiceChannel({
        guildId: guild.id, channelId: state.voiceChannelId, shardId: 0,
      });
      attachPlayerEvents(guild.id, player);
      if (advance(state.queue)) {
        await playCurrent(guild.id, state.resumePositionMs || 0);
        await updateNowPlaying(guild.id);
        console.log(`Music auto-resumed for guild ${guild.id} at ${state.resumePositionMs || 0}ms.`);
      }
    } catch (error) {
      console.error('Music auto-resume:', error.message);
    }
  }
  return restored;
}

/**
 * Flush semua state persisten sebelum shutdown: snapshot antrean dan
 * akumulasi waktu dengar.
 * @returns {Promise<void>} selesai setelah flush dicoba
 */
async function flushMusicState() {
  await Promise.all([
    flushAllPersist().catch(() => null),
    defaultListeningTracker.flushAll().catch(() => null),
  ]);
}

module.exports = {
  initMusic,
  restorePersistedQueues,
  flushMusicState,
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
