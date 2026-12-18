const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  MessageFlags,
  StringSelectMenuBuilder,
} = require('discord.js');
const { createSessionId, tebakKarakterRewards } = require('../leaderboard/rewards');
const { awardGameRewards, formatRewardAnnouncement } = require('../leaderboard');
const { rewardInfoText } = require('../leaderboard/rewards');
const catalog = require('../../data/tebak-karakter/characters.json');

const DIFFICULTIES = ['easy', 'normal', 'hard'];
const ROUND_OPTIONS = [5, 7, 9];
const CLUE_DELAY_MS = 10000;
const PATTERN_DELAY_MS = 20000;
const ROUND_TIMEOUT_MS = 30000;
const NEXT_ROUND_DELAY_MS = 1500;
const SETUP_TIMEOUT_MS = 120000;
const IMAGE_HOSTS = new Set(['s4.anilist.co']);
const setups = new Map();
const games = new Map();

/**
 * Normalisasi nama karakter dan jawaban chat.
 * @param {string} value teks mentah
 * @returns {string} teks lowercase tanpa aksen/tanda baca berlebih
 */
function normalize(value) {
  return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * Pastikan entri katalog memiliki metadata dan gambar dari host tepercaya.
 * @param {object} entry entri katalog
 * @returns {boolean} true bila entri layak dipakai
 */
function isValidCharacter(entry) {
  if (!entry?.malCharacterId || !entry.name || !entry.animeTitle) return false;
  if (!DIFFICULTIES.includes(entry.difficulty)) return false;
  try {
    const image = new URL(entry.imageUrl);
    return image.protocol === 'https:' && IMAGE_HOSTS.has(image.hostname);
  } catch {
    return false;
  }
}

/**
 * Pilih karakter yang belum digunakan dari mode yang dipilih.
 * @param {string} difficulty tingkat kesulitan
 * @param {Set<number>} used ID karakter yang sudah keluar
 * @param {Array<object>} source katalog karakter
 * @returns {?object} karakter atau null bila katalog habis
 */
function pickCharacter(difficulty, used, source = catalog) {
  const pool = source.filter((entry) => isValidCharacter(entry)
    && entry.difficulty === difficulty && !used.has(entry.malCharacterId));
  if (!pool.length) return null;
  return pool[Math.floor(Math.random() * pool.length)];
}

/**
 * Cek jawaban penuh atau alias resmi karakter.
 * @param {object} character data karakter
 * @param {string} answer jawaban user
 * @returns {boolean} true bila nama atau alias cocok
 */
function matchesAnswer(character, answer) {
  const normalized = normalize(answer);
  if (!normalized) return false;
  const accepted = [character.name, ...(character.aliases ?? [])].map(normalize).filter(Boolean);
  const nameParts = normalize(character.name).split(' ').filter((part) => part.length >= 2);
  const acceptedTokens = [...new Set([...accepted.filter((name) => !name.includes(' ')), ...nameParts])];
  return accepted.includes(normalized)
    || nameParts.includes(normalized)
    || acceptedTokens.some((candidate) => isSingleTokenTypo(candidate, normalized));
}

/**
 * Terima hingga dua edit typo pada satu token nama, tanpa membandingkan nama multi-kata.
 * @param {string} expected nama atau alias ternormalisasi
 * @param {string} answer jawaban ternormalisasi
 * @returns {boolean} true bila beda maksimal dua edit pada satu token
 */
function isSingleTokenTypo(expected, answer) {
  if (expected.includes(' ') || answer.includes(' ') || expected.length < 4 || answer.length < 4) return false;
  if (Math.abs(expected.length - answer.length) > 2) return false;
  let previous = Array.from({ length: answer.length + 1 }, (_, index) => index);
  for (let row = 1; row <= expected.length; row += 1) {
    const current = [row];
    for (let column = 1; column <= answer.length; column += 1) {
      current[column] = Math.min(
        current[column - 1] + 1,
        previous[column] + 1,
        previous[column - 1] + (expected[row - 1] === answer[column - 1] ? 0 : 1),
      );
    }
    previous = current;
  }
  return previous[answer.length] <= 2;
}

/**
 * Buat pola nama: underscore untuk huruf, strip untuk spasi.
 * @param {string} name nama karakter
 * @returns {string} pola nama
 */
function maskName(name) {
  return String(name ?? '').replace(/[^\s]/gu, '_').replace(/\s+/g, ' ').trim();
}

/**
 * Bangun lobby dan controls untuk host.
 * @param {object} setup state lobby
 * @returns {object} payload Discord
 */
function buildSetupPayload(setup) {
  const embed = new EmbedBuilder().setColor(0x5865f2)
    .setTitle('🖼️ Tebak Karakter Anime')
    .setDescription('Pilih kesulitan dan jumlah ronde. Gambar karakter akan ditampilkan; jawaban diketik di chat.\n' + rewardInfoText('tk'))
    .addFields(
      { name: 'Kesulitan', value: setup.difficulty, inline: true },
      { name: 'Ronde', value: String(setup.rounds), inline: true },
    );
  const difficulty = new StringSelectMenuBuilder().setCustomId('tk_difficulty')
    .setPlaceholder('Pilih kesulitan')
    .addOptions(DIFFICULTIES.map((value) => ({ label: value[0].toUpperCase() + value.slice(1), value })));
  const rounds = new StringSelectMenuBuilder().setCustomId('tk_rounds')
    .setPlaceholder('Pilih jumlah ronde')
    .addOptions(ROUND_OPTIONS.map((value) => ({ label: `${value} ronde`, value: String(value) })));
  const controls = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('tk_start').setLabel('▶ Mulai').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId('tk_cancel').setLabel('✖ Batal').setStyle(ButtonStyle.Danger),
  );
  return { embeds: [embed], components: [new ActionRowBuilder().addComponents(difficulty), new ActionRowBuilder().addComponents(rounds), controls] };
}

/**
 * Bangun pesan ronde tanpa membocorkan jawaban lewat URL atau metadata embed.
 * @param {object} game state game
 * @param {string} clue teks petunjuk/timer
 * @returns {object} payload Discord
 */
function buildRoundPayload(game, clue = 'Tebak nama karakter! Gambar akan tampil di bawah.') {
  const skip = new ButtonBuilder().setCustomId('tk_skip')
    .setLabel('⏭️ Skip ronde').setStyle(ButtonStyle.Secondary);
  const controls = new ActionRowBuilder().addComponents(skip);
  const deadline = game.startedAt
    ? Math.floor((game.startedAt + ROUND_TIMEOUT_MS) / 1000)
    : null;
  const footerParts = [];
  if (deadline) footerParts.push(`Sisa waktu: <t:${deadline}:R>`);
  if (game.skipVotes?.size) footerParts.push(`Skip vote: ${game.skipVotes.size}/${game.players.size}`);
  if (!footerParts.length) footerParts.push('Jawab dengan nama karakter.');
  const embed = new EmbedBuilder().setColor(0x5865f2)
    .setTitle(`🖼️ Ronde ${game.roundIndex}/${game.rounds} — Siapa karakter ini?`)
    .setDescription(clue)
    .setImage(game.character.imageUrl)
    .setFooter({ text: footerParts.join(' · ') });
  return { embeds: [embed], components: game.answered ? [] : [controls], allowedMentions: { parse: [] } };
}

/**
 * Hapus timer game agar tidak ada ronde tertunda setelah sesi selesai.
 * @param {object} game state game
 * @returns {void} tidak mengembalikan nilai
 */
function clearTimers(game) {
  for (const timer of game.timers) clearTimeout(timer);
  game.timers = [];
}

/**
 * Kirim hasil akhir dan lepaskan state guild.
 * @param {object} game state game
 * @returns {Promise<void>} selesai setelah ranking dikirim
 */
async function finishGame(game, completed = true) {
  clearTimers(game);
  games.delete(game.guildId);
  // Hadiah hanya bila semua ronde selesai normal. Katalog habis di tengah
  // sesi (completed=false) dan stop paksa tidak memberi hadiah.
  let rewardText = '';
  if (completed && game.sessionId) {
    const result = await awardGameRewards({
      guildId: game.guildId,
      sessionId: game.sessionId,
      game: 'tk',
      entries: tebakKarakterRewards({
        playerIds: [...game.players],
        scores: game.scores,
        completed: true,
      }),
    });
    rewardText = formatRewardAnnouncement(result?.awarded);
  }
  const ranking = [...game.scores.entries()].sort((a, b) => b[1] - a[1])
    .map(([id, score], index) => `${index + 1}. <@${id}> — ${score} poin`).join('\n');
  const embed = new EmbedBuilder().setColor(0x5865f2).setTitle('🏁 Tebak Karakter Selesai')
    .setDescription((ranking || 'Tidak ada poin yang terkumpul.')
      + (rewardText ? `\n\n${rewardText}` : ''))
    .setFooter({ text: 'Data karakter: AniList.' });
  await game.channel.send({ embeds: [embed], allowedMentions: { parse: [] } }).catch(() => null);
}

/**
 * Kirim ronde berikutnya atau akhiri game.
 * @param {string} guildId ID server
 * @returns {Promise<void>} selesai setelah ronde dikirim
 */
async function nextRound(guildId) {
  const game = games.get(guildId);
  if (!game) return;
  clearTimers(game);
  game.roundIndex += 1;
  if (game.roundIndex > game.rounds) return finishGame(game);
  game.character = pickCharacter(game.difficulty, game.used);
  if (!game.character) {
    await game.channel.send(`❌ Katalog ${game.difficulty} habis. Sesi dihentikan tanpa mengurangi skor.`).catch(() => null);
    return finishGame(game, false);
  }
  game.used.add(game.character.malCharacterId);
  game.answered = false;
  game.skipVotes.clear();
  game.startedAt = Date.now();
  game.roundMessage = await game.channel.send(buildRoundPayload(game)).catch(() => null);
  if (!game.roundMessage) return nextRound(guildId);

  const animeClue = setTimeout(async () => {
    if (game.answered || games.get(guildId) !== game) return;
    await game.roundMessage.edit(buildRoundPayload(game, `Karakter dari anime: **${game.character.animeTitle}**`)).catch(() => null);
  }, CLUE_DELAY_MS);
  const nameClue = setTimeout(async () => {
    if (game.answered || games.get(guildId) !== game) return;
    await game.roundMessage.edit(buildRoundPayload(game, `Karakter dari anime: **${game.character.animeTitle}**\nPola nama: \`${maskName(game.character.name)}\``)).catch(() => null);
  }, PATTERN_DELAY_MS);
  const timeout = setTimeout(async () => {
    if (game.answered || games.get(guildId) !== game) return;
    game.answered = true;
    await game.roundMessage.edit(buildRoundPayload(game, `Waktu habis. Jawaban: **${game.character.name}** — ${game.character.animeTitle}`)).catch(() => null);
    scheduleNext(game);
  }, ROUND_TIMEOUT_MS);
  game.timers.push(animeClue, nameClue, timeout);
  for (const timer of game.timers) timer.unref?.();
}

/**
 * Jadwalkan ronde berikutnya setelah hasil terlihat.
 * @param {object} game state game
 * @returns {void} tidak mengembalikan nilai
 */
function scheduleNext(game) {
  clearTimers(game);
  const timer = setTimeout(() => nextRound(game.guildId), NEXT_ROUND_DELAY_MS);
  timer.unref?.();
  game.timers.push(timer);
}

/**
 * Mulai game dengan pilihan host yang valid.
 * @param {object} setup state lobby
 * @returns {Promise<void>} selesai setelah ronde pertama dimulai
 */
async function startGame(setup) {
  const available = catalog.filter((entry) => isValidCharacter(entry) && entry.difficulty === setup.difficulty);
  if (available.length < setup.rounds) {
    await setup.channel.send(`❌ Katalog ${setup.difficulty} belum siap: perlu ${setup.rounds} karakter unik, tersedia ${available.length}. Jalankan refresh katalog terlebih dahulu.`).catch(() => null);
    return;
  }
  if (games.has(setup.guildId)) return;
  const game = {
    guildId: setup.guildId,
    hostId: setup.hostId,
    channel: setup.channel,
    difficulty: setup.difficulty,
    rounds: setup.rounds,
    roundIndex: 0,
    used: new Set(),
    scores: new Map(),
    sessionId: createSessionId(setup.guildId, 'tk'),
    timers: [],
    players: new Set(),
    skipVotes: new Set(),
    answered: false,
    startedAt: 0,
    character: null,
    roundMessage: null,
  };
  games.set(game.guildId, game);
  await nextRound(game.guildId);
}

/**
 * Buat lobby game dan timer kedaluwarsa.
 * @param {import('discord.js').Message} message command user
 * @returns {Promise<void>} selesai setelah lobby dikirim
 */
async function createLobby(message) {
  const guildId = message.guild.id;
  if (games.has(guildId) || setups.has(guildId)) {
    await message.reply('❌ Tebak Karakter sudah ada di server ini.').catch(() => null);
    return;
  }
  const setup = { guildId, hostId: message.author.id, channel: message.channel, difficulty: 'normal', rounds: 5, timer: null, message: null };
  setup.message = await message.reply(buildSetupPayload(setup));
  setup.timer = setTimeout(() => {
    if (setups.get(guildId) !== setup) return;
    setups.delete(guildId);
    setup.message.edit({ components: [] }).catch(() => null);
  }, SETUP_TIMEOUT_MS);
  setup.timer.unref?.();
  setups.set(guildId, setup);
}

/**
 * Hentikan sesi oleh host.
 * @param {import('discord.js').Message} message command stop
 * @returns {Promise<void>} selesai setelah sesi dibatalkan
 */
async function stopGame(message) {
  const game = games.get(message.guild.id);
  if (!game) return message.reply('❌ Tidak ada game Tebak Karakter berjalan.');
  if (game.hostId !== message.author.id) return message.reply('❌ Hanya host yang bisa menghentikan game.');
  clearTimers(game);
  games.delete(game.guildId);
  await message.reply('🛑 Tebak Karakter dihentikan.').catch(() => null);
}

/**
 * Lewati ronde aktif atas permintaan host.
 * @param {import('discord.js').Message} message command skip
 * @returns {Promise<void>} selesai setelah ronde dilewati
 */
async function skipRound(message) {
  const game = games.get(message.guild.id);
  if (!game) return message.reply('❌ Tidak ada game Tebak Karakter berjalan.');
  return voteSkip(game, message.author.id, message.author.username, message);
}

/**
 * Catat vote skip dari pemain aktif dan lanjut jika seluruh peserta setuju.
 * @param {object} game state game
 * @param {string} userId ID pemain
 * @param {string} username nama pemain untuk pesan hasil
 * @param {?object} message pesan asal untuk memberi konfirmasi opsional
 * @returns {Promise<void>} selesai setelah vote ditampilkan
 */
async function voteSkip(game, userId, username, message = null) {
  if (game.answered) return message?.reply('⏳ Ronde ini sudah selesai.');
  if (game.players.size < 2) return message.reply('❌ Vote skip perlu minimal dua pemain aktif.');
  if (!game.players.has(userId)) return message?.reply('❌ Jawab minimal sekali dulu sebelum vote skip.');
  if (game.skipVotes.has(userId)) return message?.reply('🗳️ Vote skip kamu sudah tercatat.');
  game.skipVotes.add(userId);
  const requiredVotes = Math.max(2, game.players.size);
  if (game.skipVotes.size >= requiredVotes) {
    game.answered = true;
    clearTimers(game);
    const voterMentions = [...game.skipVotes].map((id) => `<@${id}>`).join(', ');
    await game.roundMessage?.edit(buildRoundPayload(game, `⏭️ Skip disetujui: ${voterMentions}. Ronde dilewati; jawaban: **${game.character.name}** — ${game.character.animeTitle}`)).catch(() => null);
    scheduleNext(game);
    return;
  }
  const voterMentions = [...game.skipVotes].map((id) => `<@${id}>`).join(', ');
  await game.roundMessage?.edit(buildRoundPayload(game, `🗳️ Skip vote: ${voterMentions} (${game.skipVotes.size}/${requiredVotes}).`)).catch(() => null);
}

/**
 * Proses kontrol lobby dari select menu dan tombol.
 * @param {import('discord.js').Interaction} interaction interaksi Discord
 * @returns {Promise<void>} selesai setelah kontrol dijalankan
 */
async function handleInteraction(interaction) {
  const guildId = interaction.guildId;
  const setup = setups.get(guildId);
  if (interaction.customId === 'tk_difficulty' || interaction.customId === 'tk_rounds') {
    if (!setup || setup.hostId !== interaction.user.id) {
      return interaction.reply({ content: '❌ Menu ini hanya untuk host.', flags: MessageFlags.Ephemeral });
    }
    const value = interaction.values?.[0];
    if (interaction.customId === 'tk_difficulty' && DIFFICULTIES.includes(value)) setup.difficulty = value;
    if (interaction.customId === 'tk_rounds' && ROUND_OPTIONS.includes(Number(value))) setup.rounds = Number(value);
    return interaction.update(buildSetupPayload(setup));
  }
  if (interaction.customId === 'tk_skip') {
    const game = games.get(guildId);
    if (!game || interaction.channelId !== game.channel.id) {
      return interaction.reply({ content: '❌ Tidak ada ronde aktif di channel ini.', flags: MessageFlags.Ephemeral });
    }
    await interaction.deferUpdate().catch(() => null);
    return voteSkip(game, interaction.user.id, interaction.user.username);
  }
  if (interaction.customId === 'tk_start') {
    if (!setup || setup.hostId !== interaction.user.id) return interaction.reply({ content: '❌ Hanya host yang bisa memulai.', flags: MessageFlags.Ephemeral });
    clearTimeout(setup.timer);
    setups.delete(guildId);
    await interaction.deferUpdate();
    await setup.message.edit({ components: [] }).catch(() => null);
    return startGame(setup);
  }
  if (interaction.customId === 'tk_cancel') {
    if (!setup || setup.hostId !== interaction.user.id) return interaction.reply({ content: '❌ Hanya host yang bisa membatalkan.', flags: MessageFlags.Ephemeral });
    clearTimeout(setup.timer);
    setups.delete(guildId);
    return interaction.message.delete().catch(() => null);
  }
}

/**
 * Tangani jawaban dan command skip/stop.
 * @param {import('discord.js').Message} message pesan guild
 * @returns {Promise<boolean>} true bila pesan dipakai game
 */
async function handleMessage(message) {
  if (!message.guild || message.author.bot) return false;
  const content = message.content.trim();
  if (content === 'c!tk stop') {
    await stopGame(message);
    return true;
  }
  if (content === 'c!tk skip') {
    await skipRound(message);
    return true;
  }
  const game = games.get(message.guild.id);
  if (!game || message.channel.id !== game.channel.id || game.answered) return false;
  game.players.add(message.author.id);
  if (matchesAnswer(game.character, content)) {
    game.answered = true;
    clearTimers(game);
    game.scores.set(message.author.id, (game.scores.get(message.author.id) ?? 0) + 1);
    await game.roundMessage?.edit(buildRoundPayload(game, `✅ <@${message.author.id}> benar! **${game.character.name}** dari *${game.character.animeTitle}*. +1 poin.`)).catch(() => null);
    scheduleNext(game);
    return true;
  }
  return false;
}

module.exports = {
  createLobby,
  handleInteraction,
  handleMessage,
  normalize,
  isValidCharacter,
  pickCharacter,
  matchesAnswer,
  maskName,
  buildSetupPayload,
  buildRoundPayload,
};
