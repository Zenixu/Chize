const { EmbedBuilder } = require('discord.js');
const { PREFIX } = require('./config');
const definitions = require('../data/kbbi.json');
const knownWords = new Set(require('../data/words.json'));

const MAX_QUERY_LENGTH = 50;

/**
 * Bersihkan kata yang ditanyakan user.
 * @param {string} input kata mentah dari pesan
 * @returns {string} kata huruf kecil tanpa karakter di luar a–z
 */
function normalizeQuery(input) {
  return input.toLowerCase().replace(/[^a-z]/g, '').slice(0, MAX_QUERY_LENGTH);
}

/**
 * Kirim arti kata dari kamus KBBI lokal.
 * @param {import('discord.js').Message} message pesan pemicu
 * @param {string} input kata yang ditanyakan
 * @returns {Promise<import('discord.js').Message>} balasan bot
 */
async function sendKbbiDefinition(message, input) {
  const word = normalizeQuery(input);
  if (!word) {
    return message.reply(`❌ Format: \`${PREFIX}kbbi <kata>\`.`);
  }

  const definition = definitions[word];
  if (definition) {
    const embed = new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle(`📖 KBBI — ${word}`)
      .setDescription(definition)
      .setFooter({ text: 'Arti dari kamus KBBI lokal.' });
    return message.reply({ embeds: [embed] });
  }

  if (knownWords.has(word)) {
    return message.reply(`❌ Kata **${word}** ada di daftar KBBI, tapi artinya belum tersedia.`);
  }
  return message.reply(`❌ Kata **${word}** tidak ada dalam KBBI.`);
}

module.exports = { sendKbbiDefinition, normalizeQuery };
