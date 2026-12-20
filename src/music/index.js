const { Shoukaku, Connectors } = require('shoukaku');
const runtime = require('./runtime');
const { getState } = require('./state');
const {
  scheduleEmptyLeave, stopMusic, shouldHandleFailure, clearNowPlayingMessage,
} = require('./player');
const { shouldSkipTrack } = require('./authorization');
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
