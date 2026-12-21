const test = require('node:test');
const assert = require('node:assert/strict');
const { createFakeFirestore } = require('./fake-firestore');
const { sanitizeEntry, mergeEntries, createMemoryStore } = require('../src/ai/memoryStore');

const USER = '123456789012345678';

test('sanitizeEntry membatasi fakta, riwayat, dan tipe', () => {
  const entry = sanitizeEntry({
    name: 42,
    facts: ['a', '', null, ...Array.from({ length: 12 }, (_, i) => `fakta ${i}`)],
    history: [
      { role: 'user', text: 'halo' },
      { role: 'system', text: 'jahat' },
      { role: 'chize', text: 'hai' },
    ],
    style: 'bukan objek',
    updatedAt: 123,
  });
  assert.equal(entry.name, '');
  assert.equal(entry.facts.length, 8);
  assert.deepEqual(entry.history, [
    { role: 'user', text: 'halo' },
    { role: 'chize', text: 'hai' },
  ]);
  assert.deepEqual(entry.style, {});
  assert.equal(entry.updatedAt, '');
});

test('mergeEntries menggabung fakta/riwayat tanpa duplikat, nama dari yang terbaru', () => {
  const merged = mergeEntries(
    {
      name: 'lama', facts: ['suka kopi'], updatedAt: '2026-12-20T00:00:00.000Z',
      history: [{ role: 'user', text: 'halo' }], style: { lang: 'id' },
    },
    {
      name: 'baru', facts: ['suka kopi', 'suka teh'], updatedAt: '2026-12-21T00:00:00.000Z',
      history: [{ role: 'user', text: 'halo' }, { role: 'chize', text: 'hai' }], style: {},
    },
  );
  assert.equal(merged.name, 'baru');
  assert.deepEqual(merged.facts, ['suka kopi', 'suka teh']);
  assert.equal(merged.history.length, 2);
  assert.deepEqual(merged.style, { lang: 'id' });
});

test('memory store: migrasi lokal ke Firestore lalu box lain membaca yang sama', async () => {
  const db = createFakeFirestore();
  const boxA = createMemoryStore({ db });
  const localA = {
    users: {
      [USER]: {
        name: 'zen', facts: ['suka kopi'], history: [], style: {},
        updatedAt: '2026-12-20T00:00:00.000Z',
      },
    },
  };
  const migrated = await boxA.migrateLocal(localA);
  assert.equal(migrated.migrated, 1);

  // Box B file lokalnya kosong: ingatan tetap sama dari Firestore.
  const boxB = createMemoryStore({ db });
  const loaded = await boxB.loadUsers([USER], { users: {} });
  assert.equal(loaded.users[USER].name, 'zen');
  assert.deepEqual(loaded.users[USER].facts, ['suka kopi']);

  // Box B menambah fakta, box A melihatnya.
  loaded.users[USER].facts.push('suka teh');
  await boxB.saveUsers(loaded, [USER]);
  const reloaded = await boxA.loadUsers([USER], { users: {} });
  assert.deepEqual(reloaded.users[USER].facts, ['suka kopi', 'suka teh']);
});

test('memory store nonaktif tanpa kredensial mengembalikan null/false', async () => {
  const store = createMemoryStore({ env: {} });
  assert.equal(store.enabled, false);
  assert.equal(await store.loadUsers([USER], { users: {} }), null);
  assert.equal(await store.saveUsers({ users: {} }, [USER]), false);
});
