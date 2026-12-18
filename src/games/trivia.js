const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  MessageFlags,
  StringSelectMenuBuilder,
} = require('discord.js');

const { createSessionId, triviaRewards } = require('../leaderboard/rewards');
const { awardGameRewards, formatRewardAnnouncement } = require('../leaderboard');
const { rewardInfoText } = require('../leaderboard/rewards');
const cities = require('../../data/trivia/cities.json');
const fruits = require('../../data/trivia/fruits.json');
const objects = require('../../data/trivia/objects.json');
const animals = require('../../data/trivia/animals.json');

const CATEGORIES = {
  kota: { label: 'Kota', words: cities },
  buah: { label: 'Buah', words: fruits },
  benda: { label: 'Benda', words: objects },
  hewan: { label: 'Hewan', words: animals },
};
const CATEGORY_KEYS = [...Object.keys(CATEGORIES), 'random'];
const ROUND_OPTIONS = [3, 5, 7];
const REVEAL_INTERVAL_MS = 15000;
const ROUND_TIMEOUT_MS = 45000;
const NEXT_ROUND_DELAY_MS = 1200;
const SETUP_TIMEOUT_MS = 120000;

const setups = new Map();
const games = new Map();

/**
 * Normalisasi jawaban agar perbedaan aksen, kapital, dan spasi tidak menggagalkan.
 * @param {string} input jawaban mentah dari chat
 * @returns {string} jawaban ternormalisasi
 */
function normalizeAnswer(input) {
  return String(input ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Tentukan jumlah huruf awal yang dibuka berdasarkan panjang kata.
 * @param {string} word kata yang ditebak
 * @returns {number} jumlah huruf awal
 */
function initialRevealCount(word) {
  const length = String(word ?? '').replace(/\s/g, '').length;
  if (length <= 5) return 1;
  if (length <= 7) return 2;
  return 3;
}

/**
 * Ambil posisi huruf acak untuk dibuka.
 * @param {string} word kata yang ditebak
 * @param {number} count jumlah posisi
 * @param {Set<number>} excluded posisi yang tidak boleh dipilih
 * @returns {Array<number>} posisi terpilih
 */
function pickLetterPositions(word, count, excluded = new Set()) {
  const available = [];
  for (let index = 0; index < word.length; index += 1) {
    if (/\p{L}/u.test(word[index]) && !excluded.has(index)) available.push(index);
  }
  for (let i = available.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [available[i], available[j]] = [available[j], available[i]];
  }
  return available.slice(0, count);
}

/**
 * Tampilkan kata dengan huruf tersembunyi, dikelompokkan per kata.
 * @param {string} word kata asli
 * @param {Set<number>} revealed posisi huruf yang terbuka
 * @returns {string} pola kata untuk ditampilkan
 */
function maskWord(word, revealed) {
  let offset = 0;
  return String(word ?? '').split(/(\s+)/).map((part) => {
    if (/^\s+$/.test(part)) {
      offset += part.length;
      return part;
    }
    const masked = [...part].map((char, index) => {
      const position = offset + index;
      if (!/\p{L}/u.test(char)) return char;
      return revealed.has(position) ? char.toUpperCase() : '-';
    }).join('');
    offset += part.length;
    return masked;
  }).join('');
}

/**
 * Cek jawaban user terhadap kata soal.
 * @param {string} word kata asli
 * @param {string} answer jawaban ternormalisasi
 * @returns {boolean} true bila jawaban penuh atau salah satu bagian nama cocok
 */
function answerMatches(word, answer) {
  const normalized = normalizeAnswer(answer);
  if (!normalized) return false;
  const parts = String(word ?? '')
    .split(/\s+/)
    .map((part) => normalizeAnswer(part))
    .filter(Boolean);
  return normalized === normalizeAnswer(word) || parts.includes(normalized);
}

/**
 * Hitung poin berdasarkan waktu menjawab.
 * @param {number} elapsedMs waktu sejak soal mulai
 * @returns {number} poin yang diperoleh
 */
function scoreForElapsed(elapsedMs) {
  if (elapsedMs < 15000) return 15;
  if (elapsedMs < 30000) return 10;
  if (elapsedMs < 45000) return 5;
  return 0;
}

/**
 * Pilih kata dari kategori tertentu tanpa mengulang.
 * @param {string} category kategori soal
 * @param {Set<string>} used kata yang sudah dipakai
 * @returns {{word: string, category: string}|null} soal baru atau null
 */
function pickQuestion(category, used) {
  const keys = category === 'random'
    ? Object.keys(CATEGORIES).sort(() => Math.random() - 0.5)
    : [category];
  for (const key of keys) {
    const pool = (CATEGORIES[key]?.words ?? []).filter((word) => !used.has(normalizeAnswer(word)));
    if (!pool.length) continue;
    const word = pool[Math.floor(Math.random() * pool.length)];
    used.add(normalizeAnswer(word));
    return { word, category: key };
  }
  return null;
}

/**
 * Susun embed dan komponen menu awal trivia.
 * @param {object} setup state setup trivia
 * @returns {object} payload balasan Discord
 */
function buildSetupPayload(setup) {
  const embed = new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle('🧠 Trivia — Tebak Kata')
    .setDescription('Pilih kategori dan jumlah ronde, lalu klik **Mulai**.\nJawab dengan mengetik kata di chat.\n' + rewardInfoText('trivia'))
    .addFields(
      { name: 'Kategori', value: CATEGORIES[setup.category]?.label ?? 'Random', inline: true },
      { name: 'Ronde', value: String(setup.rounds), inline: true },
    );
  const category = new StringSelectMenuBuilder()
    .setCustomId('trivia_category')
    .setPlaceholder('Pilih kategori')
    .addOptions(CATEGORY_KEYS.map((key) => ({
      label: key === 'random' ? 'Random' : CATEGORIES[key].label,
      value: key,
    })));
  const rounds = new StringSelectMenuBuilder()
    .setCustomId('trivia_rounds')
    .setPlaceholder('Pilih jumlah ronde')
    .addOptions(ROUND_OPTIONS.map((value) => ({
      label: `${value} ronde`,
      value: String(value),
    })));
  const start = new ButtonBuilder()
    .setCustomId('trivia_start')
    .setLabel('▶ Mulai')
    .setStyle(ButtonStyle.Success);
  const cancel = new ButtonBuilder()
    .setCustomId('trivia_cancel')
    .setLabel('✖ Batal')
    .setStyle(ButtonStyle.Danger);
  return {
    embeds: [embed],
    components: [
      new ActionRowBuilder().addComponents(category),
      new ActionRowBuilder().addComponents(rounds),
      new ActionRowBuilder().addComponents(start, cancel),
    ],
  };
}

/**
 * Susun embed soal trivia.
 * @param {object} game state game trivia
 * @param {string} footerText teks footer
 * @returns {object} payload embed dan tombol
 */
function buildQuestionPayload(game, footerText = '') {
  const question = game.question;
  const embed = new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle(`🧠 Trivia — Ronde ${game.roundIndex}/${game.rounds}`)
    .setDescription(`## **${maskWord(question.word, game.revealed)}**\nKategori: ${CATEGORIES[question.category]?.label ?? 'Random'}`)
    .setFooter({ text: footerText || 'Jawab dengan mengetik kata di chat. 45 detik per soal.' });
  const stop = new ButtonBuilder()
    .setCustomId('trivia_stop')
    .setLabel('⏹ Stop')
    .setStyle(ButtonStyle.Danger);
  return { embeds: [embed], components: [new ActionRowBuilder().addComponents(stop)] };
}

/**
 * Hapus semua timer yang berjalan pada sebuah game.
 * @param {object} game state game trivia
 * @returns {void}
 */
function clearGameTimers(game) {
  for (const timer of game.timers) clearTimeout(timer);
  game.timers = [];
}

/**
 * Tampilkan hasil akhir trivia.
 * @param {import('discord.js').TextChannel} channel channel game
 * @param {object} game state game trivia
 * @returns {Promise<void>} selesai setelah hasil dikirim
 */
async function finishGame(channel, game, completed = true) {
  clearGameTimers(game);
  games.delete(game.guildId);
  // Hadiah hanya bila semua ronde selesai normal. Katalog soal habis di
  // tengah sesi (completed=false) dan stop paksa tidak memberi hadiah.
  let rewardText = '';
  if (completed && game.sessionId) {
    const result = await awardGameRewards({
      guildId: game.guildId,
      sessionId: game.sessionId,
      game: 'trivia',
      entries: triviaRewards({
        playerIds: [...game.participants],
        scores: game.scores,
        completed: true,
      }),
    });
    rewardText = formatRewardAnnouncement(result?.awarded);
  }
  const ranking = [...game.scores.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([userId, score], index) => `${index + 1}. <@${userId}> — ${score}`)
    .join('\n');
  const embed = new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle('🏁 Trivia Selesai')
    .setDescription((ranking || 'Tidak ada poin yang terkumpul.')
      + (rewardText ? `\n\n${rewardText}` : ''));
  await channel.send({ embeds: [embed], allowedMentions: { parse: [] } }).catch(() => null);
}

/**
 * Lanjut ke soal berikutnya.
 * @param {string} guildId ID guild
 * @returns {Promise<void>} selesai setelah soal berikutnya dikirim
 */
async function nextRound(guildId) {
  const game = games.get(guildId);
  if (!game) return;
  clearGameTimers(game);
  game.roundIndex += 1;
  if (game.roundIndex > game.rounds) {
    await finishGame(game.channel, game);
    return;
  }

  const picked = pickQuestion(game.category, game.used);
  if (!picked) {
    await finishGame(game.channel, game, false);
    return;
  }
  game.question = picked;
  game.answered = false;
  game.startedAt = Date.now();
  const count = initialRevealCount(picked.word);
  game.revealed = new Set(pickLetterPositions(picked.word, count));

  game.questionMessage = await game.channel.send(buildQuestionPayload(game)).catch(() => null);

  for (const offset of [REVEAL_INTERVAL_MS, REVEAL_INTERVAL_MS * 2]) {
    const timer = setTimeout(async () => {
      if (game.answered || !games.has(guildId)) return;
      const nextPosition = pickLetterPositions(game.question.word, 1, game.revealed)[0];
      if (nextPosition !== undefined) game.revealed.add(nextPosition);
      const elapsed = offset / 1000;
      await game.questionMessage?.edit(buildQuestionPayload(
        game,
        `+1 huruf terbuka • ${elapsed} detik • jawab di chat.`,
      )).catch(() => null);
    }, offset);
    timer.unref?.();
    game.timers.push(timer);
  }

  const timeout = setTimeout(async () => {
    if (game.answered || !games.has(guildId)) return;
    game.answered = true;
    await game.questionMessage?.edit(buildQuestionPayload(game, `Waktu habis. Jawaban: **${game.question.word}**`)).catch(() => null);
    const advance = setTimeout(() => nextRound(guildId), NEXT_ROUND_DELAY_MS);
    advance.unref?.();
    game.timers.push(advance);
  }, ROUND_TIMEOUT_MS);
  timeout.unref?.();
  game.timers.push(timeout);
}

/**
 * Mulai game trivia baru.
 * @param {import('discord.js').Message} message pesan pemicu
 * @param {string} category kategori pilihan
 * @param {number} rounds jumlah ronde
 * @returns {Promise<void>} selesai setelah soal pertama dikirim
 */
async function startGame(message, category, rounds) {
  const guildId = message.guild.id;
  if (games.has(guildId)) {
    await message.reply('❌ Trivia sudah berjalan di server ini.').catch(() => null);
    return;
  }
  games.set(guildId, {
    guildId,
    hostId: message.author.id,
    channel: message.channel,
    category: CATEGORY_KEYS.includes(category) ? category : 'random',
    rounds: ROUND_OPTIONS.includes(rounds) ? rounds : 5,
    roundIndex: 0,
    question: null,
    revealed: new Set(),
    used: new Set(),
    scores: new Map(),
    participants: new Set(),
    sessionId: createSessionId(guildId, 'trivia'),
    answered: false,
    startedAt: 0,
    timers: [],
    questionMessage: null,
  });
  await nextRound(guildId);
}

/**
 * Buat menu setup trivia.
 * @param {import('discord.js').Message} message pesan pemicu
 * @returns {Promise<void>} selesai setelah menu dikirim
 */
async function createTriviaSetup(message) {
  const guildId = message.guild.id;
  if (games.has(guildId)) {
    await message.reply('❌ Trivia sedang berjalan. Ketik `c!trivia stop` untuk menghentikan.').catch(() => null);
    return;
  }
  if (setups.has(guildId)) clearTimeout(setups.get(guildId).timer);

  const setup = {
    guildId,
    hostId: message.author.id,
    channel: message.channel,
    category: 'random',
    rounds: 5,
    message: null,
    timer: null,
  };
  setup.message = await message.reply(buildSetupPayload(setup));
  setup.timer = setTimeout(() => {
    if (setups.get(guildId) === setup) setups.delete(guildId);
  }, SETUP_TIMEOUT_MS);
  setup.timer.unref?.();
  setups.set(guildId, setup);
}

/**
 * Proses select menu dan tombol trivia.
 * @param {import('discord.js').Interaction} interaction interaksi Discord
 * @returns {Promise<void>} selesai setelah interaksi diproses
 */
async function handleTriviaInteraction(interaction) {
  const guildId = interaction.guild.id;
  const setup = setups.get(guildId);
  const game = games.get(guildId);
  const customId = interaction.customId;
  const ephemeral = { flags: MessageFlags.Ephemeral };

  if (customId === 'trivia_category' || customId === 'trivia_rounds') {
    if (!setup || setup.hostId !== interaction.user.id) {
      await interaction.reply({ content: '❌ Menu ini bukan untukmu.', ...ephemeral }).catch(() => null);
      return;
    }
    const value = interaction.values?.[0];
    if (customId === 'trivia_category' && CATEGORY_KEYS.includes(value)) setup.category = value;
    if (customId === 'trivia_rounds' && ROUND_OPTIONS.includes(Number(value))) setup.rounds = Number(value);
    await interaction.update(buildSetupPayload(setup)).catch(() => null);
    return;
  }

  if (customId === 'trivia_start') {
    if (!setup || setup.hostId !== interaction.user.id) {
      await interaction.reply({ content: '❌ Hanya host yang bisa memulai.', ...ephemeral }).catch(() => null);
      return;
    }
    clearTimeout(setup.timer);
    setups.delete(guildId);
    await interaction.deferUpdate().catch(() => null);
    await setup.message.delete().catch(() => null);
    const startMessage = { guild: interaction.guild, author: interaction.user, channel: interaction.channel };
    await startGame(startMessage, setup.category, setup.rounds);
    return;
  }

  if (customId === 'trivia_cancel') {
    if (!setup || setup.hostId !== interaction.user.id) {
      await interaction.reply({ content: '❌ Hanya host yang bisa membatalkan.', ...ephemeral }).catch(() => null);
      return;
    }
    clearTimeout(setup.timer);
    setups.delete(guildId);
    await interaction.message.delete().catch(() => null);
    return;
  }

  if (customId === 'trivia_stop') {
    if (!game) {
      await interaction.reply({ content: '❌ Tidak ada trivia berjalan.', ...ephemeral }).catch(() => null);
      return;
    }
    if (game.hostId !== interaction.user.id) {
      await interaction.reply({ content: '❌ Hanya host yang bisa menghentikan.', ...ephemeral }).catch(() => null);
      return;
    }
    clearGameTimers(game);
    games.delete(guildId);
    await interaction.message.edit(buildQuestionPayload(game, '🛑 Trivia dihentikan host.')).catch(() => null);
  }
}

/**
 * Proses jawaban trivia dari chat.
 * @param {import('discord.js').Message} message pesan dari user
 * @returns {Promise<boolean>} true bila pesan dipakai sebagai jawaban trivia
 */
async function handleTriviaMessage(message) {
  const game = games.get(message.guild.id);
  if (!game || message.author.bot || message.channel.id !== game.channel.id || game.answered) return false;

  const answer = normalizeAnswer(message.content);
  if (!answer) return false;
  game.participants.add(message.author.id);

  if (!answerMatches(game.question.word, answer)) {
    await game.questionMessage?.edit(buildQuestionPayload(game, `❌ Belum tepat. Coba lagi, <@${message.author.id}>.`)).catch(() => null);
    return true;
  }

  game.answered = true;
  clearGameTimers(game);
  const score = scoreForElapsed(Date.now() - game.startedAt);
  game.scores.set(message.author.id, (game.scores.get(message.author.id) ?? 0) + score);
  await game.questionMessage?.edit(buildQuestionPayload(game, `✅ <@${message.author.id}> benar! +${score} poin.`)).catch(() => null);
  const advance = setTimeout(() => nextRound(message.guild.id), NEXT_ROUND_DELAY_MS);
  advance.unref?.();
  game.timers.push(advance);
  return true;
}

/**
 * Hentikan trivia yang berjalan di guild.
 * @param {import('discord.js').Message} message pesan pemicu
 * @returns {Promise<void>} selesai setelah game dihentikan
 */
async function forceEndTrivia(message) {
  const game = games.get(message.guild.id);
  if (!game) {
    await message.reply('❌ Tidak ada trivia berjalan.').catch(() => null);
    return;
  }
  if (game.hostId !== message.author.id) {
    await message.reply('❌ Hanya host yang bisa menghentikan trivia.').catch(() => null);
    return;
  }
  clearGameTimers(game);
  games.delete(message.guild.id);
  await message.reply('🛑 Trivia dihentikan.').catch(() => null);
}

module.exports = {
  createTriviaSetup,
  handleTriviaInteraction,
  handleTriviaMessage,
  forceEndTrivia,
  normalizeAnswer,
  initialRevealCount,
  maskWord,
  scoreForElapsed,
  pickLetterPositions,
  pickQuestion,
  answerMatches,
};
