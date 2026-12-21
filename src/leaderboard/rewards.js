// Logika murni bobot XP/coin papan skor. Tanpa Discord, tanpa Firestore,
// supaya bisa dites langsung. Semua fungsi mengembalikan daftar entri hadiah:
// { userId, xp, coin, score, won } untuk pemain manusia saja.
//
// XP bersifat permanen dan jadi dasar c!top. Coin terpisah untuk shop nanti.
// Skor mentah tiap game tidak dijumlah langsung karena skalanya beda-beda.

const { randomBytes } = require('node:crypto');
const { LEADERBOARD } = require('../config');

const GAME_KEYS = Object.freeze(['sk', 'trivia', 'tk', 'ta']);
const GAME_LABELS = Object.freeze({
  sk: 'Sambung Kata',
  trivia: 'Trivia',
  tk: 'Tebak Karakter',
  ta: 'Tebak Angka',
});

/**
 * ID sesi unik per sesi game; dipakai sebagai kunci idempotensi hadiah.
 * @param {string} guildId ID guild Discord
 * @param {string} game kunci game (sk/trivia/tk/ta)
 * @param {number} [now] waktu mulai sesi dalam ms
 * @returns {string} sessionId aman untuk ID dokumen Firestore
 */
function createSessionId(guildId, game, now = Date.now()) {
  return `${guildId}_${game}_${now.toString(36)}_${randomBytes(4).toString('hex')}`;
}

function nonNegativeInt(value) {
  const number = Math.floor(Number(value));
  return Number.isFinite(number) && number > 0 ? number : 0;
}

/**
 * Hadiah sambung kata. Pemenang 50 XP + 30 coin; peserta lain XP dari
 * poin akhir dibagi 10. Menang melawan bot XP dan coin pemenang separuh,
 * supaya farming lawan bot tidak semenguntungkan lawan manusia.
 * @param {object} input hasil akhir sesi
 * @param {string[]} input.playerIds semua peserta manusia sejak game mulai
 * @param {Record<string, number>} input.points poin akhir per pemain
 * @param {string} input.winnerId ID pemenang ('bot' bila bot yang menang)
 * @param {boolean} input.botEnabled apakah sesi melawan bot
 * @param {boolean} input.completed false bila game dibatalkan/dihentikan paksa
 * @returns {Array<object>} entri hadiah per pemain manusia
 */
function sambungKataRewards({ playerIds, points, winnerId, botEnabled, completed }) {
  if (!completed) return [];
  const cfg = LEADERBOARD.SAMBUNG_KATA;
  return [...new Set(playerIds)].map((userId) => {
    const score = nonNegativeInt(points?.[userId]);
    const won = userId === winnerId;
    if (!won) {
      return { userId, xp: Math.floor(score / cfg.PARTICIPANT_POINT_DIVISOR), coin: 0, score, won: false };
    }
    const factor = botEnabled ? cfg.BOT_WIN_FACTOR : 1;
    return {
      userId,
      xp: Math.floor(cfg.WINNER_XP * factor),
      coin: Math.floor(cfg.WINNER_COIN * factor),
      score,
      won: true,
    };
  });
}

/**
 * Hadiah trivia. Skor kecepatan mentah per jawaban benar adalah 15/10/5
 * (scoreForElapsed). XP diskalakan 2/3 dari total skor mentah sesi, jadi
 * jawaban cepat bernilai 10 XP, sedang 7 XP, lambat 3 XP; sesi 5 ronde
 * maksimal sekitar 50 XP, sekelas kemenangan sambung kata. Juara sesi
 * (termasuk seri di posisi teratas, skor di atas 0) dapat bonus XP + coin.
 * @param {object} input hasil akhir sesi
 * @param {string[]} input.playerIds peserta yang pernah menjawab
 * @param {Map<string, number>} input.scores skor mentah per pemain
 * @param {boolean} input.completed false bila sesi dihentikan paksa
 * @returns {Array<object>} entri hadiah per pemain
 */
function triviaRewards({ playerIds, scores, completed }) {
  if (!completed) return [];
  const cfg = LEADERBOARD.TRIVIA;
  const ids = [...new Set([...playerIds, ...scores.keys()])];
  const topScore = Math.max(0, ...ids.map((id) => nonNegativeInt(scores.get(id))));
  return ids.map((userId) => {
    const score = nonNegativeInt(scores.get(userId));
    const won = score > 0 && score === topScore;
    return {
      userId,
      xp: Math.round(score * cfg.XP_SCALE) + (won ? cfg.CHAMPION_BONUS_XP : 0),
      coin: won ? cfg.CHAMPION_COIN : 0,
      score,
      won,
    };
  });
}

/**
 * Hadiah tebak karakter: 10 XP per jawaban benar. Juara sesi (termasuk
 * seri di posisi teratas, minimal 1 benar) dapat bonus 20 XP + 20 coin.
 * @param {object} input hasil akhir sesi
 * @param {string[]} input.playerIds peserta yang pernah menjawab
 * @param {Map<string, number>} input.scores jumlah jawaban benar per pemain
 * @param {boolean} input.completed false bila sesi dihentikan paksa
 * @returns {Array<object>} entri hadiah per pemain
 */
function tebakKarakterRewards({ playerIds, scores, completed }) {
  if (!completed) return [];
  const cfg = LEADERBOARD.TEBAK_KARAKTER;
  const ids = [...new Set([...playerIds, ...scores.keys()])];
  const topScore = Math.max(0, ...ids.map((id) => nonNegativeInt(scores.get(id))));
  return ids.map((userId) => {
    const score = nonNegativeInt(scores.get(userId));
    const won = score > 0 && score === topScore;
    return {
      userId,
      xp: score * cfg.XP_PER_CORRECT + (won ? cfg.CHAMPION_BONUS_XP : 0),
      coin: won ? cfg.CHAMPION_COIN : 0,
      score,
      won,
    };
  });
}

/**
 * Hadiah tebak angka: pemenang 30 XP + bonus kecepatan. Bonus penuh 20 XP
 * bila selesai dalam 3 tebakan, lalu berkurang 2 XP per tebakan tambahan
 * sampai 0. Coin pemenang 20 + separuh bonus XP (dibulatkan ke bawah).
 * Peserta lain tercatat main tanpa XP/coin. Skor statistik pemenang adalah
 * 51 - jumlah tebakan (minimal 1) supaya bestScore tetap "makin besar
 * makin baik" seperti game lain.
 * @param {object} input hasil akhir sesi
 * @param {string[]} input.playerIds peserta sesi
 * @param {string} input.winnerId ID pemenang
 * @param {number} input.guesses total tebakan sampai jawaban benar
 * @param {boolean} input.completed false bila sesi dihentikan paksa
 * @returns {Array<object>} entri hadiah per pemain
 */
function tebakAngkaRewards({ playerIds, winnerId, guesses, completed }) {
  if (!completed) return [];
  const cfg = LEADERBOARD.TEBAK_ANGKA;
  const totalGuesses = Math.max(1, nonNegativeInt(guesses));
  const bonusXp = Math.max(
    0,
    cfg.MAX_SPEED_BONUS_XP - Math.max(0, totalGuesses - cfg.FULL_BONUS_MAX_GUESSES) * cfg.BONUS_DECAY_PER_GUESS,
  );
  return [...new Set(playerIds)].map((userId) => {
    const won = userId === winnerId;
    return {
      userId,
      xp: won ? cfg.WINNER_XP + bonusXp : 0,
      coin: won ? cfg.WINNER_COIN + Math.floor(bonusXp / 2) : 0,
      score: won ? Math.max(1, 51 - totalGuesses) : 0,
      won,
    };
  });
}

/**
 * Parse argumen c!top. Kosong berarti peringkat XP total; selain itu hanya
 * kunci game yang dikenal yang diterima.
 * @param {string} raw argumen setelah perintah c!top
 * @returns {{ok: boolean, game: string|null}} game null untuk total
 */
function parseTopArg(raw) {
  const arg = String(raw ?? '').trim().toLowerCase();
  if (!arg || arg === 'total') return { ok: true, game: null, music: false };
  if (arg === 'music') return { ok: true, game: null, music: true };
  if (GAME_KEYS.includes(arg)) return { ok: true, game: arg, music: false };
  return { ok: false, game: null, music: false };
}

/**
 * Baris info hadiah singkat untuk lobby/setup tiap game kompetitif,
 * supaya pemain tahu hadiahnya sebelum main. Angka diambil dari config
 * LEADERBOARD supaya tidak drift dari bobot sebenarnya.
 * @param {string} game kunci game (sk/trivia/tk/ta)
 * @returns {string} satu baris info hadiah, kosong bila game tidak dikenal
 */
function rewardInfoText(game) {
  const cfg = LEADERBOARD;
  switch (game) {
    case 'sk':
      return `🎁 Hadiah: pemenang +${cfg.SAMBUNG_KATA.WINNER_XP} XP & +${cfg.SAMBUNG_KATA.WINNER_COIN} coin`
        + ` (lawan bot separuh), peserta lain XP dari poin akhir ÷${cfg.SAMBUNG_KATA.PARTICIPANT_POINT_DIVISOR}.`
        + ' Hadiahnya tampil di akhir game.';
    case 'trivia':
      return '🎁 Hadiah: jawaban benar +3–10 XP tergantung kecepatan,'
        + ` juara sesi bonus +${cfg.TRIVIA.CHAMPION_BONUS_XP} XP & +${cfg.TRIVIA.CHAMPION_COIN} coin.`
        + ' Hadiahnya tampil di akhir game.';
    case 'tk':
      return `🎁 Hadiah: +${cfg.TEBAK_KARAKTER.XP_PER_CORRECT} XP per jawaban benar,`
        + ` juara sesi bonus +${cfg.TEBAK_KARAKTER.CHAMPION_BONUS_XP} XP & +${cfg.TEBAK_KARAKTER.CHAMPION_COIN} coin.`
        + ' Hadiahnya tampil di akhir game.';
    case 'ta': {
      const maxXp = cfg.TEBAK_ANGKA.WINNER_XP + cfg.TEBAK_ANGKA.MAX_SPEED_BONUS_XP;
      const maxCoin = cfg.TEBAK_ANGKA.WINNER_COIN + Math.floor(cfg.TEBAK_ANGKA.MAX_SPEED_BONUS_XP / 2);
      return `🎁 Hadiah: pemenang +${cfg.TEBAK_ANGKA.WINNER_XP}–${maxXp} XP & +${cfg.TEBAK_ANGKA.WINNER_COIN}–${maxCoin} coin,`
        + ' makin sedikit tebakan makin besar. Hadiahnya tampil di akhir game.';
    }
    default:
      return '';
  }
}

/**
 * Blok pengumuman hadiah akhir game dari hasil award yang benar-benar
 * tertulis. Pemain 0 XP dan 0 coin tidak ditampilkan; bila tidak ada
 * yang dapat apa-apa (atau award kosong/null), hasilnya string kosong
 * supaya game tidak mengumumkan hadiah palsu.
 * @param {Array<object>|null} awarded daftar {userId, xp, coin, xpTotal,
 *   coinTotal, leveledUp, levelAfter} dari awardGameRewards
 * @returns {string} blok teks siap ditempel ke pesan akhir game
 */
function formatRewardAnnouncement(awarded) {
  if (!Array.isArray(awarded)) return '';
  const rows = awarded
    .filter((row) => row && /^\d{5,25}$/.test(String(row.userId ?? ''))
      && (nonNegativeInt(row.xp) > 0 || nonNegativeInt(row.coin) > 0))
    .sort((a, b) => nonNegativeInt(b.xp) - nonNegativeInt(a.xp)
      || nonNegativeInt(b.coin) - nonNegativeInt(a.coin));
  if (!rows.length) return '';
  const lines = rows.map((row) => {
    const xp = nonNegativeInt(row.xp);
    const coin = nonNegativeInt(row.coin);
    const gains = [xp > 0 ? `+${xp} XP` : null, coin > 0 ? `+${coin} coin` : null]
      .filter(Boolean).join(' • ');
    const totals = Number.isInteger(row.xpTotal) && Number.isInteger(row.coinTotal)
      ? ` (total ${row.xpTotal} XP • 🪙 ${row.coinTotal})`
      : '';
    const levelUp = row.leveledUp && Number.isInteger(row.levelAfter)
      ? ` 🎉 naik ke level ${row.levelAfter}!`
      : '';
    return `<@${row.userId}> ${gains}${totals}${levelUp}`;
  });
  return ['🎁 Hadiah game ini:', ...lines].join('\n');
}

module.exports = {
  GAME_KEYS,
  GAME_LABELS,
  createSessionId,
  sambungKataRewards,
  triviaRewards,
  tebakKarakterRewards,
  tebakAngkaRewards,
  parseTopArg,
  rewardInfoText,
  formatRewardAnnouncement,
};
