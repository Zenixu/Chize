const test = require('node:test');
const assert = require('node:assert/strict');
const { classifyInput, extractTracks } = require('../src/music/router');
const { createQueue, addTracks, advance } = require('../src/music/queue');
const { resolveWithRetry } = require('../src/music/resolve');
const { initMusic } = require('../src/music');

test('classifyInput: judul biasa jadi pencarian YouTube', () => {
  const route = classifyInput('adele hello');
  assert.equal(route.kind, 'search');
  assert.match(route.identifier, /^ytsearch:/);
});

test('classifyInput: link YouTube diteruskan apa adanya', () => {
  const route = classifyInput('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  assert.equal(route.source, 'youtube');
});

test('extractTracks: hasil kosong dan error dibedakan', () => {
  assert.equal(extractTracks({ loadType: 'empty', data: {} }).error, 'empty');
  assert.equal(extractTracks({ loadType: 'error', data: {} }).error, 'error');
  const ok = extractTracks({ loadType: 'track', data: { encoded: 'x', info: { title: 'A' } } });
  assert.equal(ok.tracks.length, 1);
});

test('queue: tambah dan advance memindahkan lagu', () => {
  const queue = createQueue();
  addTracks(queue, [{ info: { title: 'A' } }, { info: { title: 'B' } }], 'u1');
  advance(queue);
  assert.equal(queue.current.info.title, 'A');
});

test('resolveWithRetry: berhasil setelah gagal sekali', async () => {
  let calls = 0;
  const node = {
    rest: {
      resolve: async () => {
        calls += 1;
        if (calls === 1) throw new Error('belum siap');
        return { loadType: 'empty', data: {} };
      },
    },
  };
  const result = await resolveWithRetry(node, 'ytsearch:x');
  assert.equal(result.loadType, 'empty');
  assert.equal(calls, 2);
});

test('initMusic tanpa env Lavalink nonaktif dengan anggun', () => {
  delete process.env.LAVALINK_HOST;
  delete process.env.LAVALINK_PASSWORD;
  assert.equal(initMusic({ on() {} }), null);
});
