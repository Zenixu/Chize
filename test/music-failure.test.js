const test = require('node:test');
const assert = require('node:assert/strict');
const { shouldHandleFailure, clearNowPlayingMessage } = require('../src/music');

test('event gagal sama hanya diproses sekali', () => {
  const state = { lastFailureKey: null, lastFailureAt: 0 };

  assert.equal(shouldHandleFailure(state, 'track-1', 1000), true);
  assert.equal(shouldHandleFailure(state, 'track-1', 2000), false);
  assert.equal(shouldHandleFailure(state, 'track-1', 6001), true);
  assert.equal(shouldHandleFailure(state, 'track-2', 7000), true);
});

test('clearNowPlayingMessage menghapus pesan lama', async () => {
  let deleted = 0;
  const state = { controlMessage: { delete: async () => { deleted += 1; } } };

  await clearNowPlayingMessage(state);
  assert.equal(deleted, 1);
  assert.equal(state.controlMessage, null);

  await clearNowPlayingMessage(state);
  assert.equal(deleted, 1);
});
