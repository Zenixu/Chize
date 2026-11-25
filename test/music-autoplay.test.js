const test = require('node:test');
const assert = require('node:assert/strict');
const {
  AUTOPLAY_TRACK_LIMIT,
  getYoutubeId,
  buildMixIdentifier,
  filterAutoplayTracks,
  resolveAutoplay,
} = require('../src/music/autoplay');

/**
 * Buat track YouTube palsu.
 * @param {string} id ID video
 * @returns {object} track palsu
 */
function track(id) {
  return {
    encoded: `encoded-${id}`,
    info: { identifier: id, uri: `https://www.youtube.com/watch?v=${id}`, title: id },
  };
}

test('ID YouTube diambil dari identifier atau URI', () => {
  assert.equal(getYoutubeId(track('g3ZWhi29QFI')), 'g3ZWhi29QFI');
  assert.equal(getYoutubeId({ info: { uri: 'https://www.youtube.com/watch?v=g8ENtHe2hMU' } }), 'g8ENtHe2hMU');
  assert.equal(getYoutubeId({ info: { uri: 'https://example.com/x' } }), null);
});

test('identifier mix dibangun dari ID video', () => {
  assert.equal(
    buildMixIdentifier(track('g3ZWhi29QFI')),
    'https://www.youtube.com/watch?v=g3ZWhi29QFI&list=RDg3ZWhi29QFI',
  );
  assert.equal(buildMixIdentifier({ info: {} }), null);
});

test('filter autoplay membuang lagu saat ini, riwayat, dan duplikat', () => {
  const current = track('current0001');
  const history = [current, track('history0001')];
  const candidates = [
    current,
    track('history0001'),
    track('similar0001'),
    track('similar0001'),
    track('similar0002'),
  ];

  const result = filterAutoplayTracks(candidates, current, history, 5);
  assert.deepEqual(result.map((item) => getYoutubeId(item)), ['similar0001', 'similar0002']);
  assert.ok(result.length <= AUTOPLAY_TRACK_LIMIT);
});

test('resolveAutoplay mengambil lagu dari node Lavalink', async () => {
  const current = track('current0001');
  const node = {
    rest: {
      resolve: async (identifier) => {
        assert.match(identifier, /list=RDcurrent0001/);
        return {
          loadType: 'playlist',
          data: { info: { name: 'Mix' }, tracks: [current, track('similar0001')] },
        };
      },
    },
  };

  const result = await resolveAutoplay(node, current, [current]);
  assert.deepEqual(result.map((item) => getYoutubeId(item)), ['similar0001']);
});
