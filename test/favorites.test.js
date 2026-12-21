const test = require('node:test');
const assert = require('node:assert/strict');
const { createFakeFirestore } = require('./fake-firestore');
const { addToFavorites, createFavoritesStore, FAVORITES_LIMIT } = require('../src/music/favorites');

const USER = '123456789012345678';
const track = (title, uri) => ({
  encoded: `enc-${title}`,
  info: { title, author: 'Artis', length: 180000, uri, requester: USER },
});

test('addToFavorites dedupe dari uri dan menghormati batas', () => {
  const one = addToFavorites([], track('A', 'https://youtube.com/watch?v=a'));
  assert.equal(one.added, true);
  const dup = addToFavorites(one.tracks, track('A lain', 'https://youtube.com/watch?v=a'));
  assert.equal(dup.duplicate, true);
  assert.equal(dup.tracks.length, 1);

  const full = Array.from({ length: FAVORITES_LIMIT }, (_, i) => track(`T${i}`, `https://x/${i}`))
    .map((item) => ({ encoded: item.encoded, info: item.info }));
  const rejected = addToFavorites(full, track('Baru', 'https://x/baru'));
  assert.equal(rejected.full, true);
  assert.equal(rejected.tracks.length, FAVORITES_LIMIT);
});

test('favorites store: simpan, daftar, hapus, ikut antar box', async () => {
  const db = createFakeFirestore();
  const boxA = createFavoritesStore({ db, now: () => 1000 });
  assert.deepEqual(await boxA.listFavorites(USER), []);
  const saved = await boxA.addFavorite(USER, track('Tabun', 'https://youtube.com/watch?v=t'));
  assert.deepEqual(saved, { added: true, duplicate: false, full: false, count: 1 });
  const again = await boxA.addFavorite(USER, track('Tabun', 'https://youtube.com/watch?v=t'));
  assert.equal(again.duplicate, true);

  const boxB = createFavoritesStore({ db, now: () => 2000 });
  const list = await boxB.listFavorites(USER);
  assert.equal(list.length, 1);
  assert.equal(list[0].info.title, 'Tabun');
  assert.equal(list[0].encoded, 'enc-Tabun');

  const removed = await boxB.removeFavorite(USER, 1);
  assert.equal(removed.removed.info.title, 'Tabun');
  assert.equal(removed.count, 0);
  assert.equal((await boxB.removeFavorite(USER, 5)).removed, null);
});

test('favorites store nonaktif tanpa kredensial', async () => {
  const store = createFavoritesStore({ env: {} });
  assert.equal(store.enabled, false);
  assert.equal(await store.listFavorites(USER), null);
  assert.equal(await store.addFavorite(USER, track('A', 'https://x/a')), null);
});
