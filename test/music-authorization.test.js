const test = require('node:test');
const assert = require('node:assert/strict');
const { createQueue, addTracks } = require('../src/music/queue');
const { shouldSkipTrack } = require('../src/music/authorization');

test('requester lagu boleh skip dan user lain tidak', () => {
  const track = { info: { requester: 'user-a' } };
  assert.equal(shouldSkipTrack(track, 'user-a'), true);
  assert.equal(shouldSkipTrack(track, 'user-b'), false);
});

test('track legacy tanpa requester tetap bisa di-skip', () => {
  assert.equal(shouldSkipTrack({ info: {} }, 'user-a'), true);
  assert.equal(shouldSkipTrack(null, 'user-a'), true);
});

test('requester disimpan pada seluruh hasil lagu yang masuk queue', () => {
  const queue = createQueue();
  const tracks = [{ info: {} }, { info: { requester: 'original' } }];
  addTracks(queue, tracks, 'requester');
  assert.deepEqual(queue.tracks.map((track) => track.info.requester), ['requester', 'original']);
});
