// Penjaga anti-double bot: lease tunggal di Firestore.
//
// Masalah: unit discord-bot ter-enable + linger + Restart=always di semua
// box Instabox, jadi box standby yang bangun (resume/start/provision)
// bisa menyalakan bot kedua dengan token yang sama dan balasan jadi
// dobel. Orchestrator sudah stop-dulu-baru-start, tapi itu tidak menutup
// bot yang menyala sendiri di standby.
//
// Cara kerja: sebelum login Discord, bot mengambil lease
// botLease/current { holderId, heartbeatAt, startedAt } lewat
// transaction. Holder adalah CHIZE_BOX_ID per box (akun1/akun2/akun3 di
// .env). Bila holder lain heartbeat-nya masih segar, instance ini TIDAK
// login: dia menunggu (dorman, proses tetap hidup supaya systemd tidak
// restart-loop) dan mencoba lagi berkala. Bila holder berhenti normal
// (SIGTERM saat rotasi/deploy), lease dilepas dan box berikutnya
// langsung bisa ambil. Bila holder mati tanpa lepas, heartbeat basi
// setelah STALE_MS dan penunggu mengambil alih (failover).
// Restart di box yang sama langsung berhasil karena holderId sama.
//
// Tanpa kredensial Firestore lease nonaktif (fail-open dengan log):
// bot tetap jalan mengandalkan stop-dulu-baru-start orchestrator,
// daripada bot mati total hanya karena Firebase bermasalah.

const os = require('node:os');
const { getFirestore } = require('./firestore');

const COLLECTION = 'botLease';
const DOC_ID = 'current';
const HEARTBEAT_MS = 15000;
const STALE_MS = 45000;
const RETRY_MS = 10000;

/**
 * Identitas holder lease untuk proses ini.
 * @param {NodeJS.ProcessEnv} [env] sumber env
 * @returns {string} CHIZE_BOX_ID atau hostname
 */
function holderIdFromEnv(env = process.env) {
  const fromEnv = String(env.CHIZE_BOX_ID ?? '').trim();
  return fromEnv || os.hostname();
}

/**
 * Apakah lease yang ada menghalangi holder ini login.
 * @param {?object} lease dokumen lease saat ini
 * @param {string} holderId identitas proses ini
 * @param {number} now waktu sekarang ms
 * @param {number} [staleMs] batas heartbeat basi
 * @returns {boolean} true bila holder lain masih segar
 */
function isBlockedByLease(lease, holderId, now, staleMs = STALE_MS) {
  if (!lease || !lease.holderId || lease.holderId === holderId) return false;
  const heartbeatAt = Number(lease.heartbeatAt) || 0;
  return now - heartbeatAt < staleMs;
}

/**
 * Buat penjaga lease.
 * @param {object} [options] opsi
 * @param {object} [options.db] instance Firestore, untuk test
 * @param {NodeJS.ProcessEnv} [options.env] sumber env, untuk test
 * @param {string} [options.holderId] identitas holder
 * @param {Function} [options.now] jam, untuk test
 * @param {Function} [options.sleep] penunda, untuk test
 * @param {number} [options.heartbeatMs] interval heartbeat
 * @param {number} [options.staleMs] batas heartbeat basi
 * @param {number} [options.retryMs] jeda coba lagi saat terhalang
 * @param {Function} [options.log] pencatat log
 * @returns {object} { acquire, release, holderId, enabled }
 */
function createBotLease(options = {}) {
  const holderId = options.holderId ?? holderIdFromEnv(options.env);
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? ((ms) => new Promise((resolve) => { setTimeout(resolve, ms); }));
  const heartbeatMs = options.heartbeatMs ?? HEARTBEAT_MS;
  const staleMs = options.staleMs ?? STALE_MS;
  const retryMs = options.retryMs ?? RETRY_MS;
  const log = options.log ?? console.log;
  let db = options.db ?? null;
  let resolved = Boolean(options.db);
  let heartbeatTimer = null;
  let acquired = false;
  let released = false;

  function getDb() {
    if (!resolved) {
      resolved = true;
      db = getFirestore(options.env);
    }
    return db;
  }

  function ref() {
    return getDb().collection(COLLECTION).doc(DOC_ID);
  }

  /**
   * Satu percobaan ambil lease lewat transaction.
   * @returns {Promise<{ok: boolean, holder?: string}>} hasil percobaan
   */
  async function tryAcquire() {
    const firestore = getDb();
    return firestore.runTransaction(async (tx) => {
      const snap = await tx.get(ref());
      const lease = snap.exists ? snap.data() : null;
      if (isBlockedByLease(lease, holderId, now(), staleMs)) {
        return { ok: false, holder: lease.holderId };
      }
      tx.set(ref(), {
        holderId,
        heartbeatAt: now(),
        startedAt: lease?.holderId === holderId ? (lease.startedAt ?? now()) : now(),
      });
      return { ok: true };
    });
  }

  function startHeartbeat() {
    clearInterval(heartbeatTimer);
    heartbeatTimer = setInterval(() => {
      if (released) return;
      // Transaction supaya heartbeat yang telat tidak menghidupkan lagi
      // lease yang sudah dilepas/diganti holder lain.
      getDb().runTransaction(async (tx) => {
        const snap = await tx.get(ref());
        if (snap.exists && snap.data()?.holderId === holderId && !released) {
          tx.set(ref(), { holderId, heartbeatAt: now() }, { merge: true });
        }
      }).catch((error) => {
        console.error('Lease heartbeat gagal:', error.code ?? error.name ?? 'Error');
      });
    }, heartbeatMs);
    heartbeatTimer.unref?.();
  }

  /**
   * Ambil lease, menunggu dorman bila box lain masih aktif.
   * Tanpa Firestore langsung lolos (fail-open, dicatat di log).
   * @returns {Promise<boolean>} true bila boleh login Discord
   */
  async function acquire() {
    if (!getDb()) {
      log(`Bot lease nonaktif (Firestore tidak terkonfigurasi); ${holderId} login tanpa lease.`);
      return true;
    }
    let announced = false;
    let failures = 0;
    while (!released) {
      try {
        const result = await tryAcquire();
        if (result.ok) {
          acquired = true;
          startHeartbeat();
          log(`Bot lease dipegang ${holderId}.`);
          return true;
        }
        if (!announced) {
          announced = true;
          log(`Bot lease dipegang ${result.holder}; ${holderId} menunggu dorman (anti-double).`);
        }
      } catch (error) {
        // Firestore error sesaat: coba lagi beberapa kali. Bila tetap
        // gagal, fail-open supaya bot tidak mati total hanya karena
        // Firebase bermasalah; orchestrator (stop-dulu-baru-start +
        // matikan standby) tetap jadi penjaga kedua.
        failures += 1;
        console.error('Bot lease gagal dicek:', error.code ?? error.name ?? 'Error');
        if (failures >= 5) {
          log(`Bot lease tidak bisa dicek setelah ${failures} percobaan; ${holderId} login tanpa lease (fail-open).`);
          return true;
        }
      }
      await sleep(retryMs);
    }
    return false;
  }

  /**
   * Lepas lease bila dipegang proses ini (dipanggil saat SIGTERM/SIGINT
   * supaya rotasi ke box berikutnya tidak menunggu heartbeat basi).
   * @returns {Promise<void>} selesai setelah lease dilepas
   */
  async function release() {
    released = true;
    clearInterval(heartbeatTimer);
    if (!acquired || !getDb()) return;
    acquired = false;
    try {
      await getDb().runTransaction(async (tx) => {
        const snap = await tx.get(ref());
        if (snap.exists && snap.data()?.holderId === holderId) tx.delete(ref());
      });
    } catch (error) {
      console.error('Bot lease gagal dilepas:', error.code ?? error.name ?? 'Error');
    }
  }

  return {
    acquire,
    release,
    holderId,
    get enabled() { return Boolean(getDb()); },
  };
}

module.exports = {
  COLLECTION,
  HEARTBEAT_MS,
  STALE_MS,
  holderIdFromEnv,
  isBlockedByLease,
  createBotLease,
};
