// Persistensi antrean musik ke Firestore supaya rotasi box Instabox /
// restart bot tidak menghilangkan antrean.
//
// Skema: musicQueues/{guildId}
//   { current, tracks[], history[] (maks 10), sessionOwnerId, volume,
//     loopMode, autoplay, channelId, voiceChannelId, updatedAt }
// Track disimpan sebagai { encoded, info: { title, author, length,
// artworkUrl, sourceName, requester, uri } } — cukup untuk diputar ulang
// di Lavalink box lain lewat encoded string yang sama.
//
// Aman bila Firebase tidak terkonfigurasi/gagal: semua operasi
// fire-and-forget dengan catch, error di-log terbatas, playback tidak
// pernah diblokir. Kredensial dari env yang sama dengan leaderboard
// (FIREBASE_SERVICE_ACCOUNT_JSON / FIREBASE_SERVICE_ACCOUNT_PATH).

const fs = require('node:fs');
const { MUSIC_QUEUE_LIMIT } = require('../config');
const runtime = require('./runtime');

const COLLECTION = 'musicQueues';
// 24 jam: jeda semalam (bot rotasi/mati, lanjut besok pagi) antrean
// tetap bisa dipulihkan; lebih lama dari itu dianggap sesi lama.
const SNAPSHOT_TTL_MS = 24 * 60 * 60 * 1000;
const DEBOUNCE_MS = 2000;
const HISTORY_LIMIT = 10;
const RESTORE_TIMEOUT_MS = 3000;

/**
 * Serialisasi satu track Lavalink jadi bentuk simpan Firestore.
 * @param {?object} track track dari Lavalink
 * @returns {?object} track terserialisasi atau null bila tidak valid
 */
function serializeTrack(track) {
  if (!track?.encoded || typeof track.encoded !== 'string') return null;
  const info = track.info ?? {};
  return {
    encoded: track.encoded,
    info: {
      title: String(info.title ?? 'Unknown track'),
      author: String(info.author ?? '-'),
      length: Number(info.length) || 0,
      artworkUrl: info.artworkUrl ?? null,
      sourceName: info.sourceName ?? 'unknown',
      requester: info.requester ?? null,
      uri: info.uri ?? null,
    },
  };
}

/**
 * Kembalikan track tersimpan jadi bentuk yang dipakai antrean.
 * @param {?object} data track dari Firestore
 * @returns {?object} track atau null bila tidak valid
 */
function deserializeTrack(data) {
  if (!data?.encoded || typeof data.encoded !== 'string') return null;
  const info = data.info ?? {};
  return {
    encoded: data.encoded,
    info: {
      title: String(info.title ?? 'Unknown track'),
      author: String(info.author ?? '-'),
      length: Number(info.length) || 0,
      artworkUrl: info.artworkUrl ?? null,
      sourceName: info.sourceName ?? 'unknown',
      requester: info.requester ?? null,
      uri: info.uri ?? null,
    },
  };
}

/**
 * Buat snapshot antrean satu guild dari state musik.
 * @param {object} state state guild
 * @param {number} [now] waktu sekarang ms, untuk test
 * @returns {object} snapshot siap simpan
 */
function serializeQueue(state, now = Date.now()) {
  return {
    current: serializeTrack(state.queue.current),
    tracks: state.queue.tracks
      .slice(0, MUSIC_QUEUE_LIMIT)
      .map(serializeTrack)
      .filter(Boolean),
    history: state.queue.history
      .slice(-HISTORY_LIMIT)
      .map(serializeTrack)
      .filter(Boolean),
    sessionOwnerId: state.sessionOwnerId ?? null,
    volume: state.volume ?? 100,
    loopMode: state.loopMode ?? 'off',
    autoplay: Boolean(state.autoplay),
    channelId: state.channelId ?? null,
    voiceChannelId: state.voiceChannelId ?? null,
    positionMs: Math.max(0, Number(state.positionMs) || 0),
    wasPlaying: Boolean(state.wasPlaying),
    updatedAt: now,
  };
}

/**
 * Apakah snapshot masih layak dipulihkan.
 * @param {?object} snapshot snapshot dari Firestore
 * @param {number} [now] waktu sekarang ms, untuk test
 * @returns {boolean} true bila ada isi dan belum kedaluwarsa
 */
function isSnapshotFresh(snapshot, now = Date.now()) {
  if (!snapshot) return false;
  const updatedAt = Number(snapshot.updatedAt) || 0;
  if (!updatedAt || now - updatedAt > SNAPSHOT_TTL_MS) return false;
  return Boolean(snapshot.current || snapshot.tracks?.length || snapshot.history?.length);
}

/**
 * Terapkan snapshot ke state guild. Lagu yang tadinya current menjadi
 * antrean pertama (belum diputar) — bot tidak otomatis join voice.
 * @param {object} state state guild
 * @param {object} snapshot snapshot dari Firestore
 * @returns {number} jumlah lagu yang dipulihkan ke antrean
 */
function applySnapshot(state, snapshot) {
  const current = deserializeTrack(snapshot.current);
  const tracks = (snapshot.tracks ?? []).map(deserializeTrack).filter(Boolean);
  state.queue.current = null;
  state.queue.tracks = [...(current ? [current] : []), ...tracks]
    .slice(0, MUSIC_QUEUE_LIMIT);
  state.queue.history = (snapshot.history ?? [])
    .map(deserializeTrack)
    .filter(Boolean)
    .slice(-HISTORY_LIMIT);
  state.sessionOwnerId = snapshot.sessionOwnerId ?? null;
  state.volume = Number(snapshot.volume) || 100;
  state.loopMode = ['off', 'track', 'queue'].includes(snapshot.loopMode)
    ? snapshot.loopMode
    : 'off';
  state.autoplay = Boolean(snapshot.autoplay);
  if (snapshot.channelId) state.channelId = snapshot.channelId;
  state.voiceChannelId = snapshot.voiceChannelId ?? null;
  state.resumePositionMs = Math.max(0, Number(snapshot.positionMs) || 0);
  state.resumeWasPlaying = Boolean(snapshot.wasPlaying);
  state.resumeSnapshotAt = Number(snapshot.updatedAt) || 0;
  return state.queue.tracks.length;
}

/**
 * Baca service account Firebase dari env (sama seperti leaderboard).
 * @param {NodeJS.ProcessEnv} [env] sumber env, untuk test
 * @returns {object|null} service account atau null
 */
function readServiceAccount(env = process.env) {
  const inline = String(env.FIREBASE_SERVICE_ACCOUNT_JSON ?? '').trim();
  if (inline) return JSON.parse(inline);
  const filePath = String(env.FIREBASE_SERVICE_ACCOUNT_PATH ?? '').trim();
  if (filePath) return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  return null;
}

/**
 * Buat pengelola persistensi antrean.
 * @param {object} [options] opsi
 * @param {object} [options.db] instance Firestore siap pakai, untuk test
 * @param {NodeJS.ProcessEnv} [options.env] sumber env, untuk test
 * @param {number} [options.debounceMs] jeda debounce tulis
 * @param {Function} [options.now] jam, untuk test
 * @returns {object} { schedulePersist, persistNow, restoreQueue, enabled }
 */
function createQueuePersistence(options = {}) {
  const debounceMs = options.debounceMs ?? DEBOUNCE_MS;
  const now = options.now ?? Date.now;
  let db = options.db ?? null;
  let disabled = false;
  let lastErrorLogAt = 0;
  const timers = new Map();

  function logError(context, error) {
    const at = now();
    if (at - lastErrorLogAt < 60000) return;
    lastErrorLogAt = at;
    console.error(`Music persistence ${context}:`, error?.message ?? error);
  }

  function getDb() {
    if (db || disabled) return db;
    try {
      const serviceAccount = readServiceAccount(options.env);
      if (!serviceAccount) {
        disabled = true;
        return null;
      }
      const admin = require('firebase-admin');
      const app = admin.apps.length
        ? admin.app()
        : admin.initializeApp({ credential: admin.credential.cert(serviceAccount) });
      db = app.firestore();
    } catch (error) {
      disabled = true;
      logError('init', error);
      return null;
    }
    return db;
  }

  /**
   * Tulis snapshot sekarang (atau hapus bila antrean kosong total).
   * @param {string} guildId ID guild
   * @param {object} state state guild
   * @returns {Promise<void>} selesai setelah tulis (tidak pernah throw)
   */
  async function persistNow(guildId, state) {
    const firestore = getDb();
    if (!firestore) return;
    try {
      state.voiceChannelId = runtime.shoukaku?.connections?.get(guildId)?.channelId
        ?? state.voiceChannelId
        ?? null;
      const player = runtime.shoukaku?.players?.get(guildId);
      state.positionMs = player && state.queue.current ? (player.position ?? 0) : 0;
      state.wasPlaying = Boolean(player && !player.paused && state.queue.current);
      const snapshot = serializeQueue(state, now());
      const ref = firestore.collection(COLLECTION).doc(String(guildId));
      if (!snapshot.current && !snapshot.tracks.length && !snapshot.history.length) {
        await ref.delete();
      } else {
        await ref.set(snapshot);
      }
    } catch (error) {
      logError('save', error);
    }
  }

  /**
   * Jadwalkan tulis ter-debounce setelah antrean berubah.
   * @param {string} guildId ID guild
   * @param {object} state state guild
   * @returns {void}
   */
  function schedulePersist(guildId, state) {
    if (!getDb()) return;
    clearTimeout(timers.get(guildId));
    const timer = setTimeout(() => {
      timers.delete(guildId);
      persistNow(guildId, state).catch(() => null);
    }, debounceMs);
    timer.unref?.();
    timers.set(guildId, timer);
  }

  /**
   * Pulihkan antrean guild dari snapshot bila state masih kosong dan
   * snapshot belum kedaluwarsa. Snapshot basi dibersihkan.
   * @param {string} guildId ID guild
   * @param {object} state state guild
   * @returns {Promise<number>} jumlah lagu dipulihkan (0 bila tidak ada)
   */
  async function restoreQueue(guildId, state) {
    const firestore = getDb();
    if (!firestore) return 0;
    if (state.queue.current || state.queue.tracks.length) return 0;
    try {
      const ref = firestore.collection(COLLECTION).doc(String(guildId));
      const snap = await Promise.race([
        ref.get(),
        new Promise((resolve) => {
          const timer = setTimeout(() => resolve(null), RESTORE_TIMEOUT_MS);
          timer.unref?.();
        }),
      ]);
      if (!snap?.exists) return 0;
      const snapshot = snap.data();
      if (!isSnapshotFresh(snapshot, now())) {
        ref.delete().catch(() => null);
        return 0;
      }
      const restored = applySnapshot(state, snapshot);
      if (restored) {
        console.log(`Music queue restored for guild ${guildId}: ${restored} track(s).`);
      }
      return restored;
    } catch (error) {
      logError('restore', error);
      return 0;
    }
  }

  /**
   * Pulihkan semua snapshot segar sekaligus (dipanggil setelah bot
   * ready, mis. habis rotasi box): antrean langsung terlihat di /queue
   * tanpa menunggu command musik pertama, dan log-nya jadi bukti
   * restore bekerja. Snapshot basi dibersihkan.
   * @param {Function} getStateFn pengambil state guild (dari state.js,
   *   disuntik supaya tidak circular import)
   * @returns {Promise<number>} jumlah guild yang antreannya dipulihkan
   */
  async function restoreAllQueues(getStateFn) {
    const firestore = getDb();
    if (!firestore) return 0;
    try {
      const snap = await firestore.collection(COLLECTION).limit(50).get();
      let restoredGuilds = 0;
      for (const doc of snap.docs) {
        const snapshot = doc.data();
        if (!isSnapshotFresh(snapshot, now())) {
          doc.ref.delete().catch(() => null);
          continue;
        }
        const state = getStateFn(doc.id);
        if (state.restored || state.queue.current || state.queue.tracks.length) continue;
        state.restored = true;
        const restored = applySnapshot(state, snapshot);
        if (restored) {
          restoredGuilds += 1;
          console.log(`Music queue restored for guild ${doc.id}: ${restored} track(s).`);
        }
      }
      return restoredGuilds;
    } catch (error) {
      logError('restore-all', error);
      return 0;
    }
  }

  return {
    schedulePersist,
    persistNow,
    restoreQueue,
    restoreAllQueues,
    get enabled() { return Boolean(getDb()); },
  };
}

const defaultPersistence = createQueuePersistence();

module.exports = {
  COLLECTION,
  SNAPSHOT_TTL_MS,
  serializeTrack,
  deserializeTrack,
  serializeQueue,
  isSnapshotFresh,
  applySnapshot,
  createQueuePersistence,
  schedulePersist: defaultPersistence.schedulePersist,
  persistNow: defaultPersistence.persistNow,
  restoreQueue: defaultPersistence.restoreQueue,
  restoreAllQueues: defaultPersistence.restoreAllQueues,
};
