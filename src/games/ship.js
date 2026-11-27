const { createHash } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { AttachmentBuilder, EmbedBuilder } = require('discord.js');

const TIERS = [
  { max: 19, label: 'strangers', tagline: 'just two people in the same server.' },
  { max: 39, label: 'acquaintances', tagline: 'close enough to say hi.' },
  { max: 59, label: 'friends', tagline: 'solid duo energy.' },
  { max: 79, label: 'best friends', tagline: 'partner-in-crime certified.' },
  { max: 94, label: 'as lovers', tagline: 'soft launch, hard feelings.' },
  { max: 100, label: 'meant to be', tagline: 'the universe is suspiciously loud about this one.' },
];
const SPECIAL_PAIR = new Set(['1494654418874929353', '798916044546113546']);
const AVATAR_HOST = 'cdn.discordapp.com';
const FETCH_TIMEOUT_MS = 6000;
const RENDER_TIMEOUT_MS = 5000;
const CARD_WIDTH = 960;
const CARD_HEIGHT = 420;

/**
 * Hitung skor stabil dari dua ID user Discord.
 * @param {string} idA ID user pertama
 * @param {string} idB ID user kedua
 * @returns {number} skor 0–100
 */
function calculateScore(idA, idB) {
  const strA = String(idA);
  const strB = String(idB);
  if (SPECIAL_PAIR.has(strA) && SPECIAL_PAIR.has(strB) && strA !== strB) {
    return 98;
  }
  const ids = [strA, strB].sort();
  const digest = createHash('sha256').update(ids.join(':')).digest();
  return digest.readUInt32BE(0) % 101;
}

/**
 * Ambil label dan tagline sesuai skor.
 * @param {number} score skor 0–100
 * @returns {{label: string, tagline: string}} hasil kategori
 */
function getVerdict(score) {
  return TIERS.find((tier) => score <= tier.max) ?? TIERS.at(-1);
}

/**
 * Bangun SVG kartu ship dengan dua avatar dan angka persen.
 * @param {string} leftBase64 avatar kiri dalam base64 PNG
 * @param {string} rightBase64 avatar kanan dalam base64 PNG
 * @param {number} score skor 0–100
 * @param {string} label label tier
 * @param {string} tagline kalimat pendek sesuai tier
 * @returns {string} dokumen SVG
 */
function buildCardSvg(leftBase64, rightBase64, score, label, tagline = '') {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${CARD_WIDTH}" height="${CARD_HEIGHT}" viewBox="0 0 ${CARD_WIDTH} ${CARD_HEIGHT}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#f3e7da"/>
      <stop offset="100%" stop-color="#d8bfa8"/>
    </linearGradient>
    <clipPath id="leftClip"><circle cx="195" cy="200" r="125"/></clipPath>
    <clipPath id="rightClip"><circle cx="765" cy="200" r="125"/></clipPath>
  </defs>
  <rect x="12" y="12" width="${CARD_WIDTH - 24}" height="${CARD_HEIGHT - 24}" rx="40" fill="url(#bg)" stroke="#fff8f0" stroke-width="6"/>
  <image href="data:image/png;base64,${leftBase64}" x="70" y="75" width="250" height="250" preserveAspectRatio="xMidYMid slice" clip-path="url(#leftClip)"/>
  <circle cx="195" cy="200" r="125" fill="none" stroke="#ffffff" stroke-width="10"/>
  <image href="data:image/png;base64,${rightBase64}" x="640" y="75" width="250" height="250" preserveAspectRatio="xMidYMid slice" clip-path="url(#rightClip)"/>
  <circle cx="765" cy="200" r="125" fill="none" stroke="#ffffff" stroke-width="10"/>
  <path d="M480 305 C 425 260 350 220 350 160 C 350 115 385 90 425 90 C 455 90 475 108 480 130 C 485 108 505 90 535 90 C 575 90 610 115 610 160 C 610 220 535 260 480 305 Z" fill="#ff5e8a" stroke="#ffd83d" stroke-width="9" stroke-linejoin="round"/>
  <text x="480" y="205" text-anchor="middle" font-family="DejaVu Sans, sans-serif" font-size="64" font-weight="bold" fill="#ffffff">${score}%</text>
  <text x="480" y="345" text-anchor="middle" font-family="DejaVu Sans, sans-serif" font-size="30" font-weight="bold" fill="#6b4a3a">— ${label} —</text>
  <text x="480" y="375" text-anchor="middle" font-family="DejaVu Sans, sans-serif" font-size="20" fill="#8a6150">${tagline}</text>
  <text x="480" y="402" text-anchor="middle" font-family="DejaVu Sans, sans-serif" font-size="14" fill="#a98270">hash ID · hasil tetap untuk pasangan ini</text>
</svg>`;
}

/**
 * Unduh avatar user dari CDN Discord sebagai base64 PNG.
 * @param {object} user user Discord
 * @returns {Promise<?string>} base64 atau null bila gagal
 */
async function fetchAvatarBase64(user) {
  try {
    const url = user.displayAvatarURL?.({ extension: 'png', size: 128 });
    if (!url) return null;
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || parsed.hostname !== AVATAR_HOST) return null;
    const response = await fetch(parsed.href, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (!response.ok) return null;
    return Buffer.from(await response.arrayBuffer()).toString('base64');
  } catch {
    return null;
  }
}

/**
 * Konversi SVG ke PNG memakai ImageMagick tanpa shell.
 * @param {string} svg dokumen SVG
 * @returns {?Buffer>} PNG atau null bila gagal
 */
function renderCard(svg) {
  const result = spawnSync('magick', ['-density', '96', '-quality', '85', 'svg:-', 'png:-'], {
    input: svg,
    encoding: null,
    maxBuffer: 8 * 1024 * 1024,
    timeout: RENDER_TIMEOUT_MS,
  });
  if (result.error || result.status !== 0 || !result.stdout?.length) return null;
  return result.stdout;
}

/**
 * Susun payload balasan ship: kartu PNG bila bisa, embed biasa sebagai fallback.
 * @param {object} userA user pertama
 * @param {object} userB user kedua
 * @param {object} [deps] dependency yang bisa diganti saat test
 * @returns {Promise<object>} payload Discord
 */
async function buildShipPayload(userA, userB, deps = {}) {
  const fetchAvatar = deps.fetchAvatar ?? fetchAvatarBase64;
  const render = deps.render ?? renderCard;
  const score = calculateScore(userA.id, userB.id);
  const verdict = getVerdict(score);
  const content = `<@${userA.id}> + <@${userB.id}> = **${score}%** — ${verdict.label} 💖\n${verdict.tagline}`;
  const allowedMentions = { parse: [] };

  const [left, right] = await Promise.all([fetchAvatar(userA), fetchAvatar(userB)]);
  if (left && right) {
    const png = render(buildCardSvg(left, right, score, verdict.label, verdict.tagline));
    if (png) {
      return {
        content,
        files: [new AttachmentBuilder(png, { name: 'ship.png' })],
        allowedMentions,
      };
    }
  }

  const embed = new EmbedBuilder().setColor(0xff5e8a)
    .setTitle(`💞 Ship — ${score}%`)
    .setDescription(`**${verdict.label}** — ${verdict.tagline}`)
    .addFields({
      name: '🔢 Cara hitung',
      value: `SHA-256 dari ID <@${userA.id}> dan <@${userB.id}> yang diurutkan. Urutan mention tidak mengubah skor.`,
    }, {
      name: '📊 Tier',
      value: '0–19 strangers · 20–39 acquaintances · 40–59 friends · 60–79 best friends · 80–94 as lovers · 95–100 meant to be.',
    })
    .setFooter({ text: 'Hash ID Discord · hasil tetap untuk pasangan ini · bukan penilaian nyata' })
    .setTimestamp();
  const avatarUrl = userA.displayAvatarURL?.({ size: 64 });
  if (avatarUrl) embed.setThumbnail(avatarUrl);
  return { content, embeds: [embed], allowedMentions };
}

/**
 * Ambil satu user acak dari guild, bukan bot dan bukan pembuat command.
 * @param {import('discord.js').Message} message pesan pemicu
 * @returns {Promise<{user?: object, error?: string}>} hasil pemilihan
 */
async function pickRandomUser(message) {
  const collect = (members) => Array.from(members?.values?.() ?? [])
    .filter((member) => !(member.user?.bot ?? member.bot) && member.id !== message.author.id)
    .map((member) => member.user ?? member);

  let candidates = collect(message.guild?.members?.cache);
  if (!candidates.length && typeof message.guild?.members?.fetch === 'function') {
    try {
      candidates = collect(await message.guild.members.fetch());
    } catch {
      return { error: 'intent' };
    }
  }
  if (!candidates.length) return { error: 'empty' };
  return { user: candidates[Math.floor(Math.random() * candidates.length)] };
}

/**
 * Handler command c!ship.
 * @param {import('discord.js').Message} message pesan pemicu
 * @param {object} [deps] dependency yang bisa diganti saat test
 * @returns {Promise<void>} selesai setelah balasan dikirim
 */
async function handleShip(message, deps = {}) {
  message.channel?.sendTyping?.().catch(() => null);

  const content = String(message.content ?? '').trim();
  const collection = message.mentions?.users;
  const mentioned = Array.from(collection?.values?.() ?? collection ?? []);
  const isRandom = /(?:^|\s)random(?:\s|$)/i.test(content);

  let userA;
  let userB;

  if (isRandom && mentioned.length === 0) {
    const picked = await pickRandomUser(message);
    if (picked.error === 'intent') {
      await message.reply('❌ Gagal mengambil daftar member. Aktifkan **Server Members Intent** di Developer Portal → Bot → Privileged Gateway Intents, lalu restart bot.').catch(() => null);
      return;
    }
    if (picked.error === 'empty') {
      await message.reply('❌ Tidak ada member lain di server ini untuk di-ship.').catch(() => null);
      return;
    }
    userA = message.author;
    userB = picked.user;
  } else if (mentioned.length === 1) {
    if (mentioned[0].bot || mentioned[0].id === message.author.id) {
      await message.reply('❌ Tidak bisa ship dengan bot atau diri sendiri.').catch(() => null);
      return;
    }
    userA = message.author;
    userB = mentioned[0];
  } else if (mentioned.length === 2) {
    if (mentioned.some((user) => user.bot) || mentioned[0].id === mentioned[1].id) {
      await message.reply('❌ Tag dua user yang berbeda dan bukan bot.').catch(() => null);
      return;
    }
    [userA, userB] = mentioned;
  } else {
    await message.reply('❌ Format: `c!ship @user`, `c!ship @userA @userB`, atau `c!ship random`.').catch(() => null);
    return;
  }

  const payload = await buildShipPayload(userA, userB, deps);
  await message.reply(payload).catch(() => null);
}

module.exports = {
  calculateScore,
  getVerdict,
  buildCardSvg,
  buildShipPayload,
  handleShip,
};
