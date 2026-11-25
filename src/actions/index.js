const {
  ACTION_ENDPOINTS,
  fetchActionGif,
  buildActionPayload,
} = require('./nekos');

const ACTION_NAMES = [...ACTION_ENDPOINTS.keys()];

/**
 * Balas pesan lalu hapus setelah jeda singkat.
 * @param {import('discord.js').Message} message pesan pemicu
 * @param {string} content isi balasan
 * @returns {Promise<void>} selesai setelah balasan dikirim
 */
async function replyTemporary(message, content) {
  const reply = await message.reply(content).catch(() => null);
  if (!reply?.delete) return;
  const timer = setTimeout(() => reply.delete().catch(() => null), 5000);
  timer.unref?.();
}

/**
 * Cek target action: harus user lain, bukan bot.
 * @param {object} target user yang dituju
 * @param {string} authorId ID pengirim
 * @returns {?string} pesan error atau null bila valid
 */
function validateActionTarget(target, authorId) {
  if (!target) return '❌ Tag user dulu.';
  if (target.id === authorId) return '❌ Tidak bisa pakai action ke diri sendiri.';
  if (target.bot) return '❌ Tidak bisa pakai action ke bot.';
  return null;
}

/**
 * Proses command action seperti c!hug @user.
 * @param {import('discord.js').Message} message pesan pemicu
 * @param {string} action nama action
 * @returns {Promise<void>} selesai setelah GIF dikirim atau error dibalas
 */
async function handleAction(message, action) {
  if (!ACTION_ENDPOINTS.has(action)) {
    await replyTemporary(message, '❌ Action tidak dikenal.');
    return;
  }

  const target = message.mentions.users.first();
  const targetError = validateActionTarget(target, message.author.id);
  if (targetError) {
    await replyTemporary(message, targetError);
    return;
  }

  let gifUrl;
  try {
    gifUrl = await fetchActionGif(action);
  } catch (error) {
    console.error('Action GIF:', error.message);
    await replyTemporary(message, '❌ Gagal mengambil GIF. Coba lagi sebentar.');
    return;
  }

  await message.reply(buildActionPayload({
    action,
    authorId: message.author.id,
    targetId: target.id,
    gifUrl,
  }));
}

module.exports = { ACTION_NAMES, handleAction, validateActionTarget };
