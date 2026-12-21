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

const { promoteTrack, recentHistory } = require('../src/music/queue');
const {
  parseSleepDuration,
  parseSeekPosition,
  musicSlashCommands,
  buildSlashMessage,
} = require('../src/music/handlers/slash');

test('parseSleepDuration: format menit, jam, dan angka polos', () => {
  assert.equal(parseSleepDuration('30m').ms, 30 * 60 * 1000);
  assert.equal(parseSleepDuration('2h').ms, 2 * 60 * 60 * 1000);
  assert.equal(parseSleepDuration('90').ms, 90 * 60 * 1000);
  assert.equal(parseSleepDuration('24h').ms, 24 * 60 * 60 * 1000);
  assert.equal(parseSleepDuration('off').off, true);
});

test('parseSleepDuration: lebih dari 24 jam dan format aneh ditolak', () => {
  assert.match(parseSleepDuration('25h').error, /1440 minutes/);
  assert.match(parseSleepDuration('1441').error, /1440 minutes/);
  assert.ok(parseSleepDuration('besok').error);
  assert.ok(parseSleepDuration('0m').error);
});

test('parseSeekPosition: detik, mm:ss, dan hh:mm:ss', () => {
  assert.equal(parseSeekPosition('90'), 90000);
  assert.equal(parseSeekPosition('1:30'), 90000);
  assert.equal(parseSeekPosition('1:02:03'), 3723000);
  assert.equal(parseSeekPosition('1:99'), null);
  assert.equal(parseSeekPosition('abc'), null);
});

test('playnext: lagu terpilih ke depan, sebelumnya geser berurutan', () => {
  const queue = createQueue();
  addTracks(queue, ['A', 'B', 'C', 'D'].map((title) => ({ info: { title } })), 'u1');
  advance(queue); // A main, antrean B C D
  const moved = promoteTrack(queue, 1); // pilih C (nomor 2)
  assert.equal(moved.info.title, 'C');
  assert.deepEqual(queue.tracks.map((track) => track.info.title), ['C', 'B', 'D']);
  advance(queue); // C main, B jadi berikutnya
  assert.equal(queue.current.info.title, 'C');
  assert.equal(queue.tracks[0].info.title, 'B');
});

test('recentHistory: terbaru dulu dan dibatasi 10', () => {
  const queue = createQueue();
  for (let i = 1; i <= 12; i += 1) queue.history.push({ info: { title: `L${i}` } });
  const recent = recentHistory(queue, 10);
  assert.equal(recent.length, 10);
  assert.equal(recent[0].info.title, 'L12');
  assert.equal(recent[9].info.title, 'L3');
});

test('musicSlashCommands: command wajib dan opsi autoplay enable/disable', () => {
  const commands = musicSlashCommands();
  const names = commands.map((command) => command.name);
  for (const name of ['play', 'skip', 'queue', 'stop', 'pause', 'resume', 'autoplay',
    'playnext', 'history', 'sleep', 'previous', 'nowplaying', 'volume',
    'loop', 'shuffle', 'lyrics', 'remove', 'clearqueue']) {
    assert.ok(names.includes(name), `slash /${name} ada`);
  }
  const autoplay = commands.find((command) => command.name === 'autoplay');
  const mode = autoplay.options.find((option) => option.name === 'mode');
  assert.equal(mode.required, true);
  assert.deepEqual(mode.choices.map((choice) => choice.value), ['enable', 'disable']);
  const play = commands.find((command) => command.name === 'play');
  assert.equal(play.options[0].name, 'query');
  assert.equal(play.options[0].required, true);
});

test('buildSlashMessage: reply pertama editReply, berikutnya followUp', async () => {
  const calls = [];
  const interaction = {
    guild: { id: 'g1' },
    channel: { id: 'c1' },
    user: { id: 'u1' },
    member: { voice: { channel: { id: 'v1' } } },
    editReply: async (body) => { calls.push(['edit', body]); return { id: 'm1' }; },
    followUp: async (body) => { calls.push(['follow', body]); return { id: 'm2' }; },
  };
  const message = buildSlashMessage(interaction);
  assert.equal(message.author.id, 'u1');
  assert.equal(message.member.voice.channel.id, 'v1');
  const first = await message.reply('halo');
  const second = await message.reply({ content: 'lagi' });
  assert.equal(first.id, 'm1');
  assert.equal(second.id, 'm2');
  assert.deepEqual(calls, [
    ['edit', { content: 'halo' }],
    ['follow', { content: 'lagi' }],
  ]);
});

test('buildNowPlayingControls: Previous ganti Lirik, layout tiga baris rapi', () => {
  const { buildNowPlayingControls } = require('../src/music/embed');
  const rows = buildNowPlayingControls(false, true, 'track').map((row) => row.toJSON().components.map((c) => c.custom_id));
  assert.deepEqual(rows, [
    ['music_previous', 'music_pause', 'music_skip'],
    ['music_loop', 'music_shuffle', 'music_autoplay'],
    ['music_voldown', 'music_volup', 'music_queue', 'music_favorite', 'music_stop'],
  ]);
});

test('embed musik berbahasa Inggris: Now Playing, Queue, search picker', () => {
  const { buildNowPlayingEmbed, buildQueueEmbed, buildSearchPicker } = require('../src/music/embed');
  const track = { info: { title: 'Tabun', author: 'YOASOBI', length: 200000, requester: '42' } };
  const np = buildNowPlayingEmbed({ track, position: 0, queueSize: 9, autoplay: true }).toJSON();
  assert.equal(np.title, '🎵 Now Playing');
  assert.deepEqual(np.fields.map((f) => f.name), ['Requested by', 'Duration']);
  assert.match(np.footer.text, /Queue position: 1\/9/);
  assert.match(np.footer.text, /Autoplay: on/);
  const queue = buildQueueEmbed({
    guildName: 'Test',
    page: { items: [{ index: 0, track }], page: 0, totalPages: 1 },
  }).toJSON();
  assert.match(queue.title, /Queue — Test/);
  assert.match(queue.footer.text, /Page 1\/1/);
  const picker = buildSearchPicker('tabun', [track]);
  assert.match(picker.embeds[0].toJSON().title, /Search results/);
});

test('handler prefix: playnext dan history ter-routing (bukan handler tombol)', async () => {
  const runtime = require('../src/music/runtime');
  const { handleMusicCommand } = require('../src/music');
  const replies = [];
  const message = {
    guild: { id: 'guild-test' },
    channel: { id: 'chan-test' },
    author: { id: '42' },
    member: { voice: { channel: null } },
    reply: async (content) => { replies.push(content); return { delete: async () => null }; },
  };
  runtime.shoukaku = { players: new Map([['guild-test', { paused: false }]]), connections: new Map() };
  try {
    await handleMusicCommand(message, 'playnext', '7');
    await handleMusicCommand(message, 'history', '');
    await handleMusicCommand(message, 'previous', '');
  } finally {
    runtime.shoukaku = null;
  }
  assert.match(replies[0], /Invalid track id/);
  assert.match(replies[1], /No tracks have finished/);
  assert.match(replies[2], /No previous track/);
});

test('authorization: pemilik sesi boleh skip/ganti, user lain tidak', () => {
  const { shouldSkipTrack, canControlTrack } = require('../src/music/authorization');
  const track = { info: { requester: 'user-a' } };
  assert.equal(shouldSkipTrack(track, 'owner', 'owner'), true);
  assert.equal(shouldSkipTrack(track, 'user-a', 'owner'), true);
  assert.equal(shouldSkipTrack(track, 'user-b', 'owner'), false);
  assert.equal(canControlTrack({ sessionOwnerId: 'owner' }, 'owner', track), true);
  assert.equal(canControlTrack({ sessionOwnerId: 'owner' }, 'user-b', track), false);
  assert.equal(canControlTrack({ sessionOwnerId: 'owner' }, 'user-a', track), true);
});

test('buildHistoryEmbed: gaya queue dengan dropdown replay', () => {
  const { buildHistoryEmbed, buildHistoryControls } = require('../src/music/embed');
  const tracks = [{ info: { title: 'Lagu A', author: 'Artis', length: 180000, requester: '123' } }];
  const embed = buildHistoryEmbed({ guildName: 'Gaming Zenter', tracks }).toJSON();
  assert.match(embed.title, /History — Gaming Zenter/);
  assert.match(embed.description, /Lagu A/);
  const rows = buildHistoryControls(tracks).map((row) => row.toJSON().components.map((c) => c.custom_id));
  assert.deepEqual(rows, [['music_history_pick'], ['music_close']]);
});

test('musicHelpPayload: halaman kategori gaya Jockie dengan navigasi', () => {
  const { musicHelpPayload, musicHelpDetailPayload, TOTAL_PAGES } = require('../src/music/help');
  assert.equal(TOTAL_PAGES, 5);
  const page = musicHelpPayload(1);
  assert.match(page.embeds[0].toJSON().description, /Page \*\*2\/5\*\*/);
  assert.match(page.embeds[0].toJSON().description, /Playback/);
  const ids = page.components.flatMap((row) => row.toJSON().components.map((c) => c.custom_id));
  assert.ok(ids.includes('music_help_pick'));
  assert.ok(ids.includes('music_help_page:0:<<'));
  const detail = musicHelpDetailPayload('play');
  assert.match(detail.embeds[0].toJSON().description, /Usage/);
});

test('persistence: serialisasi snapshot dan pulihkan current jadi antrean pertama', () => {
  const {
    serializeQueue, applySnapshot, isSnapshotFresh,
  } = require('../src/music/persistence');
  const track = (title) => ({
    encoded: `enc-${title}`,
    info: { title, author: 'Artis', length: 1000, requester: '123', uri: 'https://youtu.be/x' },
  });
  const state = {
    queue: { current: track('A'), tracks: [track('B')], history: [track('Z')] },
    sessionOwnerId: 'owner', volume: 80, loopMode: 'queue', autoplay: true,
    channelId: 'chan', voiceChannelId: 'voice',
  };
  const snapshot = serializeQueue(state, 1000000);
  assert.equal(snapshot.current.encoded, 'enc-A');
  assert.equal(snapshot.tracks[0].info.uri, 'https://youtu.be/x');
  assert.equal(isSnapshotFresh(snapshot, 1000000 + 1000), true);
  assert.equal(isSnapshotFresh(snapshot, 1000000 + 9 * 60 * 60 * 1000), true);
  assert.equal(isSnapshotFresh(snapshot, 1000000 + 25 * 60 * 60 * 1000), false);

  const restored = {
    queue: { current: null, tracks: [], history: [] },
    sessionOwnerId: null, volume: 100, loopMode: 'off', autoplay: false,
    channelId: null, voiceChannelId: null,
  };
  assert.equal(applySnapshot(restored, snapshot), 2);
  assert.equal(restored.queue.current, null);
  assert.deepEqual(restored.queue.tracks.map((t) => t.info.title), ['A', 'B']);
  assert.equal(restored.sessionOwnerId, 'owner');
  assert.equal(restored.loopMode, 'queue');
});

test('persistence: debounce menggabungkan tulis dan snapshot kosong dihapus', async () => {
  const { createQueuePersistence } = require('../src/music/persistence');
  const writes = [];
  const deletes = [];
  const db = {
    collection: () => ({
      doc: (id) => ({
        set: async (data) => writes.push([id, data]),
        delete: async () => deletes.push(id),
        get: async () => ({ exists: false }),
      }),
    }),
  };
  const persistence = createQueuePersistence({ db, debounceMs: 10 });
  const state = {
    queue: {
      current: { encoded: 'enc', info: { title: 'A' } }, tracks: [], history: [],
    },
    sessionOwnerId: null, volume: 100, loopMode: 'off', autoplay: false,
    channelId: null, voiceChannelId: null,
  };
  persistence.schedulePersist('111', state);
  persistence.schedulePersist('111', state);
  persistence.schedulePersist('111', state);
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(writes.length, 1);

  state.queue.current = null;
  await persistence.persistNow('111', state);
  assert.deepEqual(deletes, ['111']);
});

test('persistence: restore membaca snapshot segar, basi dibersihkan', async () => {
  const { createQueuePersistence, serializeQueue } = require('../src/music/persistence');
  const state = {
    queue: {
      current: { encoded: 'enc', info: { title: 'A' } }, tracks: [], history: [],
    },
    sessionOwnerId: 'owner', volume: 100, loopMode: 'off', autoplay: false,
    channelId: null, voiceChannelId: null,
  };
  let stored = serializeQueue(state, 5000);
  let deleted = false;
  const db = {
    collection: () => ({
      doc: () => ({
        set: async () => {},
        delete: async () => { deleted = true; },
        get: async () => ({ exists: true, data: () => stored }),
      }),
    }),
  };
  const fresh = createQueuePersistence({ db, now: () => 6000 });
  const target = {
    queue: { current: null, tracks: [], history: [] },
    sessionOwnerId: null, volume: 100, loopMode: 'off', autoplay: false,
    channelId: null, voiceChannelId: null,
  };
  assert.equal(await fresh.restoreQueue('111', target), 1);
  assert.equal(target.queue.tracks[0].info.title, 'A');

  stored = serializeQueue(state, 0);
  const stale = createQueuePersistence({ db, now: () => 25 * 60 * 60 * 1000 });
  const target2 = {
    queue: { current: null, tracks: [], history: [] },
    sessionOwnerId: null, volume: 100, loopMode: 'off', autoplay: false,
    channelId: null, voiceChannelId: null,
  };
  assert.equal(await stale.restoreQueue('111', target2), 0);
  assert.equal(deleted, true);
});

test('persistence: restoreAllQueues memulihkan semua snapshot segar saat ready', async () => {
  const { createQueuePersistence, serializeQueue } = require('../src/music/persistence');
  const { createFakeFirestore } = require('./fake-firestore');
  const db = createFakeFirestore();
  const makeState = (title) => ({
    queue: {
      current: { encoded: `enc-${title}`, info: { title } },
      tracks: [{ encoded: `enc-${title}2`, info: { title: `${title}2` } }],
      history: [],
    },
    sessionOwnerId: 'owner', volume: 100, loopMode: 'off', autoplay: false,
    channelId: null, voiceChannelId: null,
  });
  db.docs.set('musicQueues/111', serializeQueue(makeState('A'), 5000));
  db.docs.set('musicQueues/222', serializeQueue(makeState('B'), 0)); // basi
  const persistence = createQueuePersistence({ db, now: () => 6000 });
  const states = new Map();
  const getState = (guildId) => {
    if (!states.has(guildId)) {
      states.set(guildId, {
        queue: { current: null, tracks: [], history: [] },
        sessionOwnerId: null, volume: 100, loopMode: 'off', autoplay: false,
        channelId: null, voiceChannelId: null, restored: false,
      });
    }
    return states.get(guildId);
  };
  assert.equal(await persistence.restoreAllQueues(getState), 1);
  assert.deepEqual(
    states.get('111').queue.tracks.map((t) => t.info.title),
    ['A', 'A2'],
  );
  assert.equal(states.get('111').restored, true);
  assert.equal(db.docs.has('musicQueues/222'), false);
});

test('slash musik: favorite/favorites/unfavorite/voteskip terdaftar', () => {
  const { musicSlashCommands, MUSIC_SLASH_COMMAND_NAMES } = require('../src/music/handlers/slash');
  const names = musicSlashCommands().map((command) => command.name);
  for (const name of ['favorite', 'favorites', 'unfavorite', 'voteskip']) {
    assert.ok(names.includes(name), name);
    assert.ok(MUSIC_SLASH_COMMAND_NAMES.has(name), name);
  }
});
