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
    return { error: '❌ Format sleep tidak dikenal. Pakai `30m`, `2h`, `90` (menit), atau `off`.' };
  }
  const value = Number(match[1].replace(',', '.'));
  const unit = match[2] ?? 'm';
  const ms = Math.round(value * (unit === 'h' || unit === 'jam' ? 60 * 60 * 1000 : 60 * 1000));
  if (!Number.isFinite(ms) || ms <= 0) {
    return { error: '❌ Durasi sleep harus lebih dari 0.' };
  }
  if (ms > MAX_SLEEP_MS) {
    return { error: '❌ Sleep maksimal 24 jam. Pakai durasi 24 jam atau kurang.' };
  }
  const totalMinutes = Math.round(ms / 60000);
  const label = totalMinutes >= 60
    ? `${Math.floor(totalMinutes / 60)} jam${totalMinutes % 60 ? ` ${totalMinutes % 60} menit` : ''}`
    : `${totalMinutes} menit`;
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
    simple('play', 'Putar lagu dari link atau judul')
      .addStringOption((option) => option
        .setName('query')
        .setDescription('Link YouTube/Spotify atau judul lagu')
        .setRequired(true)),
    simple('skip', 'Lewati lagu yang sedang diputar'),
    simple('queue', 'Lihat antrean lagu'),
    simple('stop', 'Hentikan musik dan keluar voice'),
    simple('pause', 'Jeda lagu'),
    simple('resume', 'Lanjutkan lagu'),
    simple('autoplay', 'Lagu serupa otomatis setelah antrean habis')
      .addStringOption((option) => option
        .setName('mode')
        .setDescription('Nyalakan atau matikan autoplay')
        .setRequired(true)
        .addChoices(
          { name: 'enable', value: 'enable' },
          { name: 'disable', value: 'disable' },
        )),
    simple('playnext', 'Putar sekarang lagu nomor tertentu dari antrean')
      .addIntegerOption((option) => option
        .setName('nomor')
        .setDescription('Nomor lagu di antrean (lihat /queue)')
        .setRequired(true)
        .setMinValue(1)),
    simple('history', 'Lihat lagu yang sudah diputar, atau putar ulang salah satunya')
      .addIntegerOption((option) => option
        .setName('nomor')
        .setDescription('Nomor di daftar history untuk diputar ulang')
        .setMinValue(1)
        .setMaxValue(10)),
    simple('sleep', 'Timer berhenti dan keluar voice (maksimal 24 jam)')
      .addStringOption((option) => option
        .setName('durasi')
        .setDescription('Contoh: 30m, 2h, 90 (menit), atau off untuk batal')
        .setRequired(true)),
    simple('seek', 'Loncat ke posisi tertentu di lagu')
      .addStringOption((option) => option
        .setName('posisi')
        .setDescription('Contoh: 1:30 atau 90 (detik)')
        .setRequired(true)),
    simple('previous', 'Putar lagi lagu sebelumnya'),
    simple('nowplaying', 'Lihat lagu yang sedang diputar'),
    simple('volume', 'Atur volume 0-100')
      .addIntegerOption((option) => option
        .setName('level')
        .setDescription('Volume 0 sampai 100')
        .setRequired(true)
        .setMinValue(0)
        .setMaxValue(100)),
    simple('loop', 'Atur mode loop')
      .addStringOption((option) => option
        .setName('mode')
        .setDescription('Mode loop')
        .setRequired(true)
        .addChoices(
          { name: 'off', value: 'off' },
          { name: 'track', value: 'track' },
          { name: 'queue', value: 'queue' },
        )),
    simple('shuffle', 'Acak antrean lagu'),
    simple('lyrics', 'Lihat lirik lagu yang sedang diputar atau judul tertentu')
      .addStringOption((option) => option
        .setName('judul')
        .setDescription('Judul lagu (kosongkan untuk lagu yang sedang diputar)')),
    simple('remove', 'Buang lagu nomor tertentu dari antrean')
      .addIntegerOption((option) => option
        .setName('nomor')
        .setDescription('Nomor lagu di antrean (lihat /queue)')
        .setRequired(true)
        .setMinValue(1)),
    simple('clear', 'Kosongkan antrean (lagu saat ini tetap diputar)'),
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
    .filter((command) => !MUSIC_SLASH_COMMAND_NAMES.has(command.name))
    .map((command) => command.toJSON());
  await client.application.commands.set([...kept, ...definitions]);
  console.log(`Slash command musik terdaftar: ${definitions.length} command.`);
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
  queue: '🎼 Antrean ditampilkan.',
  nowplaying: '🎵 Lagu saat ini ditampilkan.',
  shuffle: '🔀 Antrean diacak.',
  pause: '⏸ Dijeda.',
  resume: '▶️ Dilanjutkan.',
  skip: '⏭ Dilewati.',
  previous: '⏮ Lagu sebelumnya diputar.',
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
    await interaction.reply({ content: '❌ Command musik hanya bisa di server.', ephemeral: true }).catch(() => null);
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
      playnext: () => String(options.getInteger('nomor', true)),
      history: () => String(options.getInteger('nomor') ?? ''),
      sleep: () => options.getString('durasi', true),
      seek: () => options.getString('posisi', true),
      volume: () => String(options.getInteger('level', true)),
      loop: () => options.getString('mode', true),
      lyrics: () => options.getString('judul') ?? '',
      remove: () => String(options.getInteger('nomor', true)),
    };
    const command = name === 'nowplaying' ? 'np' : name;
    await handleMusicCommand(message, command, (argsByCommand[name]?.() ?? '').trim());
  }

  if (!message.replied) {
    await interaction.editReply(SLASH_CONFIRMATIONS[name] ?? '✅ Selesai.').catch(() => null);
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
