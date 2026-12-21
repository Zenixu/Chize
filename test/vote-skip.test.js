const test = require('node:test');
const assert = require('node:assert/strict');
const { votesNeeded, attemptSkip } = require('../src/music/skip');
const { getState } = require('../src/music/state');
const runtime = require('../src/music/runtime');

test('votesNeeded: separuh manusia di voice, minimal 1', () => {
  assert.equal(votesNeeded(1), 1);
  assert.equal(votesNeeded(2), 1);
  assert.equal(votesNeeded(3), 2);
  assert.equal(votesNeeded(4), 2);
  assert.equal(votesNeeded(5), 3);
  assert.equal(votesNeeded(0), 1);
});

test('attemptSkip: owner langsung, user lain vote sampai ambang', async () => {
  const guildId = 'vote-skip-guild';
  const state = getState(guildId);
  state.sessionOwnerId = 'owner';
  state.queue.current = { encoded: 'enc-1', info: { title: 'A', requester: 'owner' } };
  state.queue.tracks = [{ encoded: 'enc-2', info: { title: 'B', requester: 'owner' } }];
  state.queue.history = [];
  // Player palsu supaya playNext tidak butuh Lavalink asli.
  runtime.shoukaku = {
    players: new Map([[guildId, { paused: false, playTrack: async () => {}, setPaused: async () => {} }]]),
    connections: new Map([[guildId, { channelId: 'vc1' }]]),
  };
  runtime.client = {
    guilds: { cache: new Map([[guildId, { name: 'Guild' }]]) },
    channels: { fetch: async () => null },
  };

  const humans = ['owner', 'u1', 'u2'];
  const first = await attemptSkip(guildId, 'u1', humans);
  assert.deepEqual(first, { action: 'vote', votes: 1, needed: 2 });
  const duplicate = await attemptSkip(guildId, 'u1', humans);
  assert.equal(duplicate.action, 'already');
  const outsider = await attemptSkip(guildId, 'u9', humans);
  assert.equal(outsider.action, 'not-in-voice');

  const passed = await attemptSkip(guildId, 'u2', humans);
  assert.equal(passed.action, 'skipped');
  assert.equal(passed.voted, true);
  assert.equal(state.queue.current.encoded, 'enc-2');
  assert.equal(state.skipVotes.size, 0);

  // Requester track berikutnya adalah owner; owner skip langsung.
  state.queue.tracks = [{ encoded: 'enc-3', info: { title: 'C', requester: 'u1' } }];
  const direct = await attemptSkip(guildId, 'owner', humans);
  assert.equal(direct.action, 'skipped');
  assert.equal(state.queue.current.encoded, 'enc-3');

  runtime.shoukaku = null;
  runtime.client = null;
});
