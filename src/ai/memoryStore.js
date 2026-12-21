// Ingatan per user (nama panggilan, fakta, riwayat obrolan, gaya) di
// Firestore supaya tidak beda tiap box Instabox saat bot rotasi.
//
// Skema: userMemory/{userId}
//   { name, facts[] (maks 8), history[] (maks 12 turn), style, updatedAt }
//
// File lokal data/ai/user-memory.json tetap dipakai sebagai cache/fallback
// dan sumber migrasi: entri lokal yang belum ada (atau lebih kaya) di
// Firestore digabung lalu ditulis balik, jadi ingatan lama dari tiap box
// ikut pindah sekali box itu menjalankan migrasi atau user itu ngobrol.
// Tanpa kredensial Firebase, store nonaktif dan ask.js memakai file lokal
// seperti sebelumnya. Semua operasi tidak pernah melempar ke pemanggil
// chat: kegagalan Firestore jatuh ke file lokal.

const { getFirestore } = require('../firestore');

const COLLECTION = 'userMemory';
const DISCORD_ID_PATTERN = /^\d{5,25}$/;
const MAX_FACTS = 8;
const MAX_HISTORY = 12;
const MAX_TEXT_CHARS = 300;

/**
 * Bersihkan satu entri ingatan dari sumber mana pun (Firestore/file)
 * sebelum dipakai sebagai data prompt: tipe dipaksa, ukuran dibatasi.
 * @param {?object} raw entri mentah
 * @returns {object} entri aman {name, facts, history, style, updatedAt}
 */
function sanitizeEntry(raw) {
  const entry = raw && typeof raw === 'object' ? raw : {};
  const facts = (Array.isArray(entry.facts) ? entry.facts : [])
    .filter((fact) => typeof fact === 'string' && fact.trim())
    .map((fact) => fact.slice(0, MAX_TEXT_CHARS))
    .slice(-MAX_FACTS);
  const history = (Array.isArray(entry.history) ? entry.history : [])
    .filter((turn) => turn && (turn.role === 'user' || turn.role === 'chize')
      && typeof turn.text === 'string' && turn.text.trim())
    .map((turn) => ({ role: turn.role, text: turn.text.slice(0, MAX_TEXT_CHARS) }))
    .slice(-MAX_HISTORY);
  return {
    name: typeof entry.name === 'string' ? entry.name.slice(0, 80) : '',
    facts,
    history,
    style: entry.style && typeof entry.style === 'object' && !Array.isArray(entry.style)
      ? entry.style
      : {},
    updatedAt: typeof entry.updatedAt === 'string' ? entry.updatedAt : '',
  };
}

/**
 * Gabung dua entri ingatan (mis. Firestore + file lokal box lain).
 * Fakta dan riwayat digabung tanpa duplikat; nama dan gaya diambil dari
 * entri yang updatedAt-nya lebih baru.
 * @param {?object} a entri pertama
 * @param {?object} b entri kedua
 * @returns {object} entri gabungan tersanitasi
 */
function mergeEntries(a, b) {
  const left = sanitizeEntry(a);
  const right = sanitizeEntry(b);
  const newer = right.updatedAt > left.updatedAt ? right : left;
  const facts = [...left.facts];
  for (const fact of right.facts) {
    if (!facts.includes(fact)) facts.push(fact);
  }
  const seenTurns = new Set();
  const history = [];
  for (const turn of [...left.history, ...right.history]) {
    const key = `${turn.role}:${turn.text}`;
    if (seenTurns.has(key)) continue;
    seenTurns.add(key);
    history.push(turn);
  }
  return {
    name: newer.name || left.name || right.name,
    facts: facts.slice(-MAX_FACTS),
    history: history.slice(-MAX_HISTORY),
    style: Object.keys(newer.style).length ? newer.style : (left.style ?? {}),
    updatedAt: newer.updatedAt || left.updatedAt || right.updatedAt,
  };
}

/**
 * Apakah entri punya isi yang layak disimpan.
 * @param {object} entry entri tersanitasi
 * @returns {boolean} true bila ada nama/fakta/riwayat/gaya
 */
function hasContent(entry) {
  return Boolean(entry.name || entry.facts.length || entry.history.length
    || Object.keys(entry.style ?? {}).length);
}

/**
 * Buat store ingatan Firestore.
 * @param {object} [options] opsi
 * @param {object} [options.db] instance Firestore siap pakai, untuk test
 * @param {NodeJS.ProcessEnv} [options.env] sumber env, untuk test
 * @returns {object} { enabled, loadUsers, saveUsers, migrateLocal }
 */
function createMemoryStore(options = {}) {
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
   * Muat ingatan beberapa user dari Firestore, digabung dengan entri
   * lokal yang diberikan (migrasi box ini). Hasil gabungan yang lebih
   * kaya dari Firestore ditulis balik supaya box lain ikut dapat.
   * @param {string[]} userIds ID user
   * @param {object} localMemory objek {users} dari file lokal
   * @returns {Promise<object|null>} {users} gabungan, atau null bila
   *   Firestore nonaktif/gagal (pemanggil pakai file lokal saja)
   */
  async function loadUsers(userIds, localMemory) {
    const firestore = getDb();
    if (!firestore) return null;
    const ids = [...new Set(userIds)].filter((id) => DISCORD_ID_PATTERN.test(String(id)));
    if (!ids.length) return { users: {} };
    try {
      const refs = ids.map((id) => firestore.collection(COLLECTION).doc(String(id)));
      const snaps = await firestore.getAll(...refs);
      const users = {};
      const writes = [];
      snaps.forEach((snap, index) => {
        const id = ids[index];
        const remote = snap.exists ? sanitizeEntry(snap.data()) : null;
        const local = localMemory?.users?.[id] ? sanitizeEntry(localMemory.users[id]) : null;
        const merged = mergeEntries(remote, local);
        users[id] = merged;
        if (hasContent(merged)
          && JSON.stringify(merged) !== JSON.stringify(remote)) {
          writes.push(refs[index].set(merged));
        }
      });
      await Promise.all(writes);
      return { users };
    } catch (error) {
      console.error('Ingatan user Firestore gagal dimuat:', error.code ?? error.name ?? 'Error');
      return null;
    }
  }

  /**
   * Simpan entri user yang berubah ke Firestore.
   * @param {object} memory objek {users}
   * @param {string[]} userIds ID user yang disimpan
   * @returns {Promise<boolean>} true bila tertulis (atau tidak ada isi)
   */
  async function saveUsers(memory, userIds) {
    const firestore = getDb();
    if (!firestore) return false;
    const ids = [...new Set(userIds)].filter((id) => DISCORD_ID_PATTERN.test(String(id)));
    try {
      const writes = ids
        .map((id) => ({ id, entry: sanitizeEntry(memory?.users?.[id]) }))
        .filter(({ entry }) => hasContent(entry))
        .map(({ id, entry }) => firestore.collection(COLLECTION).doc(String(id)).set(entry));
      await Promise.all(writes);
      return true;
    } catch (error) {
      console.error('Ingatan user Firestore gagal disimpan:', error.code ?? error.name ?? 'Error');
      return false;
    }
  }

  /**
   * Migrasi seluruh file lokal satu box ke Firestore (digabung, bukan
   * menimpa). Dipakai script scripts/migrate-user-memory.js per box.
   * @param {object} localMemory objek {users} dari file lokal
   * @returns {Promise<{migrated: number, total: number}>} ringkasan
   */
  async function migrateLocal(localMemory) {
    const ids = Object.keys(localMemory?.users ?? {})
      .filter((id) => DISCORD_ID_PATTERN.test(id));
    if (!ids.length) return { migrated: 0, total: 0 };
    const loaded = await loadUsers(ids, localMemory);
    if (!loaded) return { migrated: 0, total: ids.length };
    return { migrated: ids.length, total: ids.length };
  }

  return {
    get enabled() { return Boolean(getDb()); },
    loadUsers,
    saveUsers,
    migrateLocal,
  };
}

const defaultStore = createMemoryStore();

module.exports = {
  COLLECTION,
  sanitizeEntry,
  mergeEntries,
  createMemoryStore,
  defaultMemoryStore: defaultStore,
};
