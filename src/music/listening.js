// Statistik waktu dengar musik untuk leaderboard c!top music (embed).
//
// Yang dicatat (mulai dari nol sejak fitur ini hidup, tanpa XP/coin):
//   musicStats/{guildId}/members/{userId}
//     { userId, guildId, listenMs, updatedAt }        peringkat server
//   musicStats/{guildId}/members/{userId}/friends/{friendId}
//     { friendId, listenMs, updatedAt }               dengar bareng siapa
//   musicStats/{guildId}/members/{userId}/tracks/{trackKey}
//     { title, author, uri, listenMs, updatedAt }     lagu teratas user
//   users/{userId}/musicServers/{guildId}
//     { guildId, listenMs, updatedAt }                cermin per user
// Data per server/teman/track disiapkan untuk c!profile nanti (Top
// Servers/Top Friends/Top Tracks); profil belum diubah sekarang.
//
// Aturan hitung: hanya saat lagu benar-benar diputar (tidak pause),
// hanya manusia di voice channel yang sama dengan Chize dan tidak
// deafened. Sampling tiap 15 detik di memori, flush ke Firestore tiap
// 60 detik atau saat lagu berhenti/ganti, memakai increment dalam satu
// batch. Segmen dibatasi 45 detik supaya box yang suspend lalu bangun
// tidak menghitung waktu tidur sebagai waktu dengar.

const crypto = require('node:crypto');
const { getFirestore, increment } = require('../firestore');

const SAMPLE_MS = 15000;
const FLUSH_MS = 60000;
const MAX_SEGMENT_MS = 45000;
const TOP_LIMIT = 10;
const DISCORD_ID_PATTERN = /^\d{5,25}$/;

/**
 * Kunci dokumen stabil untuk satu track.
 * @param {?object} track track Lavalink
 * @returns {string} hash pendek dari uri atau judul+author
 */
function listeningTrackKey(track) {
  const info = track?.info ?? {};
  const basis = typeof info.uri === 'string' && info.uri
    ? info.uri
    : `${String(info.title ?? '').toLowerCase()}|${String(info.author ?? '').toLowerCase()}`;
  return crypto.createHash('sha1').update(basis).digest('hex').slice(0, 32);
}

/**
 * Format waktu dengar: 1w 4d / 6d 12h / 23h 17m / 17m / 45s.
 * @param {number} milliseconds total waktu dengar
 * @returns {string} format ringkas
 */
function formatListenTime(milliseconds) {
  const totalSeconds = Math.max(0, Math.floor((Number(milliseconds) || 0) / 1000));
  const weeks = Math.floor(totalSeconds / (7 * 24 * 3600));
  const days = Math.floor((totalSeconds % (7 * 24 * 3600)) / (24 * 3600));
  const hours = Math.floor((totalSeconds % (24 * 3600)) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (weeks > 0) return days > 0 ? `${weeks}w ${days}d` : `${weeks}w`;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m`;
  return `${seconds}s`;
}

/**
 * Buat store statistik dengar Firestore.
 * @param {object} [options] opsi
 * @param {object} [options.db] instance Firestore, untuk test
 * @param {NodeJS.ProcessEnv} [options.env] sumber env, untuk test
 * @param {Function} [options.incrementFn] pembuat increment, untuk test
 * @param {Function} [options.now] jam, untuk test
 * @returns {object} { enabled, recordListening, getMusicTop }
 */
function createListeningStore(options = {}) {
  const now = options.now ?? Date.now;
  const incrementFn = options.incrementFn ?? increment;
  let db = options.db ?? null;
  let resolved = Boolean(options.db);

  function getDb() {
    if (!resolved) {
      resolved = true;
      db = getFirestore(options.env);
    }
    return db;
  }

  /**
   * Tulis akumulasi waktu dengar satu guild dalam satu batch.
   * @param {string} guildId ID guild
   * @param {Array<object>} entries {userId, ms, friendIds, track}
   * @returns {Promise<boolean>} true bila tertulis
   */
  async function recordListening(guildId, entries) {
    const firestore = getDb();
    if (!firestore || !DISCORD_ID_PATTERN.test(String(guildId))) return false;
    const valid = (entries ?? []).filter((entry) => entry
      && DISCORD_ID_PATTERN.test(String(entry.userId))
      && Number(entry.ms) > 0);
    if (!valid.length) return true;
    try {
      const batch = firestore.batch();
      const guildRef = firestore.collection('musicStats').doc(String(guildId));
      for (const entry of valid) {
        const ms = Math.round(entry.ms);
        const memberRef = guildRef.collection('members').doc(String(entry.userId));
        batch.set(memberRef, {
          userId: String(entry.userId),
          guildId: String(guildId),
          listenMs: incrementFn(ms),
          updatedAt: now(),
        }, { merge: true });
        batch.set(
          firestore.collection('users').doc(String(entry.userId))
            .collection('musicServers').doc(String(guildId)),
          { guildId: String(guildId), listenMs: incrementFn(ms), updatedAt: now() },
          { merge: true },
        );
        for (const friendId of entry.friendIds ?? []) {
          if (!DISCORD_ID_PATTERN.test(String(friendId)) || String(friendId) === String(entry.userId)) continue;
          batch.set(memberRef.collection('friends').doc(String(friendId)), {
            friendId: String(friendId),
            listenMs: incrementFn(ms),
            updatedAt: now(),
          }, { merge: true });
        }
        if (entry.track?.key) {
          batch.set(memberRef.collection('tracks').doc(entry.track.key), {
            title: String(entry.track.title ?? 'Unknown track').slice(0, 200),
            author: String(entry.track.author ?? '-').slice(0, 200),
            uri: typeof entry.track.uri === 'string' ? entry.track.uri : null,
            listenMs: incrementFn(ms),
            updatedAt: now(),
          }, { merge: true });
        }
      }
      await batch.commit();
      return true;
    } catch (error) {
      console.error('Statistik dengar gagal ditulis:', error.code ?? error.name ?? 'Error');
      return false;
    }
  }

  /**
   * Peringkat waktu dengar satu server.
   * @param {object} input guildId
   * @returns {Promise<Array<{userId: string, listenMs: number}>>} peringkat
   */
  async function getMusicTop({ guildId }) {
    const firestore = getDb();
    if (!firestore) return [];
    const snap = await firestore.collection('musicStats').doc(String(guildId))
      .collection('members').orderBy('listenMs', 'desc').limit(TOP_LIMIT).get();
    return snap.docs.map((doc) => ({
      userId: doc.id,
      listenMs: Math.max(0, Number(doc.data()?.listenMs) || 0),
    }));
  }

  return {
    get enabled() { return Boolean(getDb()); },
    recordListening,
    getMusicTop,
  };
}

/**
 * Pelacak akumulasi waktu dengar per guild (di memori, flush berkala).
 * Pemanggil memberi snapshot tiap sample: {playing, track, listenerIds}.
 * @param {object} [options] opsi
 * @param {object} [options.store] store statistik (default Firestore)
 * @param {Function} [options.now] jam, untuk test
 * @param {number} [options.flushMs] jeda flush minimum
 * @returns {object} { sample, flushGuild, flushAll }
 */
function createListeningTracker(options = {}) {
  const store = options.store ?? createListeningStore();
  const now = options.now ?? Date.now;
  const flushMs = options.flushMs ?? FLUSH_MS;
  // guildId -> { lastAt, lastFlushAt, pending: Map<key, entry> }
  const guilds = new Map();

  function guildState(guildId) {
    if (!guilds.has(guildId)) {
      guilds.set(guildId, { lastAt: null, lastFlushAt: now(), pending: new Map() });
    }
    return guilds.get(guildId);
  }

  /**
   * Flush akumulasi satu guild ke store sekarang.
   * @param {string} guildId ID guild
   * @returns {Promise<void>} selesai setelah flush dicoba
   */
  async function flushGuild(guildId) {
    const state = guilds.get(guildId);
    if (!state || !state.pending.size) return;
    const entries = [...state.pending.values()];
    state.pending.clear();
    state.lastFlushAt = now();
    await store.recordListening(guildId, entries).catch(() => null);
  }

  /**
   * Catat satu sample. Segmen sejak sample sebelumnya diatribusikan ke
   * track dan pendengar snapshot ini; pause/kosong tidak dihitung.
   * @param {string} guildId ID guild
   * @param {object} snapshot {playing, track, listenerIds}
   * @returns {Promise<void>} selesai (flush bila sudah waktunya)
   */
  async function sample(guildId, snapshot) {
    const state = guildState(guildId);
    const at = now();
    const elapsed = state.lastAt === null ? 0 : Math.min(at - state.lastAt, MAX_SEGMENT_MS);
    state.lastAt = at;
    const listenerIds = [...new Set(snapshot?.listenerIds ?? [])]
      .filter((id) => DISCORD_ID_PATTERN.test(String(id)));
    if (snapshot?.playing && snapshot.track && elapsed > 0 && listenerIds.length) {
      const track = {
        key: listeningTrackKey(snapshot.track),
        title: snapshot.track.info?.title ?? 'Unknown track',
        author: snapshot.track.info?.author ?? '-',
        uri: snapshot.track.info?.uri ?? null,
      };
      for (const userId of listenerIds) {
        const key = `${userId}|${track.key}|${listenerIds.filter((id) => id !== userId).sort().join(',')}`;
        const existing = state.pending.get(key);
        if (existing) {
          existing.ms += elapsed;
        } else {
          state.pending.set(key, {
            userId,
            ms: elapsed,
            friendIds: listenerIds.filter((id) => id !== userId),
            track,
          });
        }
      }
    }
    if (state.pending.size && at - state.lastFlushAt >= flushMs) {
      await flushGuild(guildId);
    }
  }

  /**
   * Flush semua guild (dipanggil saat shutdown/rotasi).
   * @returns {Promise<void>} selesai setelah semua flush dicoba
   */
  async function flushAll() {
    await Promise.all([...guilds.keys()].map((guildId) => flushGuild(guildId)));
  }

  return { sample, flushGuild, flushAll };
}

const defaultListeningStore = createListeningStore();
const defaultListeningTracker = createListeningTracker({ store: defaultListeningStore });

module.exports = {
  SAMPLE_MS,
  FLUSH_MS,
  MAX_SEGMENT_MS,
  listeningTrackKey,
  formatListenTime,
  createListeningStore,
  createListeningTracker,
  defaultListeningStore,
  defaultListeningTracker,
};
