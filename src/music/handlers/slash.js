const { SlashCommandBuilder } = require('discord.js');

const MAX_SLEEP_MS = 24 * 60 * 60 * 1000;

/**
 * Parse durasi sleep timer.
 * Format diterima: "off" (batal), "90" (menit), "30m"/"30menit", "2h"/"2jam".
 * Maksimal 24 jam.
 * @param {string} input teks dari user
 * @returns {{off?: boolean, ms?: number, label?: string, error?: string}} hasil parse
 */
function parseSleepDuration(input) {
  const text = String(input ?? '').trim().toLowerCase();
  if (text === 'off' || text === 'batal') return { off: true };
  const match = text.match(/^(\d+(?:[.,]\d+)?)\s*(m|menit|h|jam)?$/);
  if (!match) {
    return { error: '❌ Invalid sleep duration. Use minutes, e.g. `2`, `30`, `120`, or `off` to cancel.' };
  }
  const value = Number(match[1].replace(',', '.'));
  const unit = match[2] ?? 'm';
  const ms = Math.round(value * (unit === 'h' || unit === 'jam' ? 60 * 60 * 1000 : 60 * 1000));
  if (!Number.isFinite(ms) || ms <= 0) {
    return { error: '❌ Sleep duration must be more than 0 minutes.' };
  }
  if (ms > MAX_SLEEP_MS) {
    return { error: '❌ Sleep is capped at 1440 minutes (24 hours).' };
  }
  const totalMinutes = Math.round(ms / 60000);
  const label = `${totalMinutes} minute${totalMinutes === 1 ? '' : 's'}`;
  return { ms, label };
}

/**
 * Parse posisi seek.
 * Format diterima: "90" (detik), "1:30" (menit:detik), "1:02:03" (jam:menit:detik).
 * @param {string} input teks dari user
 * @returns {?number} posisi dalam milidetik, atau null bila tidak valid
 */
function parseSeekPosition(input) {
  const text = String(input ?? '').trim();
  if (/^\d+$/.test(text)) return Number(text) * 1000;
  const match = text.match(/^(?:(\d+):)?([0-5]?\d):([0-5]\d)$/);
  if (!match) return null;
  const hours = Number(match[1] ?? 0);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  return ((hours * 60 + minutes) * 60 + seconds) * 1000;
}

/**
 * Definisi slash command musik.
 * @returns {Array<object>} payload application commands
 */
function musicSlashCommands() {
  const simple = (name, description) => new SlashCommandBuilder()
    .setName(name)
    .setDescription(description);
  return [
    simple('play', 'Play a song from a name, link, or search query')
      .addStringOption((option) => option
        .setName('query')
        .setDescription('Song title or YouTube/Spotify link')
        .setRequired(true)),
    simple('skip', 'Skip the current track'),
    simple('queue', 'Show the song queue'),
    simple('stop', 'Stop the music and leave the voice channel'),
    simple('pause', 'Pause the current track'),
    simple('resume', 'Resume the current track'),
    simple('autoplay', 'Automatically play similar songs when the queue ends')
      .addStringOption((option) => option
        .setName('mode')
        .setDescription('Enable or disable autoplay')
        .setRequired(true)
        .addChoices(
          { name: 'enable', value: 'enable' },
          { name: 'disable', value: 'disable' },
        )),
    simple('playnext', 'Play a queued track now by its queue id')
      .addIntegerOption((option) => option
        .setName('id')
        .setDescription('Track id from the queue, check /queue first')
        .setRequired(true)
        .setMinValue(1)),
    simple('history', 'Show recently played tracks, or replay one of them')
      .addIntegerOption((option) => option
        .setName('number')
        .setDescription('Number in the history list to replay')
        .setMinValue(1)
        .setMaxValue(10)),
    simple('sleep', 'Stop and leave voice after a timer (max 1440 minutes)')
      .addStringOption((option) => option
        .setName('duration')
        .setDescription('Minutes until stop, e.g. 2, 30, 120, or off to cancel')
        .setRequired(true)),
    simple('previous', 'Play the previous track again'),
    simple('nowplaying', 'Show the currently playing track'),
    simple('volume', 'Set the volume from 0 to 100')
      .addIntegerOption((option) => option
        .setName('level')
        .setDescription('Volume from 0 to 100')
        .setRequired(true)
        .setMinValue(0)
        .setMaxValue(100)),
    simple('loop', 'Set the loop mode')
      .addStringOption((option) => option
        .setName('mode')
        .setDescription('Loop mode')
        .setRequired(true)
        .addChoices(
          { name: 'off', value: 'off' },
          { name: 'track', value: 'track' },
          { name: 'queue', value: 'queue' },
        )),
    simple('shuffle', 'Shuffle the queue'),
    simple('lyrics', 'Show lyrics for the current track or a given title')
      .addStringOption((option) => option
        .setName('title')
        .setDescription('Song title (leave empty for the current track)')),
    simple('remove', 'Remove a track from the queue by its id')
      .addIntegerOption((option) => option
        .setName('id')
        .setDescription('Track id from the queue, check /queue first')
        .setRequired(true)
        .setMinValue(1)),
    simple('clearqueue', 'Remove all tracks from the queue'),
    simple('favorite', 'Save the current track to your favorites'),
    simple('favorites', 'Show your favorites, or play one by number')
      .addIntegerOption((option) => option
        .setName('number')
        .setDescription('Favorite number to play (leave empty to list)')
        .setMinValue(1)),
    simple('unfavorite', 'Remove a track from your favorites by number')
      .addIntegerOption((option) => option
        .setName('number')
        .setDescription('Favorite number from /favorites')
        .setRequired(true)
        .setMinValue(1)),
    simple('voteskip', 'Vote to skip the current track'),
  ].map((command) => command.toJSON());
}

const MUSIC_SLASH_COMMAND_NAMES = new Set(musicSlashCommands().map((command) => command.name));

/**
 * Daftarkan slash command musik sebagai global application commands.
 * Command global lain yang sudah ada (mis. /help, /menu) dipertahankan.
 * @param {import('discord.js').Client} client client Discord yang sudah ready
 * @returns {Promise<void>} selesai setelah registrasi
 */
async function registerMusicSlashCommands(client) {
  const definitions = musicSlashCommands();
  const existing = await client.application.commands.fetch();
  const kept = [...existing.values()]
    .filter((command) => !MUSIC_SLASH_COMMAND_NAMES.has(command.name)
      && command.name !== 'help' && command.name !== 'top')
    .map((command) => command.toJSON());
  const topCommand = new SlashCommandBuilder()
    .setName('top')
    .setDescription('Papan skor Chize di server ini')
    .addStringOption((option) => option
      .setName('category')
      .setDescription('Kategori papan skor')
      .addChoices(
        { name: 'total', value: 'total' },
        { name: 'music', value: 'music' },
        { name: 'sk', value: 'sk' },
        { name: 'trivia', value: 'trivia' },
        { name: 'tk', value: 'tk' },
        { name: 'ta', value: 'ta' },
      ))
    .toJSON();
  const helpCommand = new SlashCommandBuilder()
    .setName('help')
    .setDescription('Tampilkan daftar topik bantuan Chize')
    .addStringOption((option) => option
      .setName('topic')
      .setDescription('Topik bantuan, misalnya music')
      .addChoices(
        { name: 'music', value: 'music' },
        { name: 'action', value: 'action' },
        { name: 'voice', value: 'voice' },
        { name: 'ask', value: 'ask' },
      ))
    .toJSON();
  await client.application.commands.set([...kept, helpCommand, topCommand, ...definitions]);
  console.log(`Music slash commands registered: ${definitions.length}.`);
}

/**
 * Bungkus interaction slash jadi objek mirip message supaya
 * handlePlay/handleMusicCommand yang ada bisa dipakai ulang.
 * Balasan pertama memakai editReply (interaction sudah di-defer),
 * balasan berikutnya followUp.
 * @param {import('discord.js').ChatInputCommandInteraction} interaction interaksi slash
 * @returns {object} message adapter dengan flag `replied`
 */
function buildSlashMessage(interaction) {
  const adapter = {
    guild: interaction.guild,
    channel: interaction.channel,
    author: interaction.user,
    member: interaction.member,
    replied: false,
    async reply(payload) {
      const body = typeof payload === 'string' ? { content: payload } : payload;
      if (!adapter.replied) {
        adapter.replied = true;
        return interaction.editReply(body);
      }
      return interaction.followUp(body);
    },
  };
  return adapter;
}

// Konfirmasi singkat bila handler tidak membalas sendiri
// (queue/np/shuffle mengirim embed lewat channel, bukan reply).
const SLASH_CONFIRMATIONS = {
  queue: '🎼 Queue shown below.',
  nowplaying: '🎵 Current track shown below.',
  shuffle: '🔀 Queue shuffled.',
  pause: '⏸ Paused.',
  resume: '▶️ Resumed.',
  skip: '⏭ Skipped.',
  previous: '⏮ Playing the previous track.',
};

/**
 * Proses slash command musik dengan memakai ulang handler prefix.
 * @param {import('discord.js').ChatInputCommandInteraction} interaction interaksi slash
 * @param {object} handlers handler musik yang sudah ada
 * @param {Function} handlers.handlePlay handler play
 * @param {Function} handlers.handleMusicCommand handler command musik lain
 * @returns {Promise<void>} selesai setelah command diproses
 */
async function handleMusicSlashCommand(interaction, { handlePlay, handleMusicCommand }) {
  if (!interaction.guild) {
    await interaction.reply({ content: '❌ Music commands only work in a server.', ephemeral: true }).catch(() => null);
    return;
  }
  await interaction.deferReply();
  const message = buildSlashMessage(interaction);
  const options = interaction.options;
  const name = interaction.commandName;

  if (name === 'play') {
    await handlePlay(message, options.getString('query', true).trim());
  } else {
    const argsByCommand = {
      autoplay: () => options.getString('mode', true),
      playnext: () => String(options.getInteger('id', true)),
      history: () => String(options.getInteger('number') ?? ''),
      sleep: () => options.getString('duration', true),
      volume: () => String(options.getInteger('level', true)),
      loop: () => options.getString('mode', true),
      lyrics: () => options.getString('title') ?? '',
      remove: () => String(options.getInteger('id', true)),
      favorites: () => String(options.getInteger('number') ?? ''),
      unfavorite: () => String(options.getInteger('number', true)),
    };
    const command = name === 'nowplaying' ? 'np' : name === 'clearqueue' ? 'clear' : name;
    await handleMusicCommand(message, command, (argsByCommand[name]?.() ?? '').trim());
  }

  if (!message.replied) {
    await interaction.editReply(SLASH_CONFIRMATIONS[name] ?? '✅ Done.').catch(() => null);
  }
}

module.exports = {
  MAX_SLEEP_MS,
  parseSleepDuration,
  parseSeekPosition,
  musicSlashCommands,
  MUSIC_SLASH_COMMAND_NAMES,
  registerMusicSlashCommands,
  buildSlashMessage,
  handleMusicSlashCommand,
};
