const test = require('node:test');
const assert = require('node:assert/strict');
const { createFakeFirestore } = require('./fake-firestore');
const {
  formatListenTime, listeningTrackKey, createListeningStore, createListeningTracker,
} = require('../src/music/listening');
const { handleTopCommand } = require('../src/leaderboard');

const GUILD = '111111111111111111';
const A = '222222222222222222';
const B = '333333333333333333';
const incrementFn = (ms) => ({ __increment: ms });
const track = {
  encoded: 'enc',
  info: { title: 'Tabun', author: 'YOASOBI', uri: 'https://youtube.com/watch?v=t' },
};

test('formatListenTime: 1w 4d / 6d 12h / 23h 17m / menit / detik', () => {
  const hour = 3600 * 1000;
  assert.equal(formatListenTime(11 * 24 * hour), '1w 4d');
  assert.equal(formatListenTime(7 * 24 * hour), '1w');
  assert.equal(formatListenTime((6 * 24 + 12) * hour), '6d 12h');
  assert.equal(formatListenTime(23 * hour + 17 * 60 * 1000), '23h 17m');
  assert.equal(formatListenTime(17 * 60 * 1000), '17m');
  assert.equal(formatListenTime(45 * 1000), '45s');
  assert.equal(formatListenTime(0), '0s');
});

test('listeningTrackKey stabil dari uri', () => {
  assert.equal(listeningTrackKey(track), listeningTrackKey({ info: { uri: track.info.uri } }));
  assert.notEqual(
    listeningTrackKey(track),
    listeningTrackKey({ info: { title: 'Lain', author: 'X' } }),
  );
});

test('tracker: hanya saat diputar, flush menulis per server/teman/track', async () => {
  const db = createFakeFirestore();
  const store = createListeningStore({ db, incrementFn, now: () => 999 });
  let clock = 0;
  const tracker = createListeningTracker({ store, now: () => clock, flushMs: 60000 });

  await tracker.sample(GUILD, { playing: true, track, listenerIds: [A, B] });
  clock += 15000;
  await tracker.sample(GUILD, { playing: true, track, listenerIds: [A, B] });
  clock += 15000;
  // Pause: segmen ini tidak dihitung.
  await tracker.sample(GUILD, { playing: false, track, listenerIds: [A, B] });
  clock += 15000;
  await tracker.sample(GUILD, { playing: true, track, listenerIds: [A] });
  await tracker.flushGuild(GUILD);

  const memberA = db.docs.get(`musicStats/${GUILD}/members/${A}`);
  const memberB = db.docs.get(`musicStats/${GUILD}/members/${B}`);
  assert.equal(memberA.listenMs, 30000);
  assert.equal(memberB.listenMs, 15000);
  assert.equal(db.docs.get(`users/${A}/musicServers/${GUILD}`).listenMs, 30000);
  assert.equal(
    db.docs.get(`musicStats/${GUILD}/members/${A}/friends/${B}`).listenMs,
    15000,
  );
  const trackKey = listeningTrackKey(track);
  assert.equal(
    db.docs.get(`musicStats/${GUILD}/members/${A}/tracks/${trackKey}`).listenMs,
    30000,
  );

  const top = await store.getMusicTop({ guildId: GUILD });
  assert.deepEqual(top, [
    { userId: A, listenMs: 30000 },
    { userId: B, listenMs: 15000 },
  ]);
});

test('tracker: segmen dibatasi supaya box suspend tidak dihitung', async () => {
  const db = createFakeFirestore();
  const store = createListeningStore({ db, incrementFn, now: () => 999 });
  let clock = 0;
  const tracker = createListeningTracker({ store, now: () => clock });
  await tracker.sample(GUILD, { playing: true, track, listenerIds: [A] });
  clock += 2 * 60 * 60 * 1000; // box suspend 2 jam
  await tracker.sample(GUILD, { playing: true, track, listenerIds: [A] });
  await tracker.flushGuild(GUILD);
  assert.equal(db.docs.get(`musicStats/${GUILD}/members/${A}`).listenMs, 45000);
});

test('c!top music menampilkan embed leaderboard waktu dengar', async () => {
  const replies = [];
  const message = {
    guild: { id: GUILD },
    author: { id: A },
    reply: async (payload) => { replies.push(payload); },
  };
  const store = {
    enabled: true,
    getMusicTop: async () => [
      { userId: A, listenMs: (6 * 24 + 12) * 3600 * 1000 },
      { userId: B, listenMs: 23 * 3600 * 1000 + 17 * 60 * 1000 },
    ],
  };
  await handleTopCommand(message, 'music', store);
  const embed = replies[0].embeds[0].toJSON();
  assert.equal(embed.title, '🎵 Music Leaderboard');
  assert.match(embed.description, /6d 12h/);
  assert.match(embed.description, /23h 17m/);
});
