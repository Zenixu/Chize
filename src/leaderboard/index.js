// Layanan papan skor: penghubung game dan perintah c!top ke Firestore.
//
// Bila kredensial Firebase di env kosong, layanan nonaktif dengan anggun:
// game tetap jalan normal dan c!top membalas santai. Kegagalan Firestore
// tidak pernah menggagalkan akhir game dan tidak membocorkan detail
// internal ke user; log hanya ringkasan error tanpa kredensial.

const { EmbedBuilder } = require('discord.js');
const { PREFIX } = require('../config');
const { createFirestoreStore } = require('./firestoreStore');
const { GAME_LABELS, parseTopArg, formatRewardAnnouncement } = require('./rewards');
const { summarizeProfile } = require('./profile');
const { defaultListeningStore, formatListenTime } = require('../music/listening');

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
 * @returns {Promise<object|null>} {awarded, skipped} dari store, atau
 *   null bila nonaktif/gagal; awarded berisi hadiah yang benar-benar
 *   tertulis (xp, coin, total terbaru, naik level) untuk diumumkan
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
      `formatnya \`${PREFIX}top\` atau \`${PREFIX}top music|sk|trivia|tk|ta\` ya`,
    ).catch(() => null);
    return true;
  }

  if (parsed.music) {
    const musicStore = injectedStore?.getMusicTop ? injectedStore : defaultListeningStore;
    if (!musicStore.enabled && !injectedStore?.getMusicTop) {
      await message.reply('papan skornya belum aktif, sabar ya, lagi disiapin').catch(() => null);
      return true;
    }
    try {
      const rows = await musicStore.getMusicTop({ guildId: message.guild.id });
      const description = rows.length
        ? rows.map((row, index) => `${index + 1}. <@${row.userId}> — **${formatListenTime(row.listenMs)}**`).join('\n')
        : 'No listening time recorded yet. Play some music with Chize in voice and it will show up here.';
      const embed = new EmbedBuilder()
        .setColor(0x5865f2)
        .setTitle('🎵 Music Leaderboard')
        .setDescription(description)
        .setFooter({
          text: 'Listening time in this server • Counted only while a track is playing and you are in voice with Chize',
        });
      await message.reply({ embeds: [embed], allowedMentions: { parse: [] } }).catch(() => null);
    } catch (error) {
      console.error('Gagal membaca papan skor musik:', error.code ?? error.name ?? 'Error');
      await message.reply('papan skornya lagi nggak bisa dibuka, coba lagi nanti ya').catch(() => null);
    }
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
      : 'belum ada yang tercatat, main minigame dulu gih, menang dapat XP & coin dan hadiahnya tampil di akhir game';
    const embed = new EmbedBuilder()
      .setColor(0xffd700)
      .setTitle(title)
      .setDescription(description)
      .setFooter({
        text: parsed.game
          ? `XP khusus ${GAME_LABELS[parsed.game]} di server ini • XP & coin dari main minigame, hadiahnya tampil di akhir game`
          : `XP total semua game di server ini • ${PREFIX}top music|sk|trivia|tk|ta buat per kategori • XP & coin dari main minigame`,
      });
    await message.reply({ embeds: [embed], allowedMentions: { parse: [] } }).catch(() => null);
  } catch (error) {
    console.error('Gagal membaca papan skor:', error.code ?? error.name ?? 'Error');
    await message.reply('papan skornya lagi nggak bisa dibuka, coba lagi nanti ya').catch(() => null);
  }
  return true;
}

const MENTION_PATTERN = /^<@!?(\d{5,25})>$/;

/**
 * Tangani perintah c!profile dan c!profile @user.
 * @param {import('discord.js').Message} message pesan pemicu
 * @param {string} rawArg argumen setelah c!profile
 * @param {object} [injectedStore] store pengganti untuk test
 * @returns {Promise<boolean>} true bila perintah ditangani
 */
async function handleProfileCommand(message, rawArg, injectedStore = undefined) {
  const arg = String(rawArg ?? '').trim();
  let target = message.author;
  let displayName = message.member?.displayName
    ?? message.author.globalName
    ?? message.author.username;

  if (arg) {
    const match = MENTION_PATTERN.exec(arg);
    if (!match) {
      await message.reply(
        `formatnya \`${PREFIX}profile\` atau \`${PREFIX}profile @user\` ya`,
      ).catch(() => null);
      return true;
    }
    target = message.mentions?.users?.first?.() ?? null;
    if (!target || target.id !== match[1]) {
      // Mention tidak ter-resolve (mis. user sudah keluar server).
      try {
        target = await message.client.users.fetch(match[1]);
      } catch {
        target = null;
      }
    }
    if (!target) {
      await message.reply('usernya nggak ketemu, coba mention yang bener ya').catch(() => null);
      return true;
    }
    const member = message.mentions?.members?.first?.();
    displayName = (member && member.id === target.id ? member.displayName : null)
      ?? target.globalName
      ?? target.username;
  }

  if (target.bot) {
    await message.reply('bot nggak punya profil, dia kan nggak ikut main').catch(() => null);
    return true;
  }

  const activeStore = injectedStore === undefined ? getStore() : injectedStore;
  if (!activeStore) {
    await message.reply('papan skornya belum aktif, sabar ya, lagi disiapin').catch(() => null);
    return true;
  }

  try {
    const profile = summarizeProfile(
      await activeStore.getProfile({ guildId: message.guild.id, userId: target.id }),
    );
    const { level, totals } = profile;
    const descriptionParts = [];
    if (profile.equippedTitle || profile.equippedBadge) {
      descriptionParts.push(
        [profile.equippedBadge, profile.equippedTitle].filter(Boolean).join(' '),
      );
    }
    if (!profile.exists || totals.played === 0) {
      descriptionParts.push('belum pernah main game kompetitif di server ini, yuk mulai biar profilnya keisi');
    }

    const embed = new EmbedBuilder()
      .setColor(0xffd700)
      .setTitle(`👤 ${displayName}`)
      .setDescription(descriptionParts.join('\n') || null)
      .addFields(
        {
          name: `Level ${level.level}`,
          value: `${level.progressBar} ${Math.round(level.progress * 100)}%\n`
            + `${level.xpTotal} / ${level.nextLevelXp} XP • kurang ${level.xpToNextLevel} XP lagi`,
        },
        { name: 'Coin', value: `🪙 **${profile.coin}**`, inline: true },
        {
          name: 'Peringkat',
          value: profile.rank ? `**#${profile.rank}**` : 'belum berperingkat',
          inline: true,
        },
        { name: 'Total main', value: `**${totals.played}**`, inline: true },
      );
    const avatarUrl = target.displayAvatarURL?.();
    if (avatarUrl) embed.setThumbnail(avatarUrl);
    await message.reply({ embeds: [embed], allowedMentions: { parse: [] } }).catch(() => null);
  } catch (error) {
    console.error('Gagal membaca profil pemain:', error.code ?? error.name ?? 'Error');
    await message.reply('profilnya lagi nggak bisa dibuka, coba lagi nanti ya').catch(() => null);
  }
  return true;
}

module.exports = {
  awardGameRewards, handleTopCommand, handleProfileCommand, formatRewardAnnouncement,
};
