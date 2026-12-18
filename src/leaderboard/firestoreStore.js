// Penyimpanan papan skor di Cloud Firestore lewat Firebase Admin SDK.
//
// Skema:
//   guilds/{guildId}/players/{userId}                 { xpTotal, coin, createdAt, updatedAt }
//   guilds/{guildId}/players/{userId}/gameStats/{game} { played, won, xpEarned, bestScore, guildId, userId, game }
//   guilds/{guildId}/gameLeaderboards/{game}/players/{userId}
//                                                       cermin xpEarned per game supaya query
//                                                       peringkat per game cukup satu indeks
//                                                       field tunggal, tanpa composite index
//   gameResults/{sessionId}_{userId}                  { guildId, userId, game, xpEarned,
//                                                       coinEarned, score, won, playedAt }
//
// gameResults adalah kunci idempotensi: hadiah satu sesi untuk satu user
// hanya ditulis sekali, dicek di dalam transaction yang sama dengan
// penambahan XP/coin/statistik.
//
// firebase-admin di-require malas (lazy) di dalam createFirestoreStore,
// jadi modul ini dan test tetap bisa dimuat tanpa paket itu terpasang dan
// tanpa kredensial. Kredensial hanya dari env, tidak pernah ditulis ke log.

const fs = require('node:fs');
const { GAME_KEYS } = require('./rewards');
const { levelForXp } = require('./profile');

const DISCORD_ID_PATTERN = /^\d{5,25}$/;
const SESSION_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
const TOP_LIMIT = 10;

function assertDiscordId(value, label) {
  if (!DISCORD_ID_PATTERN.test(String(value ?? ''))) {
    throw new Error(`${label} tidak valid`);
  }
}

function validateAwardInput({ guildId, sessionId, game, entries }) {
  assertDiscordId(guildId, 'guildId');
  if (!SESSION_ID_PATTERN.test(String(sessionId ?? ''))) throw new Error('sessionId tidak valid');
  if (!GAME_KEYS.includes(game)) throw new Error('game tidak dikenal');
  if (!Array.isArray(entries)) throw new Error('entries harus array');
  for (const entry of entries) {
    assertDiscordId(entry.userId, 'userId');
    for (const field of ['xp', 'coin', 'score']) {
      if (!Number.isInteger(entry[field]) || entry[field] < 0) {
        throw new Error(`nilai ${field} harus bilangan bulat non-negatif`);
      }
    }
  }
}

/**
 * Baca service account dari env. JSON satu baris didahulukan; bila kosong,
 * path file dipakai. Keduanya kosong berarti fitur nonaktif (null).
 * @param {NodeJS.ProcessEnv} [env] sumber env, untuk test
 * @returns {object|null} objek service account atau null
 */
function readServiceAccount(env = process.env) {
  const inline = String(env.FIREBASE_SERVICE_ACCOUNT_JSON ?? '').trim();
  if (inline) return JSON.parse(inline);
  const filePath = String(env.FIREBASE_SERVICE_ACCOUNT_PATH ?? '').trim();
  if (filePath) return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  return null;
}

/**
 * Buat store Firestore. Mengembalikan null bila kredensial env kosong,
 * supaya pemanggil bisa menonaktifkan fitur dengan anggun.
 * @param {object} [options] opsi
 * @param {NodeJS.ProcessEnv} [options.env] sumber env, untuk test
 * @param {object} [options.db] instance Firestore siap pakai, untuk test
 * @param {Function} [options.serverTimestamp] pembuat timestamp server
 * @returns {object|null} store dengan awardRewards dan getTop, atau null
 */
function createFirestoreStore(options = {}) {
  let db = options.db ?? null;
  let serverTimestamp = options.serverTimestamp ?? null;

  if (!db) {
    const serviceAccount = readServiceAccount(options.env);
    if (!serviceAccount) return null;
    // Lazy require: paket hanya dibutuhkan saat fitur benar-benar aktif.
    const admin = require('firebase-admin');
    const app = admin.apps.length
      ? admin.app()
      : admin.initializeApp({ credential: admin.credential.cert(serviceAccount) });
    db = app.firestore();
    serverTimestamp = () => admin.firestore.FieldValue.serverTimestamp();
  }
  if (!serverTimestamp) serverTimestamp = () => new Date();

  /**
   * Beri hadiah satu sesi ke semua peserta dalam satu transaction.
   * Entri yang dokumen gameResults-nya sudah ada dilewati (idempoten).
   * @param {object} input guildId, sessionId, game, entries
   * @returns {Promise<{awarded: Array<object>, skipped: string[]}>} hadiah
   *   yang benar-benar tertulis per user: {userId, xp, coin, xpTotal,
   *   coinTotal, levelBefore, levelAfter, leveledUp}; skipped berisi
   *   userId yang sesinya sudah pernah dicatat (idempoten)
   */
  async function awardRewards(input) {
    validateAwardInput(input);
    const { guildId, sessionId, game, entries } = input;
    if (entries.length === 0) return { awarded: [], skipped: [] };

    const guildRef = db.collection('guilds').doc(guildId);
    const prepared = entries.map((entry) => {
      const playerRef = guildRef.collection('players').doc(entry.userId);
      return {
        entry,
        resultRef: db.collection('gameResults').doc(`${sessionId}_${entry.userId}`),
        playerRef,
        statsRef: playerRef.collection('gameStats').doc(game),
        mirrorRef: guildRef.collection('gameLeaderboards').doc(game)
          .collection('players').doc(entry.userId),
      };
    });

    return db.runTransaction(async (tx) => {
      // Firestore mewajibkan semua read sebelum write dalam transaction.
      const snapshots = [];
      for (const item of prepared) {
        snapshots.push({
          ...item,
          resultSnap: await tx.get(item.resultRef),
          playerSnap: await tx.get(item.playerRef),
          statsSnap: await tx.get(item.statsRef),
        });
      }

      const awarded = [];
      const skipped = [];
      for (const item of snapshots) {
        const { entry } = item;
        if (item.resultSnap.exists) {
          skipped.push(entry.userId);
          continue;
        }
        const now = serverTimestamp();
        const player = item.playerSnap.exists ? item.playerSnap.data() : null;
        const stats = item.statsSnap.exists ? item.statsSnap.data() : null;
        // Invariant: XP dan coin tidak pernah negatif.
        const xpBefore = Math.max(0, Math.floor(Number(player?.xpTotal) || 0));
        const coinBefore = Math.max(0, Math.floor(Number(player?.coin) || 0));
        const xpTotal = xpBefore + entry.xp;
        const coin = coinBefore + entry.coin;
        const xpEarned = Math.max(0, (stats?.xpEarned ?? 0) + entry.xp);

        tx.set(item.resultRef, {
          guildId,
          userId: entry.userId,
          game,
          sessionId,
          xpEarned: entry.xp,
          coinEarned: entry.coin,
          score: entry.score,
          won: Boolean(entry.won),
          playedAt: now,
        });
        tx.set(item.playerRef, {
          xpTotal,
          coin,
          createdAt: player?.createdAt ?? now,
          updatedAt: now,
        }, { merge: true });
        tx.set(item.statsRef, {
          guildId,
          userId: entry.userId,
          game,
          played: (stats?.played ?? 0) + 1,
          won: (stats?.won ?? 0) + (entry.won ? 1 : 0),
          xpEarned,
          bestScore: Math.max(stats?.bestScore ?? 0, entry.score),
          updatedAt: now,
        }, { merge: true });
        tx.set(item.mirrorRef, {
          userId: entry.userId,
          xpEarned,
          updatedAt: now,
        }, { merge: true });
        const levelBefore = levelForXp(xpBefore).level;
        const levelAfter = levelForXp(xpTotal).level;
        awarded.push({
          userId: entry.userId,
          xp: entry.xp,
          coin: entry.coin,
          xpTotal,
          coinTotal: coin,
          levelBefore,
          levelAfter,
          leveledUp: levelAfter > levelBefore,
        });
      }
      return { awarded, skipped };
    });
  }

  /**
   * Ambil peringkat teratas per server: XP total, atau XP satu game.
   * @param {object} input guildId dan game (null untuk total)
   * @returns {Promise<Array<{userId: string, xp: number, coin: number|null}>>}
   */
  async function getTop({ guildId, game = null }) {
    assertDiscordId(guildId, 'guildId');
    if (game !== null && !GAME_KEYS.includes(game)) throw new Error('game tidak dikenal');
    const guildRef = db.collection('guilds').doc(guildId);
    if (game === null) {
      const snap = await guildRef.collection('players')
        .orderBy('xpTotal', 'desc').limit(TOP_LIMIT).get();
      return snap.docs.map((doc) => ({
        userId: doc.id,
        xp: doc.data().xpTotal ?? 0,
        coin: doc.data().coin ?? 0,
      }));
    }
    const snap = await guildRef.collection('gameLeaderboards').doc(game)
      .collection('players').orderBy('xpEarned', 'desc').limit(TOP_LIMIT).get();
    return snap.docs.map((doc) => ({
      userId: doc.id,
      xp: doc.data().xpEarned ?? 0,
      coin: null,
    }));
  }

  /**
   * Ambil profil satu pemain di satu server: dokumen pemain, statistik
   * per game, dan peringkat XP totalnya. Pemain yang belum punya data
   * dikembalikan sebagai profil kosong (exists false, rank null),
   * bukan error.
   * @param {object} input guildId dan userId
   * @returns {Promise<object>} data profil mentah untuk summarizeProfile
   */
  async function getProfile({ guildId, userId }) {
    assertDiscordId(guildId, 'guildId');
    assertDiscordId(userId, 'userId');
    const playersRef = db.collection('guilds').doc(guildId).collection('players');
    const playerRef = playersRef.doc(userId);
    const [playerSnap, statsSnap] = await Promise.all([
      playerRef.get(),
      playerRef.collection('gameStats').get(),
    ]);

    const games = {};
    for (const doc of statsSnap.docs) {
      if (!GAME_KEYS.includes(doc.id)) continue;
      const data = doc.data() ?? {};
      games[doc.id] = {
        played: data.played ?? 0,
        won: data.won ?? 0,
        xpEarned: data.xpEarned ?? 0,
        bestScore: data.bestScore ?? 0,
      };
    }

    if (!playerSnap.exists) {
      return {
        exists: false, xpTotal: 0, coin: 0, rank: null,
        equippedTitle: null, equippedBadge: null, games,
      };
    }

    const player = playerSnap.data() ?? {};
    const xpTotal = Math.max(0, Math.floor(Number(player.xpTotal) || 0));
    // Peringkat = jumlah pemain dengan XP lebih besar + 1. Pemain dengan
    // XP sama berbagi peringkat yang sama. Pakai count aggregation bila
    // tersedia supaya tidak membaca semua dokumen pemain.
    const aboveQuery = playersRef.where('xpTotal', '>', xpTotal);
    let above = 0;
    if (typeof aboveQuery.count === 'function') {
      const countSnap = await aboveQuery.count().get();
      above = countSnap.data().count ?? 0;
    } else {
      const aboveSnap = await aboveQuery.get();
      above = aboveSnap.size ?? aboveSnap.docs?.length ?? 0;
    }

    return {
      exists: true,
      xpTotal,
      coin: Math.max(0, Math.floor(Number(player.coin) || 0)),
      rank: above + 1,
      // Tempat gelar/badge dari shop nanti (issue #5); belum ada yang
      // menulis field ini, jadi biasanya null.
      equippedTitle: typeof player.equippedTitle === 'string' ? player.equippedTitle : null,
      equippedBadge: typeof player.equippedBadge === 'string' ? player.equippedBadge : null,
      games,
    };
  }

  return { awardRewards, getTop, getProfile };
}

module.exports = { createFirestoreStore, readServiceAccount, validateAwardInput, TOP_LIMIT };
