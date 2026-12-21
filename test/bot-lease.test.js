const test = require('node:test');
const assert = require('node:assert/strict');
const { createFakeFirestore } = require('./fake-firestore');
const { isBlockedByLease, createBotLease } = require('../src/botLease');

test('isBlockedByLease: holder lain segar menghalangi, basi/sama tidak', () => {
  const now = 100000;
  assert.equal(isBlockedByLease(null, 'akun1', now), false);
  assert.equal(isBlockedByLease({ holderId: 'akun1', heartbeatAt: now }, 'akun1', now), false);
  assert.equal(isBlockedByLease({ holderId: 'akun2', heartbeatAt: now - 1000 }, 'akun1', now), true);
  assert.equal(isBlockedByLease({ holderId: 'akun2', heartbeatAt: now - 60000 }, 'akun1', now), false);
});

test('lease: box kedua menunggu dorman sampai holder melepas', async () => {
  const db = createFakeFirestore();
  let clock = 1000000;
  const now = () => clock;
  const sleep = async (ms) => { clock += ms; };
  const logs = [];
  const akun1 = createBotLease({ db, holderId: 'akun1', now, sleep, log: (m) => logs.push(m) });
  assert.equal(await akun1.acquire(), true);

  // Akun2 mencoba saat akun1 masih segar: dia menunggu; setelah akun1
  // melepas (rotasi), akun2 mengambil alih pada percobaan berikutnya.
  let released = false;
  const akun2 = createBotLease({
    db,
    holderId: 'akun2',
    now,
    sleep: async (ms) => {
      clock += ms;
      if (!released) {
        released = true;
        await akun1.release();
      }
    },
    log: (m) => logs.push(m),
  });
  assert.equal(await akun2.acquire(), true);
  assert.match(logs.join('\n'), /menunggu dorman/);
  assert.equal(db.docs.get('botLease/current').holderId, 'akun2');
  await akun2.release();
  assert.equal(db.docs.has('botLease/current'), false);
});

test('lease: heartbeat basi bisa diambil alih (holder mati tanpa lepas)', async () => {
  const db = createFakeFirestore();
  db.docs.set('botLease/current', { holderId: 'akun3', heartbeatAt: 0, startedAt: 0 });
  const lease = createBotLease({
    db, holderId: 'akun1', now: () => 10 * 60 * 1000, sleep: async () => {}, log: () => {},
  });
  assert.equal(await lease.acquire(), true);
  assert.equal(db.docs.get('botLease/current').holderId, 'akun1');
  await lease.release();
});

test('lease: restart box yang sama langsung lolos', async () => {
  const db = createFakeFirestore();
  const now = () => 500000;
  db.docs.set('botLease/current', { holderId: 'akun2', heartbeatAt: now(), startedAt: 1 });
  const lease = createBotLease({ db, holderId: 'akun2', now, sleep: async () => {}, log: () => {} });
  assert.equal(await lease.acquire(), true);
  await lease.release();
});

test('lease nonaktif tanpa Firestore: fail-open', async () => {
  const lease = createBotLease({ env: {}, holderId: 'akun1', log: () => {} });
  assert.equal(lease.enabled, false);
  assert.equal(await lease.acquire(), true);
  await lease.release();
});
