const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  MessageFlags,
} = require('discord.js');
const { PREFIX } = require('../config');

const sessions = new Map();
const TYPES = {
  truth: 'Truth',
  dare: 'Dare',
};

let catalog = null;
try {
  catalog = require('../../data/truth-or-dare/questions.json');
} catch {
  catalog = null;
}

/**
 * Cek apakah katalog ToD layak dipakai.
 * @param {object} source katalog
 * @returns {boolean} true bila ada pertanyaan truth dan dare
 */
function isValidCatalog(source) {
  return Array.isArray(source?.truth) && source.truth.length > 0
    && Array.isArray(source?.dare) && source.dare.length > 0;
}

/**
 * Pilih satu pertanyaan acak, tanpa pengulangan berturut-turut.
 * @param {object} session state sesi
 * @param {string} type jenis pertanyaan
 * @param {object} source katalog
 * @returns {?object} pertanyaan terpilih
 */
function pickQuestion(session, type, source) {
  const pool = source[type].filter((entry) => session.adult || !entry.adult);
  if (!pool.length) return null;
  let index = Math.floor(Math.random() * pool.length);
  if (pool.length > 1 && session.last[type] === index) index = (index + 1) % pool.length;
  session.last[type] = index;
  return pool[index];
}

/**
 * Bangun payload embed dan tombol sesi ToD.
 * @param {object} session state sesi
 * @param {?string} question teks pertanyaan, null saat sesi baru
 * @param {?string} type jenis pertanyaan
 * @returns {object} payload Discord
 */
function buildPayload(session, question = null, type = null) {
  const description = question
    ? `**${TYPES[type] ?? type}**\n${question}`
    : 'Pilih **Truth** atau **Dare**. Pertanyaan keluar acak dari katalog lokal.';
  const embed = new EmbedBuilder().setColor(0x9b59b6)
    .setTitle('🎭 Truth or Dare')
    .setDescription(description)
    .addFields({ name: 'Mode 18+', value: session.adult ? 'on' : 'off', inline: true })
    .setFooter({ text: 'Sumber: party-game-sentences, MIT — terjemahan Indonesia.' });
  const buttons = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('tod_truth').setLabel('Truth').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('tod_dare').setLabel('Dare').setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId('tod_adult').setLabel(`18+: ${session.adult ? 'on' : 'off'}`).setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('tod_stop').setLabel('Stop').setStyle(ButtonStyle.Secondary),
  );
  return { embeds: [embed], components: [buttons], allowedMentions: { parse: [] } };
}

/**
 * Kirim embed baru lalu hapus embed lama.
 * @param {object} session state sesi
 * @param {object} payload payload Discord
 * @returns {Promise<void>} selesai setelah pesan diganti
 */
async function replaceMessage(session, payload) {
  const next = await session.channel.send(payload).catch(() => null);
  if (!next) return;
  await session.message?.delete().catch(() => null);
  session.message = next;
}

/**
 * Balas interaksi secara pribadi.
 * @param {import('discord.js').Interaction} interaction interaksi Discord
 * @param {string} content isi balasan
 * @returns {Promise<void>} selesai setelah balasan dikirim
 */
async function replyPrivate(interaction, content) {
  await interaction.reply({ content, flags: MessageFlags.Ephemeral }).catch(() => null);
}

/**
 * Buat sesi ToD baru di guild.
 * @param {import('discord.js').Message} message pesan pemicu
 * @returns {Promise<void>} selesai setelah sesi dibuat
 */
async function createSession(message) {
  if (!isValidCatalog(catalog)) {
    await message.reply('❌ Katalog truth or dare tidak tersedia.').catch(() => null);
    return;
  }
  if (sessions.has(message.guild.id)) {
    await message.reply('❌ Truth or Dare sudah berjalan di server ini.').catch(() => null);
    return;
  }
  const session = {
    guildId: message.guild.id,
    hostId: message.author.id,
    channel: message.channel,
    channelId: message.channel.id,
    adult: false,
    last: { truth: null, dare: null },
    message: null,
  };
  sessions.set(session.guildId, session);
  session.message = await message.channel.send(buildPayload(session)).catch(() => null);
}

/**
 * Hentikan sesi ToD.
 * @param {import('discord.js').Message} message pesan pemicu
 * @returns {Promise<void>} selesai setelah sesi dihentikan
 */
async function stopSession(message) {
  const session = sessions.get(message.guild.id);
  if (!session) {
    await message.reply('❌ Tidak ada sesi Truth or Dare berjalan.').catch(() => null);
    return;
  }
  if (message.author.id !== session.hostId) {
    await message.reply('❌ Hanya host yang bisa menghentikan sesi.').catch(() => null);
    return;
  }
  sessions.delete(session.guildId);
  await session.message?.delete().catch(() => null);
  await message.reply('🛑 Truth or Dare dihentikan.').catch(() => null);
}

/**
 * Proses tombol Truth, Dare, 18+, dan Stop.
 * @param {import('discord.js').Interaction} interaction interaksi Discord
 * @param {object} source katalog yang bisa diganti saat test
 * @returns {Promise<void>} selesai setelah interaksi diproses
 */
async function handleInteraction(interaction, source = catalog) {
  const session = sessions.get(interaction.guildId);
  if (!session) return replyPrivate(interaction, '❌ Tidak ada sesi Truth or Dare.');
  if (interaction.channelId && interaction.channelId !== session.channelId) {
    return replyPrivate(interaction, '❌ Tombol ini hanya dipakai di channel sesi.');
  }
  const customId = interaction.customId;
  const isHost = interaction.user.id === session.hostId;

  if (customId === 'tod_truth' || customId === 'tod_dare') {
    const type = customId === 'tod_truth' ? 'truth' : 'dare';
    const picked = pickQuestion(session, type, source);
    if (!picked) return replyPrivate(interaction, '❌ Tidak ada pertanyaan untuk mode ini.');
    await interaction.deferUpdate().catch(() => null);
    await replaceMessage(session, buildPayload(session, picked.text, type));
    return;
  }

  if (customId === 'tod_adult') {
    if (!isHost) return replyPrivate(interaction, '❌ Hanya host yang bisa mengubah mode 18+.');
    session.adult = !session.adult;
    await interaction.deferUpdate().catch(() => null);
    await replaceMessage(session, buildPayload(session));
    return;
  }

  if (customId === 'tod_stop') {
    if (!isHost) return replyPrivate(interaction, '❌ Hanya host yang bisa menghentikan sesi.');
    sessions.delete(session.guildId);
    await session.message?.delete().catch(() => null);
    await interaction.deferUpdate().catch(() => null);
  }
}

/**
 * Routing command c!tod dan c!tod stop.
 * @param {import('discord.js').Message} message pesan pemicu
 * @returns {Promise<boolean>} true bila pesan diproses sebagai command ToD
 */
async function handleCommand(message) {
  const content = String(message.content ?? '').trim();
  if (content === `${PREFIX}tod stop`) {
    await stopSession(message);
    return true;
  }
  if (content === `${PREFIX}tod`) {
    await createSession(message);
    return true;
  }
  return false;
}

/**
 * Cek apakah guild punya sesi aktif.
 * @param {string} guildId ID guild
 * @returns {boolean} true bila ada sesi
 */
function hasActiveSession(guildId) {
  return sessions.has(guildId);
}

module.exports = {
  isValidCatalog,
  pickQuestion,
  buildPayload,
  handleInteraction,
  handleCommand,
  hasActiveSession,
};
