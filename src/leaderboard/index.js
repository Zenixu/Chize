// Layanan papan skor: penghubung game dan perintah c!top ke Firestore.
//
// Bila kredensial Firebase di env kosong, layanan nonaktif dengan anggun:
// game tetap jalan normal dan c!top membalas santai. Kegagalan Firestore
// tidak pernah menggagalkan akhir game dan tidak membocorkan detail
// internal ke user; log hanya ringkasan error tanpa kredensial.

const { EmbedBuilder } = require('discord.js');
const { PREFIX } = require('../config');
const { createFirestoreStore } = require('./firestoreStore');
const { GAME_LABELS, parseTopArg } = require('./rewards');

let store;
let storeResolved = false;

function getStore() {
  if (storeResolved) return store;
  storeResolved = true;
  try {
    store = createFirestoreStore();
  } catch (error) {
    // Jangan log isi env/kredensial; cukup nama errornya.
    console.error('Papan skor nonaktif, kredensial Firebase tidak bisa dibaca:', error.name ?? 'Error');
    store = null;
  }
  return store;
}

/**
 * Beri hadiah akhir sesi game. Aman dipanggil selalu: nonaktif atau
 * Firestore gagal hanya dicatat ringkas, tidak melempar error.
 * @param {object} input guildId, sessionId, game, entries dari rewards.js
 * @param {object} [injectedStore] store pengganti untuk test
 * @returns {Promise<object|null>} hasil award atau null bila nonaktif/gagal
 */
async function awardGameRewards(input, injectedStore = undefined) {
  const activeStore = injectedStore === undefined ? getStore() : injectedStore;
  if (!activeStore || !input?.entries?.length) return null;
  try {
    return await activeStore.awardRewards(input);
  } catch (error) {
    console.error(`Gagal mencatat hadiah papan skor (${input.game}):`, error.code ?? error.name ?? 'Error');
    return null;
  }
}

/**
 * Tangani perintah c!top dan c!top <game>.
 * @param {import('discord.js').Message} message pesan pemicu
 * @param {string} rawArg argumen setelah c!top
 * @param {object} [injectedStore] store pengganti untuk test
 * @returns {Promise<boolean>} true bila perintah ditangani
 */
async function handleTopCommand(message, rawArg, injectedStore = undefined) {
  const parsed = parseTopArg(rawArg);
  if (!parsed.ok) {
    await message.reply(
      `formatnya \`${PREFIX}top\` atau \`${PREFIX}top sk|trivia|tk|ta\` ya`,
    ).catch(() => null);
    return true;
  }

  const activeStore = injectedStore === undefined ? getStore() : injectedStore;
  if (!activeStore) {
    await message.reply('papan skornya belum aktif, sabar ya, lagi disiapin').catch(() => null);
    return true;
  }

  try {
    const rows = await activeStore.getTop({ guildId: message.guild.id, game: parsed.game });
    const title = parsed.game
      ? `🏆 Papan Skor ${GAME_LABELS[parsed.game]}`
      : '🏆 Papan Skor Chize';
    const description = rows.length
      ? rows.map((row, index) => {
        const coin = row.coin === null ? '' : ` • 🪙 ${row.coin}`;
        return `${index + 1}. <@${row.userId}> — **${row.xp} XP**${coin}`;
      }).join('\n')
      : 'belum ada yang tercatat, main dulu gih biar namamu nongol di sini';
    const embed = new EmbedBuilder()
      .setColor(0xffd700)
      .setTitle(title)
      .setDescription(description)
      .setFooter({
        text: parsed.game
          ? `XP khusus ${GAME_LABELS[parsed.game]} di server ini`
          : `XP total semua game di server ini • ${PREFIX}top sk|trivia|tk|ta buat per game`,
      });
    await message.reply({ embeds: [embed], allowedMentions: { parse: [] } }).catch(() => null);
  } catch (error) {
    console.error('Gagal membaca papan skor:', error.code ?? error.name ?? 'Error');
    await message.reply('papan skornya lagi nggak bisa dibuka, coba lagi nanti ya').catch(() => null);
  }
  return true;
}

module.exports = { awardGameRewards, handleTopCommand };
