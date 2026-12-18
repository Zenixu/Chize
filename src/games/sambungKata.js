const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  MessageFlags,
} = require('discord.js');
const {
  LIVES,
  ROLLS,
  TURN_SECONDS,
  LOBBY_STALE_MS,
  WIN_POINTS,
  START_WORD_MIN_LENGTH,
  START_WORD_MAX_LENGTH,
  WORD_PATTERN,
  DEFAULT_LANGUAGE,
  LANGUAGES,
} = require('../config');
const { getLastSyllable, getLastEnglishSyllable, isValidWord } = require('./syllables');
const { createSessionId, sambungKataRewards } = require('../leaderboard/rewards');
const { awardGameRewards, formatRewardAnnouncement } = require('../leaderboard');
const { rewardInfoText } = require('../leaderboard/rewards');
const games = new Map();

// Lawan bot memakai ID pseudo; ID Discord asli selalu berupa angka.
const BOT_ID = 'bot';
const BOT_MOVE_DELAY_MS = 1500;
const BOT_LOOKAHEAD_LIMIT = 12;
const OLD_EMBED_DELETE_DELAY_MS = 400;
const VALIDATION_REPLY_DELETE_MS = 2500;
const MAX_SYLLABLE_PREFIX_LENGTH = 6;
const EMBED_TITLE_PREFIX = '🎮 Sambung Kata';

/**
 * Bangun indeks kamus: set kata, kata awal, bucket prefix, dan aturan suku kata.
 * @param {Array<string>} list daftar kata dari file kamus
 * @param {(word: string) => string} syllable fungsi suku kata terakhir
 * @returns {object} kamus terindeks
 */
function buildDictionary(list, syllable) {
  const wordSet = new Set(list);
  const startWords = list.filter(
    (word) => word.length >= START_WORD_MIN_LENGTH && word.length <= START_WORD_MAX_LENGTH,
  );
  const wordBuckets = new Map();
  const startCounts = new Map();

  for (const word of list) {
    const bucket = word.slice(0, 2);
    if (!wordBuckets.has(bucket)) wordBuckets.set(bucket, []);
    wordBuckets.get(bucket).push(word);

    for (let length = 2; length <= MAX_SYLLABLE_PREFIX_LENGTH; length += 1) {
      const prefix = word.slice(0, length);
      startCounts.set(prefix, (startCounts.get(prefix) ?? 0) + 1);
    }
  }
  return { wordSet, startWords, wordBuckets, startCounts, syllable };
}

// Kamus statis dimuat sekali. State game sengaja in-memory: demo tidak butuh DB.
const dictionaries = {
  id: buildDictionary(require('../../data/words.json'), getLastSyllable),
  en: buildDictionary(require('../../data/words.en.json'), getLastEnglishSyllable),
};

/**
 * Ambil kamus aktif sebuah game.
 * @param {object} game state game
 * @returns {object} kamus terindeks
 */
function getDictionary(game) {
  return dictionaries[game?.language] ?? dictionaries[DEFAULT_LANGUAGE];
}

/**
 * Awalan berikutnya menurut bahasa game.
 * @param {object} game state game
 * @param {string} word kata sebelumnya
 * @returns {string} suku kata terakhir
 */
function getNextPrefix(game, word) {
  return getDictionary(game).syllable(word);
}

/**
 * Ambil kata awal acak dengan panjang yang wajar untuk pemula.
 * @param {object} dictionary kamus aktif
 * @returns {string} kata dari kamus lokal
 */
function pickStartWord(dictionary) {
  return dictionary.startWords[Math.floor(Math.random() * dictionary.startWords.length)];
}

/**
 * Ambil kata awal acak yang belum dipakai.
 * @param {object} dictionary kamus aktif
 * @param {Set<string>} usedWords kata yang sudah dipakai
 * @returns {?string} kata awal atau null bila semua sudah dipakai
 */
function pickUnusedStartWord(dictionary, usedWords) {
  const available = dictionary.startWords.filter((word) => !usedWords.has(word));
  if (available.length === 0) return null;
  return available[Math.floor(Math.random() * available.length)];
}

/**
 * Mulai rantai baru bila awalan saat ini tidak punya kandidat tersisa.
 * @param {object} game state game
 * @returns {?string} kata baru, atau null bila rantai masih bisa lanjut
 */
function refreshDeadChain(game) {
  const dictionary = getDictionary(game);
  // Cek dulu apakah masih ada pemain yang bisa menyelamatkan rantai dengan roll.
  if (game.players?.some((id) => (game.rolls?.[id] ?? 0) > 0)) return null;
  if (candidateWords(game.expected, game.usedWords, dictionary).length > 0) return null;
  const fresh = pickUnusedStartWord(dictionary, game.usedWords);
  if (!fresh) return null;
  game.lastWord = fresh;
  game.expected = getNextPrefix(game, fresh);
  game.usedWords.add(fresh);
  game.logs.push(`🔄 Rantai buntu, kata baru: ${fresh.toUpperCase()}`);
  return fresh;
}

/**
 * Balas pesan lalu hapus agar chat tidak penuh dengan pesan validasi.
 * @param {import('discord.js').Message} message pesan yang dibalas
 * @param {string} content isi balasan
 * @returns {Promise<import('discord.js').Message>} balasan yang dikirim
 */
async function replyAndDelete(message, content) {
  const reply = await message.reply(content);
  if (typeof reply?.delete === 'function') {
    const timer = setTimeout(() => reply.delete().catch(() => null), VALIDATION_REPLY_DELETE_MS);
    timer.unref?.();
  }
  return reply;
}

/**
 * Pakai satu tiket roll milik Chize saat ia perlu mengganti kata sendiri.
 * @param {object} game state game
 * @returns {string|null} kata pengganti, atau null bila tiket habis
 */
function rollBotWord(game) {
  if ((game.rolls[BOT_ID] ?? 0) <= 0) return null;
  game.rolls[BOT_ID] -= 1;
  return pickStartWord(getDictionary(game));
}

/**
 * Tampilkan pemain manusia sebagai mention, bot sebagai label.
 * @param {string} playerId ID pemain
 * @returns {string} teks tampilan
 */
function displayPlayer(playerId) {
  return playerId === BOT_ID ? ' **Chize**' : `<@${playerId}>`;
}

/**
 * Hentikan semua timer aktif milik satu game.
 * @param {object} game state game
 * @returns {void} tidak mengembalikan nilai
 */
function clearGameTimers(game) {
  clearInterval(game.timer);
  clearTimeout(game.botTimeout);
}

/**
 * Susun state game baru. Dipakai lobby manual dan mode lawan bot.
 * @param {string} guildId ID guild
 * @param {string} hostId ID host
 * @param {string} channelId ID channel tempat lobby dibuat
 * @param {boolean} botEnabled apakah lawannya bot
 * @param {number} [now] waktu pembuatan dalam ms, untuk test
 * @returns {object} state game awal
 */
function createGameState(guildId, hostId, channelId, botEnabled = false, now = Date.now()) {
  const players = botEnabled ? [hostId, BOT_ID] : [hostId];
  const game = {
    guildId,
    host: hostId,
    channelId,
    createdAt: now,
    players,
    botEnabled,
    language: DEFAULT_LANGUAGE,
    lives: {},
    rolls: {},
    points: {},
    turn: 0,
    started: false,
    ended: false,
    lastWord: null,
    expected: null,
    usedWords: new Set(),
    timer: null,
    botTimeout: null,
    timeLeft: TURN_SECONDS,
    message: null,
    lobbyMessage: null,
    logs: [],
    sessionId: null,
    participantIds: [],
  };
  return game;
}

/**
 * Hitung kata tersedia yang diawali sebuah suku kata, tanpa kata yang sudah dipakai.
 * @param {string} prefix awalan
 * @param {Set<string>} usedWords kata terpakai
 * @returns {number} jumlah kandidat tersisa
 */
function countAvailable(prefix, usedWords, dictionary) {
  let count = dictionary.startCounts.get(prefix) ?? 0;
  for (const word of usedWords) {
    if (word.startsWith(prefix)) count -= 1;
  }
  return Math.max(0, count);
}

/**
 * Kandidat kata untuk sebuah awalan.
 * @param {string} prefix awalan
 * @param {Set<string>} usedWords kata terpakai
 * @param {object} dictionary kamus aktif
 * @returns {Array<string>} kandidat yang belum dipakai
 */
function candidateWords(prefix, usedWords, dictionary) {
  const bucket = dictionary.wordBuckets.get(prefix.slice(0, 2)) ?? [];
  return bucket.filter(
    (word) => word.startsWith(prefix) && word.length >= 3 && !usedWords.has(word),
  );
}

/**
 * Pilih kata bot dengan lookahead satu lawan: hindari posisi buntu bagi lawan.
 * @param {object} game state game
 * @returns {?string} kata pilihan, atau null bila tidak ada
 */
function chooseBotWord(game) {
  const dictionary = getDictionary(game);
  const candidates = candidateWords(game.expected, game.usedWords, dictionary);
  let best = null;
  let bestScore = -Infinity;

  for (const word of candidates) {
    const nextSyllable = getNextPrefix(game, word);
    const opponentOptions = candidateWords(nextSyllable, game.usedWords, dictionary);

    // Lawan tanpa jawaban bukan kemenangan instan: biarkan rantai berjalan.
    let botWorstCase = Infinity;
    for (const opponentWord of opponentOptions.slice(0, BOT_LOOKAHEAD_LIMIT)) {
      const botReply = countAvailable(getNextPrefix(game, opponentWord), game.usedWords, dictionary);
      botWorstCase = Math.min(botWorstCase, botReply);
    }

    const score = botWorstCase * 10 - opponentOptions.length + word.length;
    if (score > bestScore || (score === bestScore && word.length > best.length)) {
      best = word;
      bestScore = score;
    }
  }

  return best ?? null;
}

/**
 * Tombol saat lobby belum dimulai. Tombol bahasa menampilkan mode aktif.
 * @param {object} [game] state lobby
 * @returns {ActionRowBuilder} baris tombol lobby
 */
function buildLobbyRow(game) {
  const language = game?.language ?? DEFAULT_LANGUAGE;
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('sk_join').setLabel('Join').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId('sk_leave').setLabel('Leave').setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId('sk_add_bot').setLabel('Tambah Chize ').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('sk_lang').setLabel(`Bahasa: ${LANGUAGES[language]}`).setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('sk_start').setLabel('Start 🚀').setStyle(ButtonStyle.Secondary),
  );
}

/**
 * Tombol saat game berjalan.
 * @returns {ActionRowBuilder} baris tombol game
 */
function buildGameRow() {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('sk_roll').setLabel(`Roll 🎲 (${ROLLS}x)`).setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('sk_exit').setLabel('Exit 🚪').setStyle(ButtonStyle.Danger),
  );
}

/**
 * Ringkasan lobby sebelum game dimulai.
 * @param {object} game state lobby
 * @returns {EmbedBuilder} embed lobby
 */
function createLobbyEmbed(game) {
  const players = game.players.map(displayPlayer).join(', ');
  const language = game.language ?? DEFAULT_LANGUAGE;
  return new EmbedBuilder()
    .setColor(0x00ff99)
    .setTitle('🎮 Sambung Kata — Lobby')
    .setDescription('Klik **Join** untuk ikut, **Tambah Chize** untuk lawan bot, ganti bahasa lewat tombol **Bahasa**, lalu **Start 🚀** oleh host.\n' + rewardInfoText('sk'))
    .addFields(
      { name: '👥 Pemain', value: `${players} (${game.players.length})` },
      { name: '🌐 Bahasa', value: LANGUAGES[language], inline: true },
    );
}

/**
 * Papan skor yang diperbarui tiap giliran dan tiap beberapa detik.
 * @param {object} game state game
 * @returns {EmbedBuilder} embed game
 */
function createGameEmbed(game) {
  const current = game.players[game.turn];
  const rows = game.players.map((id) => ({
    user: `${id === current ? '▶ ' : '　'}${displayPlayer(id).trim()}`,
    point: `${game.points[id] ?? 0} poin • ❤️ ${game.lives[id]} • 🎲 ${game.rolls[id]}`,
    time: id === current ? `⏳ ${game.timeLeft} detik` : '—',
  }));

  return new EmbedBuilder()
    .setColor(0x00ff99)
    .setTitle(`${EMBED_TITLE_PREFIX} — ${LANGUAGES[game.language ?? DEFAULT_LANGUAGE]}`)
    .setDescription(
      `Kata sebelumnya:\n## **${game.lastWord.toUpperCase()}**\n`
      + `Awalan berikutnya:\n## **${game.expected.toUpperCase()}**`,
    )
    .addFields(
      { name: 'user', value: rows.map((row) => row.user).join('\n'), inline: true },
      { name: 'point', value: rows.map((row) => row.point).join('\n'), inline: true },
      { name: 'Time', value: rows.map((row) => row.time).join('\n'), inline: true },
      { name: '🏁 Target', value: `${WIN_POINTS} poin`, inline: true },
    );
}

/**
 * Perbarui embed game. Default diedit di tempat; baru dikirim ulang saat giliran berganti.
 * @param {object} game state game
 * @param {import('discord.js').TextChannel} channel channel game
 * @param {boolean} [moveToBottom] kirim pesan baru dan hapus yang lama
 * @returns {Promise<void>} selesai setelah embed diperbarui
 */
async function sendGameState(game, channel, moveToBottom = false) {
  const update = async () => {
    const payload = { embeds: [createGameEmbed(game)], components: [buildGameRow()] };
    if (!moveToBottom && game.message) {
      await game.message.edit(payload).catch(() => null);
      return;
    }

    const previous = game.message;
    game.message = await channel.send(payload);
    if (previous) {
      // Jedai agar klien Discord selesai merender embed baru sebelum yang lama dihapus.
      await new Promise((resolve) => setTimeout(resolve, OLD_EMBED_DELETE_DELAY_MS));
      await previous.delete().catch(() => null);
    }
  };

  // Timer dan giliran bot bisa bersamaan. Antre agar urutan embed tetap benar.
  game.stateQueue = (game.stateQueue ?? Promise.resolve()).then(update, update);
  return game.stateQueue;
}

/**
 * Hapus embed game/lobby lama di channel yang sama, termasuk dari instance sebelumnya.
 * @param {import('discord.js').TextChannel} channel channel game
 * @returns {Promise<void>} selesai setelah pesan lama dibersihkan
 */
async function cleanupOldEmbeds(channel) {
  const botId = channel.client?.user?.id;
  if (!botId || !channel.messages?.fetch) return;

  const messages = await channel.messages.fetch({ limit: 30 }).catch(() => null);
  if (!messages) return;

  for (const message of messages.values()) {
    const isOldEmbed = message.author.id === botId
      && message.embeds.some((embed) => embed.title?.startsWith(EMBED_TITLE_PREFIX));
    if (isOldEmbed) await message.delete().catch(() => null);
  }
}

/**
 * Jalankan giliran bot setelah jeda singkat agar terasa seperti pemain.
 * @param {object} game state game
 * @param {import('discord.js').TextChannel} channel channel game
 * @returns {Promise<void>} selesai setelah bot bergerak
 */
async function playBotTurn(game, channel) {
  if (!game.started || game.ended || game.players[game.turn] !== BOT_ID) return;

  const word = chooseBotWord(game);
  clearGameTimers(game);

  if (!word) {
    // Chize tidak boleh mendapat kata baru gratis: pakai tiket roll seperti pemain.
    const fallback = rollBotWord(game);
    if (!fallback) {
      // Tanpa tiket, Chize kena penalti nyawa yang sama seperti pemain kehabisan waktu.
      game.lives[BOT_ID] = (game.lives[BOT_ID] ?? 0) - 1;
      game.logs.push('🎲 Chize kehabisan tiket roll dan kehilangan satu nyawa.');
      await channel.send('🎲 Chize kehabisan tiket roll dan kehilangan satu nyawa.');
      if (await eliminatePlayer(game, BOT_ID, channel)) return;
      nextTurn(game, channel);
      return;
    }
    game.lastWord = fallback;
    game.expected = getNextPrefix(game, fallback);
    game.usedWords.add(fallback);
    game.logs.push(`Chize mengambil kata baru: ${fallback}`);
    await channel.send(fallback);
    nextTurn(game, channel);
    return;
  }

  game.points[BOT_ID] = (game.points[BOT_ID] ?? 0) + word.length;
  game.lastWord = word;
  game.expected = getNextPrefix(game, word);
  game.usedWords.add(word);
  game.logs.push(`Chize: ${word}`);
  await channel.send(`${word}`);

  if (game.points[BOT_ID] >= WIN_POINTS) {
    await endGameWithWinner(game, BOT_ID, channel, `🎯 Chize Bot mencapai ${WIN_POINTS} poin.`);
    return;
  }
  nextTurn(game, channel);
}

/**
 * Jadwalkan giliran bot bila pemain saat ini adalah bot.
 * @param {object} game state game
 * @param {import('discord.js').TextChannel} channel channel game
 * @returns {void} tidak mengembalikan nilai
 */
function scheduleBotMove(game, channel) {
  if (!game.botEnabled || game.players[game.turn] !== BOT_ID) return;
  clearTimeout(game.botTimeout);
  game.botTimeout = setTimeout(() => {
    playBotTurn(game, channel).catch((error) => console.error('Giliran bot:', error));
  }, BOT_MOVE_DELAY_MS);
}

/**
 * Lanjut ke pemain berikutnya, mulai timer, dan jadwalkan bot bila perlu.
 * @param {object} game state game
 * @param {import('discord.js').TextChannel} channel channel game
 * @returns {void} tidak mengembalikan nilai
 */
function nextTurn(game, channel) {
  game.turn = (game.turn + 1) % game.players.length;
  const fresh = refreshDeadChain(game);
  if (fresh) {
    channel.send(`🔄 Awalan buntu. Rantai dimulai ulang: **${fresh.toUpperCase()}**`).catch(() => null);
  }
  startTurnTimer(game, channel);
  sendGameState(game, channel, true).catch((error) => console.error('Gagal kirim state:', error));
  scheduleBotMove(game, channel);
}

/**
 * Kurangi nyawa saat waktu habis, lalu eliminasi bila perlu.
 * @param {object} game state game
 * @param {import('discord.js').TextChannel} channel channel game
 * @returns {Promise<void>} selesai setelah giliran berpindah atau game usai
 */
async function tick(game, channel) {
  game.timeLeft -= 1;
  if (game.timeLeft % 5 === 0 || game.timeLeft <= 5) {
    await sendGameState(game, channel);
  }
  if (game.timeLeft > 0) return;

  clearGameTimers(game);
  const player = game.players[game.turn];
  game.lives[player] -= 1;
  game.logs.push(`⌚ ${displayPlayer(player)} kehabisan waktu.`);

  if (game.lives[player] <= 0) {
    const finished = await eliminatePlayer(game, player, channel);
    if (finished) return;
  }
  nextTurn(game, channel);
}

/**
 * Timer satu detik untuk giliran aktif.
 * @param {object} game state game
 * @param {import('discord.js').TextChannel} channel channel game
 * @returns {void} tidak mengembalikan nilai
 */
function startTurnTimer(game, channel) {
  clearInterval(game.timer);
  game.timeLeft = TURN_SECONDS;
  game.timer = setInterval(() => {
    tick(game, channel).catch((error) => console.error('Timer sambung kata:', error));
  }, 1000);
}

/**
 * Keluarkan pemain yang kehabisan nyawa dan akhiri game bila tersisa satu.
 * @param {object} game state game
 * @param {string} playerId ID pemain yang tereliminasi
 * @param {import('discord.js').TextChannel} channel channel game
 * @returns {Promise<boolean>} true bila game sudah selesai
 */
async function eliminatePlayer(game, playerId, channel) {
  // Jangan pernah membuang pemain yang masih punya nyawa.
  if ((game.lives[playerId] ?? 1) > 0) return false;

  const index = game.players.indexOf(playerId);
  game.players = game.players.filter((id) => id !== playerId);
  if (game.turn >= index) game.turn = Math.max(0, game.turn - 1);
  game.logs.push(`💀 ${displayPlayer(playerId)} tereliminasi.`);

  if (game.players.length > 1) return false;
  await endGameWithWinner(game, game.players[0], channel, 'Pemain terakhir yang bertahan.');
  return true;
}

/**
 * Tutup game, tampilkan papan skor, dan hapus state guild.
 * @param {object} game state game
 * @param {string} winnerId ID pemenang
 * @param {import('discord.js').TextChannel} channel channel game
 * @param {string} reason alasan kemenangan
 * @returns {Promise<void>} selesai setelah recap terkirim
 */
async function endGameWithWinner(game, winnerId, channel, reason, options = {}) {
  if (game.ended) return;
  game.ended = true;
  clearGameTimers(game);

  if (game.message) {
    await game.message.delete().catch(() => null);
    game.message = null;
  }

  const scoreboard = game.players
    .slice()
    .sort((a, b) => (game.points[b] ?? 0) - (game.points[a] ?? 0))
    .map((id) => `${displayPlayer(id)}: **${game.points[id] ?? 0}** poin`)
    .join('\n');

  // Hadiah papan skor hanya untuk penyelesaian normal. Keluar di tengah
  // game (exitGame) mengakhiri sesi tanpa hadiah supaya tidak bisa farming.
  // Kegagalan Firestore ditelan awardGameRewards, akhir game tetap jalan.
  let rewardText = '';
  if (options.awardRewards !== false && game.sessionId) {
    const result = await awardGameRewards({
      guildId: game.guildId,
      sessionId: game.sessionId,
      game: 'sk',
      entries: sambungKataRewards({
        playerIds: game.participantIds,
        points: game.points,
        winnerId,
        botEnabled: game.botEnabled,
        completed: true,
      }),
    });
    rewardText = formatRewardAnnouncement(result?.awarded);
  }

  await channel.send({
    embeds: [
      new EmbedBuilder()
        .setColor(0xffd700)
        .setTitle('🎉 Permainan Usai!')
        .setDescription(`${reason}\n\n🏆 Pemenang: ${displayPlayer(winnerId)}\n\n📊 Papan Skor Akhir:\n${scoreboard}`
          + (rewardText ? `\n\n${rewardText}` : '')),
    ],
    allowedMentions: { parse: [] },
  });
  games.delete(game.guildId);
}

/**
 * Buat lobby baru. Satu guild hanya boleh punya satu lobby/game.
 * @param {import('discord.js').Message} message pesan pemicu
 * @returns {Promise<import('discord.js').Message>} balasan bot
 */
async function createLobby(message) {
  const guildId = message.guild.id;
  if (games.has(guildId)) {
    return message.reply('❗ Sudah ada lobby atau game yang berjalan di server ini.');
  }

  const game = createGameState(guildId, message.author.id, message.channel.id);
  games.set(guildId, game);

  game.lobbyMessage = await message.channel.send({
    embeds: [createLobbyEmbed(game)],
    components: [buildLobbyRow(game)],
  });
  return game.lobbyMessage;
}

/**
 * Tambahkan Chize sebagai lawan sebelum game dimulai.
 * @param {import('discord.js').ButtonInteraction} interaction interaksi tombol
 * @param {object} game state lobby
 * @returns {Promise<void>} selesai setelah balasan terkirim
 */
async function addBotToLobby(interaction, game) {
  if (game.started) return interaction.reply({ content: '❗ Game sudah dimulai.', flags: MessageFlags.Ephemeral });
  if (interaction.user.id !== game.host) {
    return interaction.reply({ content: '❌ Hanya host yang bisa menambah bot.', flags: MessageFlags.Ephemeral });
  }
  if (game.players.includes(BOT_ID)) {
    return interaction.reply({ content: 'Chize sudah ikut.', flags: MessageFlags.Ephemeral });
  }

  game.players.push(BOT_ID);
  game.botEnabled = true;
  await game.lobbyMessage.edit({ embeds: [createLobbyEmbed(game)] }).catch(() => null);
  return interaction.reply({ content: 'Chize ditambahkan ke lobby.', flags: MessageFlags.Ephemeral });
}

/**
 * Hentikan paksa game/lobby. Host kapan saja; orang lain hanya boleh menghentikan lobby basi.
 * @param {import('discord.js').Message} message pesan pemicu
 * @returns {Promise<import('discord.js').Message>} balasan bot
 */
async function forceEndGame(message) {
  const game = games.get(message.guild.id);
  if (!game) return message.reply('❗ Tidak ada game yang berjalan di server ini.');
  const isHost = message.author.id === game.host;
  const elapsed = Date.now() - game.createdAt;
  const isStaleLobby = !game.started && elapsed >= LOBBY_STALE_MS;
  if (!isHost && !isStaleLobby) {
    if (game.started) return message.reply('❌ Hanya host yang bisa menghentikan game.');
    return message.reply(`❌ Hanya host yang bisa menghentikan lobby. Tunggu ${Math.ceil((LOBBY_STALE_MS - elapsed) / 1000)} detik.`);
  }

  clearGameTimers(game);
  game.ended = true;
  if (game.message) await game.message.delete().catch(() => null);
  if (game.lobbyMessage) await game.lobbyMessage.delete().catch(() => null);
  games.delete(game.guildId);

  return message.reply(`🛑 Game dihentikan oleh <@${message.author.id}>.`);
}

/**
 * Gabung ke lobby sebelum game dimulai.
 * @param {import('discord.js').ButtonInteraction} interaction interaksi tombol
 * @param {object} game state lobby
 * @returns {Promise<void>} selesai setelah balasan terkirim
 */
async function joinLobby(interaction, game) {
  if (game.started) return interaction.reply({ content: '❗ Game sudah dimulai.', flags: MessageFlags.Ephemeral });
  if (!game.players.includes(interaction.user.id)) game.players.push(interaction.user.id);
  await game.lobbyMessage.edit({ embeds: [createLobbyEmbed(game)] }).catch(() => null);
  return interaction.reply({ content: '✅ Kamu bergabung.', flags: MessageFlags.Ephemeral });
}

/**
 * Keluar dari lobby. Host yang keluar membatalkan lobby.
 * @param {import('discord.js').ButtonInteraction} interaction interaksi tombol
 * @param {object} game state lobby
 * @returns {Promise<void>} selesai setelah balasan terkirim
 */
async function leaveLobby(interaction, game) {
  if (game.started) return interaction.reply({ content: '❗ Tidak bisa keluar saat game jalan.', flags: MessageFlags.Ephemeral });
  if (!game.players.includes(interaction.user.id)) {
    return interaction.reply({ content: '❗ Kamu belum ikut lobby ini.', flags: MessageFlags.Ephemeral });
  }
  if (interaction.user.id === game.host) {
    games.delete(game.guildId);
    await game.lobbyMessage.delete().catch(() => null);
    return interaction.reply({ content: '❌ Host keluar, lobby dibatalkan.', flags: MessageFlags.Ephemeral });
  }
  game.players = game.players.filter((id) => id !== interaction.user.id);
  await game.lobbyMessage.edit({ embeds: [createLobbyEmbed(game)] }).catch(() => null);
  return interaction.reply({ content: '🚪 Kamu keluar dari lobby.', flags: MessageFlags.Ephemeral });
}

/**
 * Ganti bahasa sambung kata di lobby. Hanya host yang boleh mengganti.
 * @param {import('discord.js').ButtonInteraction} interaction interaksi tombol
 * @param {object} game state lobby
 * @returns {Promise<void>} selesai setelah balasan terkirim
 */
async function switchLanguage(interaction, game) {
  if (game.started) return interaction.reply({ content: '❗ Bahasa tidak bisa diganti saat game jalan.', flags: MessageFlags.Ephemeral });
  if (interaction.user.id !== game.host) {
    return interaction.reply({ content: '❌ Hanya host yang bisa mengganti bahasa.', flags: MessageFlags.Ephemeral });
  }

  game.language = game.language === 'en' ? DEFAULT_LANGUAGE : 'en';
  await game.lobbyMessage.edit({
    embeds: [createLobbyEmbed(game)],
    components: [buildLobbyRow(game)],
  }).catch(() => null);
  return interaction.reply({ content: `🌐 Bahasa diubah ke ${LANGUAGES[game.language]}.`, flags: MessageFlags.Ephemeral });
}

/**
 * Mulai game. Kata awal diambil dari kamus sesuai bahasa lobby.
 * @param {import('discord.js').ButtonInteraction} interaction interaksi tombol
 * @param {object} game state lobby
 * @returns {Promise<void>} selesai setelah game dimulai
 */
async function startGame(interaction, game) {
  if (game.started) {
    return interaction.reply({ content: '❗ Game sudah dimulai.', flags: MessageFlags.Ephemeral });
  }
  if (interaction.user.id !== game.host) {
    return interaction.reply({ content: '❌ Hanya host yang bisa memulai.', flags: MessageFlags.Ephemeral });
  }
  if (game.players.length < 2) {
    return interaction.reply({ content: '❌ Minimal 2 pemain untuk mulai.', flags: MessageFlags.Ephemeral });
  }

  game.started = true;
  game.sessionId = createSessionId(game.guildId, 'sk');
  game.participantIds = game.players.filter((id) => id !== BOT_ID);
  game.turn = Math.floor(Math.random() * game.players.length);
  game.lastWord = pickStartWord(getDictionary(game));
  game.expected = getNextPrefix(game, game.lastWord);
  game.usedWords.add(game.lastWord);
  game.players.forEach((id) => {
    game.lives[id] = LIVES;
    game.rolls[id] = ROLLS;
    game.points[id] = 0;
  });

  if (game.lobbyMessage) await game.lobbyMessage.delete().catch(() => null);
  startTurnTimer(game, interaction.channel);
  scheduleBotMove(game, interaction.channel);
  await sendGameState(game, interaction.channel, true);
  return interaction.reply({ content: '🚀 Game dimulai!', flags: MessageFlags.Ephemeral });
}

/**
 * Roll mengganti kata awal saat giliran sendiri, maksimal ROLLS kali.
 * @param {import('discord.js').ButtonInteraction} interaction interaksi tombol
 * @param {object} game state game
 * @returns {Promise<void>} selesai setelah state diperbarui
 */
async function rollWord(interaction, game) {
  const current = game.players[game.turn];
  if (interaction.user.id !== current) {
    return interaction.reply({ content: '❌ Bukan giliranmu.', flags: MessageFlags.Ephemeral });
  }
  if (game.rolls[current] <= 0) {
    return interaction.reply({ content: '❌ Tiket Roll kamu habis.', flags: MessageFlags.Ephemeral });
  }

  game.rolls[current] -= 1;
  game.lastWord = pickStartWord(getDictionary(game));
  game.expected = getNextPrefix(game, game.lastWord);
  game.usedWords.add(game.lastWord);
  refreshDeadChain(game);
  // Roll hanya mengganti kata; timer sengaja tidak di-reset.
  await sendGameState(game, interaction.channel);
  return interaction.reply({ content: `🎲 Kata diganti. Sisa roll: ${game.rolls[current]}.`, flags: MessageFlags.Ephemeral });
}

/**
 * Keluar dari game yang sedang berjalan.
 * @param {import('discord.js').ButtonInteraction} interaction interaksi tombol
 * @param {object} game state game
 * @returns {Promise<void>} selesai setelah state diperbarui
 */
async function exitGame(interaction, game) {
  const leaving = interaction.user.id;
  if (!game.players.includes(leaving)) {
    return interaction.reply({ content: '❗ Kamu tidak ada dalam game ini.', flags: MessageFlags.Ephemeral });
  }

  const index = game.players.indexOf(leaving);
  const wasCurrent = game.turn === index;
  game.players = game.players.filter((id) => id !== leaving);
  if (game.turn > index) game.turn = Math.max(0, game.turn - 1);
  if (game.turn >= game.players.length) game.turn = 0;

  if (game.players.length === 1) {
    clearGameTimers(game);
    await endGameWithWinner(game, game.players[0], interaction.channel, `<@${leaving}> keluar dari game.`, { awardRewards: false });
    return interaction.reply({ content: '🚪 Kamu keluar. Game dihentikan.', flags: MessageFlags.Ephemeral });
  }
  if (wasCurrent) startTurnTimer(game, interaction.channel);
  await sendGameState(game, interaction.channel);
  return interaction.reply({ content: '🚪 Kamu keluar dari game.', flags: MessageFlags.Ephemeral });
}

/**
 * Arahkan tombol game ke handler yang sesuai. Tombol harus berasal dari pesan aktif.
 * @param {import('discord.js').ButtonInteraction} interaction interaksi tombol
 * @returns {Promise<void>} selesai setelah aksi tombol diproses
 */
async function handleButton(interaction) {
  const game = games.get(interaction.guild.id);
  if (!game || game.ended) {
    return interaction.reply({ content: '❗ Tidak ada game yang berjalan.', flags: MessageFlags.Ephemeral });
  }
  if (interaction.channelId && interaction.channelId !== game.channelId) {
    return interaction.reply({ content: '❌ Tombol ini hanya bisa dipakai di channel game.', flags: MessageFlags.Ephemeral });
  }
  const activeMessage = game.started ? game.message : game.lobbyMessage;
  if (!activeMessage?.id || interaction.message?.id !== activeMessage.id) {
    return interaction.reply({ content: '❌ Tombol ini sudah basi.', flags: MessageFlags.Ephemeral });
  }

  switch (interaction.customId) {
    case 'sk_join':
      return joinLobby(interaction, game);
    case 'sk_leave':
      return leaveLobby(interaction, game);
    case 'sk_add_bot':
      return addBotToLobby(interaction, game);
    case 'sk_lang':
      return switchLanguage(interaction, game);
    case 'sk_start':
      return startGame(interaction, game);
    case 'sk_roll':
      if (!game.started) return interaction.reply({ content: '❗ Game belum dimulai.', flags: MessageFlags.Ephemeral });
      return rollWord(interaction, game);
    case 'sk_exit':
      if (!game.started) return interaction.reply({ content: '❗ Game belum dimulai.', flags: MessageFlags.Ephemeral });
      return exitGame(interaction, game);
    default:
      return interaction.reply({ content: '❓ Tombol tidak dikenal.', flags: MessageFlags.Ephemeral });
  }
}

/**
 * Proses jawaban kata dari chat saat pemain sedang bergiliran di channel game.
 * @param {import('discord.js').Message} message pesan dari user
 * @returns {Promise<void>} selesai setelah jawaban diproses
 */
async function checkWord(message) {
  const game = games.get(message.guild.id);
  if (!game || !game.started || game.ended) return;
  if (message.channel.id !== game.channelId) return;
  if (message.author.id !== game.players[game.turn]) return;

  const answer = message.content.toLowerCase().trim();
  if (!WORD_PATTERN.test(answer)) return;

  const dictionary = getDictionary(game);
  const languageName = game.language === 'en' ? 'Inggris' : 'KBBI';

  if (game.usedWords.has(answer)) {
    await replyAndDelete(message, `🔁 Kata **${answer}** sudah dipakai.`);
    return;
  }
  if (!answer.startsWith(game.expected) || !isValidWord(answer, dictionary.wordSet)) {
    const reason = answer.startsWith(game.expected)
      ? `**${answer}** bukan kata ${languageName}`
      : `Harus diawali **\`${game.expected.toUpperCase()}\`**`;
    await replyAndDelete(message, `❌ ${reason}. Coba lagi!`);
    return;
  }

  const current = message.author.id;
  game.points[current] = (game.points[current] ?? 0) + answer.length;
  game.lastWord = answer;
  game.expected = getNextPrefix(game, answer);
  game.usedWords.add(answer);
  game.logs.push(`✅ ${displayPlayer(current)}: ${answer} (+${answer.length})`);

  if (game.points[current] >= WIN_POINTS) {
    clearGameTimers(game);
    await endGameWithWinner(game, current, message.channel, `🎯 ${displayPlayer(current)} mencapai ${WIN_POINTS} poin.`);
    return;
  }
  clearGameTimers(game);
  nextTurn(game, message.channel);
}

module.exports = { createLobby, createGameEmbed, chooseBotWord, playBotTurn, rollBotWord, refreshDeadChain, sendGameState, cleanupOldEmbeds, eliminatePlayer, handleButton, checkWord, forceEndGame };
