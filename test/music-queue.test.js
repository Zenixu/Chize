const test = require('node:test');
const assert = require('node:assert/strict');
const { MUSIC_QUEUE_LIMIT } = require('../src/config');
const {
  createQueue,
  addTracks,
  promoteTrack,
  removeTrack,
  clearUpcomingTracks,
  advance,
  nextTrack,
  clearQueue,
  shuffleQueue,
  paginateQueue,
} = require('../src/music/queue');

/**
 * Buat lagu palsu untuk test.
 * @param {string} title judul lagu
 * @returns {object} lagu palsu
 */
function track(title) {
  return { title };
}

test('addTracks menghormati batas queue', () => {
  const queue = createQueue();
  const result = addTracks(queue, Array.from({ length: MUSIC_QUEUE_LIMIT + 5 }, (_, index) => track(String(index))));

  assert.equal(result.accepted, MUSIC_QUEUE_LIMIT);
  assert.equal(result.skipped, 5);
  assert.equal(queue.tracks.length, MUSIC_QUEUE_LIMIT);
});

test('addTracks menetapkan requester pada semua track yang ditambahkan', () => {
  const queue = createQueue();
  const tracks = [{ info: {} }, { info: { title: 'B' } }];

  addTracks(queue, tracks, 'requester-1');

  assert.deepEqual(queue.tracks.map((item) => item.info.requester), ['requester-1', 'requester-1']);
});

test('promoteTrack memindahkan lagu secara stabil', () => {
  const queue = createQueue();
  addTracks(queue, [track('A'), track('B'), track('C'), track('D')]);

  const moved = promoteTrack(queue, 2);

  assert.equal(moved.title, 'C');
  assert.deepEqual(queue.tracks.map((item) => item.title), ['C', 'A', 'B', 'D']);
  assert.equal(promoteTrack(queue, 99), null);
});

test('removeTrack membuang lagu tanpa mengubah lagu saat ini', () => {
  const queue = createQueue();
  addTracks(queue, [track('A'), track('B'), track('C')]);
  advance(queue);

  assert.equal(removeTrack(queue, 1).title, 'C');
  assert.deepEqual(queue.tracks.map((item) => item.title), ['B']);
  assert.equal(queue.current.title, 'A');
  assert.equal(removeTrack(queue, 99), null);
});

test('clearUpcomingTracks hanya mengosongkan antrean', () => {
  const queue = createQueue();
  addTracks(queue, [track('A'), track('B')]);
  advance(queue);

  assert.equal(clearUpcomingTracks(queue), 1);
  assert.equal(queue.current.title, 'A');
  assert.deepEqual(queue.tracks, []);
});

test('nextTrack dengan loop queue mengembalikan lagu saat ini ke akhir', () => {
  const queue = createQueue();
  addTracks(queue, [track('A'), track('B')]);
  advance(queue);

  assert.equal(nextTrack(queue, 'queue').title, 'B');
  assert.deepEqual(queue.tracks.map((item) => item.title), ['A']);
});

test('advance menyimpan lagu sebelumnya ke history', () => {
  const queue = createQueue();
  addTracks(queue, [track('A'), track('B')]);
  advance(queue);

  assert.equal(queue.current.title, 'A');
  assert.equal(advance(queue).title, 'B');
  assert.equal(queue.history[0].title, 'A');
  assert.equal(advance(queue), null);
});

test('shuffle dan clear menjaga state konsisten', () => {
  const queue = createQueue();
  addTracks(queue, [track('A'), track('B'), track('C')]);
  shuffleQueue(queue);

  assert.equal(queue.tracks.length, 3);
  clearQueue(queue);
  assert.equal(queue.current, null);
  assert.deepEqual(queue.tracks, []);
  assert.deepEqual(queue.history, []);
});

test('paginateQueue memberi nomor absolut dan membatasi halaman', () => {
  const queue = createQueue();
  addTracks(queue, Array.from({ length: 12 }, (_, index) => track(String(index))));

  const first = paginateQueue(queue, 0);
  const second = paginateQueue(queue, 1);
  const overflow = paginateQueue(queue, 9);

  assert.equal(first.items[0].index, 0);
  assert.equal(second.items[0].index, 10);
  assert.equal(overflow.page, 1);
  assert.equal(second.totalPages, 2);
});
