// Logika murni profil pemain c!profile. Tanpa Discord, tanpa Firestore,
// supaya rumus level dan ringkasan statistik bisa dites langsung.
//
// Level dihitung dari XP total permanen:
//   level = floor(sqrt(xpTotal / 100)) + 1
// XP 0 berarti level 1. Ambang masuk level L adalah 100 * (L - 1)^2 XP,
// jadi naik level makin lama makin berat (level 2 di 100 XP, level 3 di
// 400 XP, level 4 di 900 XP, dan seterusnya). Level tidak pernah turun
// karena XP tidak pernah berkurang.

const { GAME_KEYS, GAME_LABELS } = require('./rewards');

const XP_PER_LEVEL_UNIT = 100;
const PROGRESS_BAR_SEGMENTS = 10;

function nonNegativeInt(value) {
  const number = Math.floor(Number(value));
  return Number.isFinite(number) && number > 0 ? number : 0;
}

/**
 * Hitung level dan kemajuan ke level berikutnya dari XP total.
 * @param {number} xpTotal XP permanen pemain
 * @returns {{level: number, xpTotal: number, levelStartXp: number,
 *   nextLevelXp: number, xpToNextLevel: number, progress: number,
 *   progressBar: string}} progress 0..1 menuju level berikutnya
 */
function levelForXp(xpTotal) {
  const xp = nonNegativeInt(xpTotal);
  const level = Math.floor(Math.sqrt(xp / XP_PER_LEVEL_UNIT)) + 1;
  const levelStartXp = XP_PER_LEVEL_UNIT * (level - 1) ** 2;
  const nextLevelXp = XP_PER_LEVEL_UNIT * level ** 2;
  const span = nextLevelXp - levelStartXp;
  const progress = span > 0
    ? Math.min(1, Math.max(0, (xp - levelStartXp) / span))
    : 0;
  const filled = Math.round(progress * PROGRESS_BAR_SEGMENTS);
  return {
    level,
    xpTotal: xp,
    levelStartXp,
    nextLevelXp,
    xpToNextLevel: Math.max(0, nextLevelXp - xp),
    progress,
    progressBar: '▰'.repeat(filled) + '▱'.repeat(PROGRESS_BAR_SEGMENTS - filled),
  };
}

/**
 * Win rate sebagai persen bulat. Belum pernah main berarti 0.
 * @param {number} won jumlah menang
 * @param {number} played jumlah main
 * @returns {number} persen 0..100
 */
function winRate(won, played) {
  const total = nonNegativeInt(played);
  if (total === 0) return 0;
  return Math.min(100, Math.round((nonNegativeInt(won) / total) * 100));
}

function emptyGameStats() {
  return { played: 0, won: 0, xpEarned: 0, bestScore: 0 };
}

/**
 * Normalisasi statistik per game dari data store: semua game yang dikenal
 * selalu ada, nilai selalu bilangan bulat non-negatif.
 * @param {object} [games] statistik mentah per kunci game
 * @returns {object} statistik lengkap per kunci game
 */
function normalizeGameStats(games) {
  const normalized = {};
  for (const game of GAME_KEYS) {
    const raw = games?.[game] ?? {};
    normalized[game] = {
      played: nonNegativeInt(raw.played),
      won: Math.min(nonNegativeInt(raw.won), nonNegativeInt(raw.played)),
      xpEarned: nonNegativeInt(raw.xpEarned),
      bestScore: nonNegativeInt(raw.bestScore),
    };
  }
  return normalized;
}

/**
 * Game favorit: XP terbanyak; seri diputuskan jumlah main terbanyak,
 * lalu urutan GAME_KEYS supaya hasilnya stabil. Null bila belum ada
 * game yang pernah dimainkan.
 * @param {object} games statistik hasil normalizeGameStats
 * @returns {string|null} kunci game favorit
 */
function favoriteGame(games) {
  let best = null;
  for (const game of GAME_KEYS) {
    const stats = games[game];
    if (!stats || stats.played === 0) continue;
    if (
      best === null
      || stats.xpEarned > games[best].xpEarned
      || (stats.xpEarned === games[best].xpEarned && stats.played > games[best].played)
    ) {
      best = game;
    }
  }
  return best;
}

/**
 * Ringkas data profil mentah dari store menjadi siap tampil.
 * @param {object|null} profile hasil getProfile store, null bila kosong
 * @returns {object} ringkasan profil (level, total, per game, favorit)
 */
function summarizeProfile(profile) {
  const games = normalizeGameStats(profile?.games);
  const totals = GAME_KEYS.reduce(
    (acc, game) => ({
      played: acc.played + games[game].played,
      won: acc.won + games[game].won,
    }),
    { played: 0, won: 0 },
  );
  const favorite = favoriteGame(games);
  return {
    exists: Boolean(profile?.exists),
    xpTotal: nonNegativeInt(profile?.xpTotal),
    coin: nonNegativeInt(profile?.coin),
    rank: Number.isInteger(profile?.rank) && profile.rank > 0 ? profile.rank : null,
    equippedTitle: typeof profile?.equippedTitle === 'string' && profile.equippedTitle.trim()
      ? profile.equippedTitle.trim().slice(0, 64)
      : null,
    equippedBadge: typeof profile?.equippedBadge === 'string' && profile.equippedBadge.trim()
      ? profile.equippedBadge.trim().slice(0, 64)
      : null,
    level: levelForXp(profile?.xpTotal),
    totals: { ...totals, winRate: winRate(totals.won, totals.played) },
    games: Object.fromEntries(GAME_KEYS.map((game) => [game, {
      ...games[game],
      label: GAME_LABELS[game],
      winRate: winRate(games[game].won, games[game].played),
    }])),
    favoriteGame: favorite,
    favoriteLabel: favorite ? GAME_LABELS[favorite] : null,
  };
}

module.exports = {
  levelForXp,
  winRate,
  emptyGameStats,
  normalizeGameStats,
  favoriteGame,
  summarizeProfile,
};
