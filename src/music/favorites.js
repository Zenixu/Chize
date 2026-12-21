// Playlist favorit per user, disimpan di Firestore supaya ikut antar box.
//
// Skema: musicFavorites/{userId}
//   { tracks: [track terserialisasi seperti antrean persisten], updatedAt }
// Satu dokumen per user (maks 50 lagu, jauh di bawah batas dokumen).
// Lagu didedupe dari uri (atau encoded bila uri kosong) supaya menyimpan
// lagu yang sama dua kali tidak menggandakan daftar.

const { getFirestore } = require('../firestore');
const { serializeTrack, deserializeTrack } = require('./persistence');

const COLLECTION = 'musicFavorites';
const FAVORITES_LIMIT = 50;
const DISCORD_ID_PATTERN = /^\d{5,25}$/;

/**
 * Kunci dedupe satu track.
 * @param {?object} track track Lavalink/tersimpan
 * @returns {string} kunci stabil
 */
function trackKey(track) {
  const uri = track?.info?.uri;
  if (typeof uri === 'string' && uri) return `uri:${uri}`;
  return `enc:${track?.encoded ?? ''}`;
}

/**
 * Tambah track ke daftar favorit (murni, untuk test).
 * @param {Array<object>} tracks daftar tersimpan saat ini
 * @param {object} track track yang disimpan
 * @returns {{tracks: Array<object>, added: boolean, duplicate: boolean, full: boolean}}
 *   daftar baru dan statusnya
 */
function addToFavorites(tracks, track) {
  const serialized = serializeTrack(track);
  const current = (tracks ?? []).map(deserializeTrack).filter(Boolean)
    .map((item) => serializeTrack(item));
  if (!serialized) return { tracks: current, added: false, duplicate: false, full: false };
  if (current.some((item) => trackKey(item) === trackKey(serialized))) {
    return { tracks: current, added: false, duplicate: true, full: false };
  }
  if (current.length >= FAVORITES_LIMIT) {
    return { tracks: current, added: false, duplicate: false, full: true };
  }
  return { tracks: [...current, serialized], added: true, duplicate: false, full: false };
}

/**
 * Buat store favorit Firestore.
 * @param {object} [options] opsi
 * @param {object} [options.db] instance Firestore, untuk test
 * @param {NodeJS.ProcessEnv} [options.env] sumber env, untuk test
 * @param {Function} [options.now] jam, untuk test
 * @returns {object} { enabled, listFavorites, addFavorite, removeFavorite }
 */
function createFavoritesStore(options = {}) {
  const now = options.now ?? Date.now;
  let db = options.db ?? null;
  let resolved = Boolean(options.db);

  function getDb() {
    if (!resolved) {
      resolved = true;
      db = getFirestore(options.env);
    }
    return db;
  }

  function ref(userId) {
    return getDb().collection(COLLECTION).doc(String(userId));
  }

  /**
   * Daftar favorit satu user (track siap antre).
   * @param {string} userId ID user
   * @returns {Promise<Array<object>|null>} daftar, atau null bila nonaktif/gagal
   */
  async function listFavorites(userId) {
    if (!getDb() || !DISCORD_ID_PATTERN.test(String(userId))) return null;
    try {
      const snap = await ref(userId).get();
      if (!snap.exists) return [];
      return (snap.data()?.tracks ?? []).map(deserializeTrack).filter(Boolean);
    } catch (error) {
      console.error('Favorites gagal dimuat:', error.code ?? error.name ?? 'Error');
      return null;
    }
  }

  /**
   * Simpan track ke favorit user (transaction supaya dua simpan
   * bersamaan tidak saling menimpa).
   * @param {string} userId ID user
   * @param {object} track track yang sedang diputar
   * @returns {Promise<?object>} {added, duplicate, full, count} atau null
   */
  async function addFavorite(userId, track) {
    if (!getDb() || !DISCORD_ID_PATTERN.test(String(userId))) return null;
    try {
      return await getDb().runTransaction(async (tx) => {
        const snap = await tx.get(ref(userId));
        const result = addToFavorites(snap.exists ? snap.data()?.tracks : [], track);
        if (result.added) {
          tx.set(ref(userId), { tracks: result.tracks, updatedAt: now() });
        }
        return {
          added: result.added,
          duplicate: result.duplicate,
          full: result.full,
          count: result.tracks.length,
        };
      });
    } catch (error) {
      console.error('Favorites gagal disimpan:', error.code ?? error.name ?? 'Error');
      return null;
    }
  }

  /**
   * Hapus favorit nomor tertentu (1-based seperti yang ditampilkan).
   * @param {string} userId ID user
   * @param {number} number nomor favorit
   * @returns {Promise<?object>} {removed: track|null, count} atau null
   */
  async function removeFavorite(userId, number) {
    if (!getDb() || !DISCORD_ID_PATTERN.test(String(userId))) return null;
    try {
      return await getDb().runTransaction(async (tx) => {
        const snap = await tx.get(ref(userId));
        const tracks = (snap.exists ? snap.data()?.tracks ?? [] : [])
          .map(deserializeTrack).filter(Boolean)
          .map((item) => serializeTrack(item));
        const index = Number(number) - 1;
        if (!Number.isInteger(index) || index < 0 || index >= tracks.length) {
          return { removed: null, count: tracks.length };
        }
        const [removed] = tracks.splice(index, 1);
        tx.set(ref(userId), { tracks, updatedAt: now() });
        return { removed: deserializeTrack(removed), count: tracks.length };
      });
    } catch (error) {
      console.error('Favorites gagal dihapus:', error.code ?? error.name ?? 'Error');
      return null;
    }
  }

  return {
    get enabled() { return Boolean(getDb()); },
    listFavorites,
    addFavorite,
    removeFavorite,
  };
}

const defaultFavoritesStore = createFavoritesStore();

module.exports = {
  COLLECTION,
  FAVORITES_LIMIT,
  trackKey,
  addToFavorites,
  createFavoritesStore,
  defaultFavoritesStore,
};
