// Akses Firestore bersama untuk semua fitur yang butuh persistensi antar
// box Instabox (leaderboard, antrean musik, ingatan user, favorit,
// statistik dengar, lease anti-double bot).
//
// Kredensial hanya dari env: FIREBASE_SERVICE_ACCOUNT_JSON (JSON satu
// baris) atau FIREBASE_SERVICE_ACCOUNT_PATH (path file di box). Keduanya
// kosong berarti Firestore nonaktif dan pemanggil harus jalan tanpa dia.
// firebase-admin di-require malas supaya test dan modul tetap bisa dimuat
// tanpa kredensial. Kredensial tidak pernah ditulis ke log.

const fs = require('node:fs');

let cachedDb = null;
let cachedEnvKey = null;
let initFailed = false;

/**
 * Baca service account dari env.
 * @param {NodeJS.ProcessEnv} [env] sumber env, untuk test
 * @returns {object|null} objek service account atau null bila kosong
 */
function readServiceAccount(env = process.env) {
  const inline = String(env.FIREBASE_SERVICE_ACCOUNT_JSON ?? '').trim();
  if (inline) return JSON.parse(inline);
  const filePath = String(env.FIREBASE_SERVICE_ACCOUNT_PATH ?? '').trim();
  if (filePath) return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  return null;
}

/**
 * Ambil instance Firestore bersama (satu app Firebase per proses).
 * Mengembalikan null bila kredensial kosong atau init gagal; kegagalan
 * dicatat sekali tanpa detail kredensial.
 * @param {NodeJS.ProcessEnv} [env] sumber env, untuk test
 * @returns {object|null} instance Firestore atau null
 */
function getFirestore(env = process.env) {
  const envKey = `${env.FIREBASE_SERVICE_ACCOUNT_JSON ? 'json' : ''}|${env.FIREBASE_SERVICE_ACCOUNT_PATH ?? ''}`;
  if (cachedDb && cachedEnvKey === envKey) return cachedDb;
  if (initFailed && cachedEnvKey === envKey) return null;
  try {
    const serviceAccount = readServiceAccount(env);
    if (!serviceAccount) {
      initFailed = true;
      cachedEnvKey = envKey;
      return null;
    }
    const admin = require('firebase-admin');
    const app = admin.apps.length
      ? admin.app()
      : admin.initializeApp({ credential: admin.credential.cert(serviceAccount) });
    cachedDb = app.firestore();
    cachedEnvKey = envKey;
    initFailed = false;
    return cachedDb;
  } catch (error) {
    initFailed = true;
    cachedEnvKey = envKey;
    console.error('Firestore nonaktif, kredensial tidak bisa dibaca:', error.name ?? 'Error');
    return null;
  }
}

/**
 * FieldValue.increment dari firebase-admin, untuk tulis statistik.
 * @param {number} amount jumlah penambahan
 * @returns {object} sentinel increment
 */
function increment(amount) {
  return require('firebase-admin').firestore.FieldValue.increment(amount);
}

module.exports = { readServiceAccount, getFirestore, increment };
