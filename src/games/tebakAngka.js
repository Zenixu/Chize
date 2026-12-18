const { randomInt } = require('node:crypto');
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  MessageFlags,
  StringSelectMenuBuilder,
} = require('discord.js');
const { LOBBY_STALE_MS, PREFIX } = require('../config');
const { createSessionId, tebakAngkaRewards } = require('../leaderboard/rewards');
const { awardGameRewards, formatRewardAnnouncement } = require('../leaderboard');
const { rewardInfoText } = require('../leaderboard/rewards');

const games = new Map();
const MIN_ANGKA = 1;
const MODES = {
  normal: 100,
  hard: 200,
};
const DEFAULT_MODE = 'normal';
const MAX_PLAYERS = 2;
const VALIDATION_REPLY_DELETE_MS = 2500;

/**
 * Balas pesan lalu hapus supaya chat tidak penuh balasan validasi.
 * @param {import('discord.js').Message} message pesan yang dibalas
 * @param {string} content isi balasan
 * @returns {Promise<void>} selesai setelah balasan dikirim
 */
async function replyAndDelete(message, content) {
  const sent = await message.reply(content).catch(() => null);
  if (!sent?.delete) return;
  const timer = setTimeout(() => sent.delete().catch(() => null), VALIDATION_REPLY_DELETE_MS);
  timer.unref?.();
}

/**
 * Bangun pesan lobby dengan pilihan mode dan tombol kontrol.
 * @param {object} game state lobby
 * @returns {object} payload Discord
 */
function buildLobbyPayload(game) {
  const embed = new EmbedBuilder().setColor(0x00ff99)
    .setTitle('🎯 Tebak Angka — Lobby')
    .setDescription('Klik **Join** untuk ikut (maksimal 2 pemain). Host pilih mode lalu **Mulai**. Tebak angka di chat bergiliran.\n' + rewardInfoText('ta'))
    .addFields(
      { name: '👥 Pemain', value: `${game.players.map((id) => `<@${id}>`).join(', ')} (${game.players.length}/${MAX_PLAYERS})` },
      { name: '🎚️ Mode', value: `${game.mode} — ${MIN_ANGKA} sampai ${MODES[game.mode]}`, inline: true },
    );
  const mode = new StringSelectMenuBuilder().setCustomId('ta_mode')
    .setPlaceholder('Pilih mode')
    .addOptions(Object.keys(MODES).map((value) => ({
      label: `${value[0].toUpperCase()}${value.slice(1)} (1–${MODES[value]})`,
      value,
    })));
  const controls = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('ta_join').setLabel('Join').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId('ta_leave').setLabel('Leave').setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId('ta_start').setLabel('▶ Mulai').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('ta_cancel').setLabel('✖ Batal').setStyle(ButtonStyle.Secondary),
  );
  return {
    embeds: [embed],
    components: [new ActionRowBuilder().addComponents(mode), controls],
  };
}

/**
 * Bangun pesan status ronde tebak angka.
 * @param {object} game state game
 * @param {string} description teks status
 * @returns {object} payload Discord
 */
function buildGamePayload(game, description) {
  const fields = [
    { name: 'Rentang', value: `${game.min}–${game.max}`, inline: true },
  ];
  if (!game.ended) fields.push({ name: 'Giliran', value: `<@${game.players[game.turnIndex]}>`, inline: true });
  fields.push({ name: 'Tebakan', value: String(game.guesses), inline: true });
  const embed = new EmbedBuilder().setColor(0x00ff99)
    .setTitle(`🎯 Tebak Angka — ${game.mode}`)
    .setDescription(description)
    .addFields(fields)
    .setFooter({
      text: game.ended
        ? `Game selesai. Ketik ${PREFIX}ta untuk main lagi.`
        : 'Jawab pakai angka di chat ini. Tidak ada batas waktu.',
    });
  return { embeds: [embed], allowedMentions: { parse: [] } };
}

/**
 * Buat lobby baru. Satu guild hanya punya satu lobby atau game.
 * @param {import('discord.js').Message} message pesan pemicu
 * @returns {Promise<import('discord.js').Message>} pesan lobby
 */
async function createLobby(message) {
  const guildId = message.guild.id;
  if (games.has(guildId)) {
    return message.reply('❗ Sudah ada lobby atau game Tebak Angka di server ini.').catch(() => null);
  }
  const game = {
    guildId,
    hostId: message.author.id,
    channel: message.channel,
    channelId: message.channel.id,
    players: [message.author.id],
    mode: DEFAULT_MODE,
    started: false,
    min: MIN_ANGKA,
    max: MODES[DEFAULT_MODE],
    answer: null,
    guesses: 0,
    ended: false,
    turnIndex: 0,
    createdAt: Date.now(),
    sessionId: null,
    lobbyMessage: null,
    message: null,
  };
  games.set(guildId, game);
  game.lobbyMessage = await message.reply(buildLobbyPayload(game)).catch(() => null);
  return game.lobbyMessage;
}

/**
 * Balas interaksi secara singkat tanpa mengubah pesan lobby.
 * @param {import('discord.js').Interaction} interaction interaksi Discord
 * @param {string} content isi balasan
 * @returns {Promise<void>} selesai setelah balasan dikirim
 */
async function replyPrivate(interaction, content) {
  await interaction.reply({ content, flags: MessageFlags.Ephemeral }).catch(() => null);
}

/**
 * Proses pilihan mode, join, leave, mulai, dan batal dari lobby.
 * @param {import('discord.js').Interaction} interaction interaksi Discord
 * @param {Function} [randomIntFn] generator angka acak untuk test
 * @returns {Promise<void>} selesai setelah interaksi diproses
 */
async function handleInteraction(interaction, randomIntFn = randomInt) {
  const game = games.get(interaction.guildId);
  if (!game || game.started) {
    if (interaction.customId !== 'ta_cancel') {
      return replyPrivate(interaction, '❗ Tidak ada lobby Tebak Angka yang terbuka.');
    }
  }
  const customId = interaction.customId;
  const isHost = interaction.user.id === game?.hostId;

  if (customId === 'ta_mode') {
    if (!isHost) return replyPrivate(interaction, '❌ Hanya host yang bisa mengubah mode.');
    const mode = interaction.values?.[0];
    if (!Object.hasOwn(MODES, mode)) return replyPrivate(interaction, '❌ Mode tidak dikenal.');
    game.mode = mode;
    game.max = MODES[mode];
    await interaction.update(buildLobbyPayload(game)).catch(() => null);
    return;
  }

  if (customId === 'ta_join') {
    if (game.players.includes(interaction.user.id)) {
      return replyPrivate(interaction, '❗ Kamu sudah ikut lobby ini.');
    }
    if (game.players.length >= MAX_PLAYERS) {
      return replyPrivate(interaction, `❌ Lobby penuh, maksimal ${MAX_PLAYERS} pemain.`);
    }
    game.players.push(interaction.user.id);
    await game.lobbyMessage?.edit(buildLobbyPayload(game)).catch(() => null);
    await interaction.deferUpdate().catch(() => null);
    return;
  }

  if (customId === 'ta_leave') {
    if (!game.players.includes(interaction.user.id)) {
      return replyPrivate(interaction, '❗ Kamu belum ikut lobby ini.');
    }
    if (isHost) {
      games.delete(game.guildId);
      await game.lobbyMessage?.delete().catch(() => null);
      return replyPrivate(interaction, '❌ Host keluar, lobby dibatalkan.');
    }
    game.players = game.players.filter((id) => id !== interaction.user.id);
    await game.lobbyMessage?.edit(buildLobbyPayload(game)).catch(() => null);
    await interaction.deferUpdate().catch(() => null);
    return;
  }

  if (customId === 'ta_start') {
    if (!isHost) return replyPrivate(interaction, '❌ Hanya host yang bisa memulai.');
    game.started = true;
    game.sessionId = createSessionId(game.guildId, 'ta');
    game.min = MIN_ANGKA;
    game.max = MODES[game.mode];
    game.answer = randomIntFn(game.min, game.max + 1);
    game.guesses = 0;
    game.turnIndex = 0;
    await interaction.deferUpdate().catch(() => null);
    await game.lobbyMessage?.delete().catch(() => null);
    game.message = await game.channel.send(buildGamePayload(game, `🎯 Angka antara **${game.min}** dan **${game.max}** sudah dipilih. Tebak di chat, giliran <@${game.players[0]}>.`)).catch(() => null);
    return;
  }

  if (customId === 'ta_cancel') {
    if (!game) return replyPrivate(interaction, '❗ Tidak ada lobby yang bisa dibatalkan.');
    if (!isHost) return replyPrivate(interaction, '❌ Hanya host yang bisa membatalkan.');
    games.delete(game.guildId);
    await game.lobbyMessage?.delete().catch(() => null);
    return replyPrivate(interaction, '🛑 Lobby dibatalkan.');
  }

  return undefined;
}

/**
 * Ganti pesan embed game dengan pesan baru, lalu hapus yang lama.
 * @param {object} game state game
 * @param {string} description teks status berikutnya
 * @returns {Promise<void>} selesai setelah pesan diganti
 */
async function replaceGameMessage(game, description) {
  const next = await game.channel.send(buildGamePayload(game, description)).catch(() => null);
  if (!next) return;
  await game.message?.delete().catch(() => null);
  game.message = next;
}

/**
 * Proses tebakan angka dari chat. Hanya pemain yang sedang bergiliran yang dihitung.
 * @param {import('discord.js').Message} message pesan Discord
 * @returns {Promise<boolean>} true bila pesan diproses sebagai tebakan
 */
async function handleMessage(message) {
  const game = games.get(message.guild.id);
  if (!game?.started || message.author.bot || message.channel.id !== game.channelId) return false;
  if (!game.players.includes(message.author.id)) return false;
  const raw = String(message.content ?? '').trim();
  if (!/^\d+$/.test(raw)) return false;

  const guess = Number(raw);
  if (guess < game.min || guess > game.max) {
    await replyAndDelete(message, `❌ Tebakan harus antara ${game.min} dan ${game.max}.`);
    return true;
  }
  const current = game.players[game.turnIndex];
  if (message.author.id !== current) {
    await replyAndDelete(message, `⏳ Sekarang giliran <@${current}>.`);
    return true;
  }

  game.guesses += 1;
  if (guess === game.answer) {
    game.ended = true;
    games.delete(game.guildId);
    const winner = message.author.id;
    // Hadiah ditulis dulu, baru diumumkan di pesan pemenang dengan angka
    // yang benar-benar tertulis. Stop paksa dan batal lobby tidak sampai
    // ke sini, jadi tidak berhadiah dan tidak ada pengumuman.
    let rewardText = '';
    if (game.sessionId) {
      const result = await awardGameRewards({
        guildId: game.guildId,
        sessionId: game.sessionId,
        game: 'ta',
        entries: tebakAngkaRewards({
          playerIds: game.players,
          winnerId: winner,
          guesses: game.guesses,
          completed: true,
        }),
      });
      rewardText = formatRewardAnnouncement(result?.awarded);
    }
    await replaceGameMessage(game,
      `🎉 <@${winner}> menebak **${guess}** dengan benar dalam ${game.guesses} tebakan.`
      + (rewardText ? `\n\n${rewardText}` : ''));
    return true;
  }

  const tooLow = guess < game.answer;
  if (tooLow) game.min = guess + 1;
  else game.max = guess - 1;
  game.turnIndex = (game.turnIndex + 1) % game.players.length;
  const next = game.players[game.turnIndex];
  const description = `${guess} terlalu ${tooLow ? 'kecil' : 'besar'}. Rentang sekarang **${game.min}–${game.max}**. Giliran <@${next}>.`;
  await replaceGameMessage(game, description);
  return true;
}

/**
 * Hentikan game atau lobby. Host kapan saja; orang lain hanya boleh menghentikan lobby basi.
 * @param {import('discord.js').Message} message pesan pemicu
 * @returns {Promise<void>} selesai setelah game dihentikan
 */
async function stopGame(message) {
  const game = games.get(message.guild.id);
  if (!game) {
    await message.reply('❌ Tidak ada game Tebak Angka berjalan.').catch(() => null);
    return;
  }
  const isHost = message.author.id === game.hostId;
  const isStaleLobby = !game.started && Date.now() - game.createdAt >= LOBBY_STALE_MS;
  if (!isHost && !isStaleLobby) {
    await message.reply('❌ Hanya host yang bisa menghentikan game ini.').catch(() => null);
    return;
  }
  games.delete(game.guildId);
  await game.lobbyMessage?.delete().catch(() => null);
  await message.reply('🛑 Tebak Angka dihentikan.').catch(() => null);
}

/**
 * Cek apakah guild sedang punya lobby atau game Tebak Angka.
 * @param {string} guildId ID guild
 * @returns {boolean} true bila ada game aktif
 */
function hasActiveGame(guildId) {
  return games.has(guildId);
}

module.exports = {
  createLobby,
  handleInteraction,
  handleMessage,
  stopGame,
  hasActiveGame,
  buildLobbyPayload,
  buildGamePayload,
};
