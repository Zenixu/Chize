const test = require('node:test');
const assert = require('node:assert/strict');
const {
  ACTION_NAMES,
  validateActionTarget,
} = require('../src/actions');
const {
  ACTION_ENDPOINTS,
  isTrustedGifUrl,
  fetchActionGif,
  buildActionPayload,
} = require('../src/actions/nekos');

test('daftar action dibatasi endpoint SFW yang dikenal', () => {
  assert.deepEqual(ACTION_NAMES, [
    'baka', 'cuddle', 'feed', 'hug', 'kiss', 'pat', 'poke', 'slap', 'tickle',
  ]);
  assert.equal(ACTION_ENDPOINTS.has('nsfw'), false);
});

test('target action harus user lain dan bukan bot', () => {
  assert.equal(validateActionTarget(null, '1'), '❌ Tag user dulu.');
  assert.equal(validateActionTarget({ id: '1', bot: false }, '1'), '❌ Tidak bisa pakai action ke diri sendiri.');
  assert.equal(validateActionTarget({ id: '2', bot: true }, '1'), '❌ Tidak bisa pakai action ke bot.');
  assert.equal(validateActionTarget({ id: '2', bot: false }, '1'), null);
});

test('URL GIF hanya diterima dari nekos.best HTTPS', () => {
  assert.equal(isTrustedGifUrl('https://nekos.best/api/v2/hug/abc.gif'), true);
  assert.equal(isTrustedGifUrl('http://nekos.best/api/v2/hug/abc.gif'), false);
  assert.equal(isTrustedGifUrl('https://evil.example/hug.gif'), false);
  assert.equal(isTrustedGifUrl('bukan-url'), false);
});

test('fetchActionGif menolak action di luar daftar putih', async () => {
  await assert.rejects(() => fetchActionGif('evil'), /Action tidak dikenal/);
});

test('fetchActionGif mengambil URL pertama dari hasil API', async () => {
  const originalFetch = global.fetch;
  global.fetch = async () => ({
    ok: true,
    json: async () => ({ results: [{ url: 'https://nekos.best/api/v2/hug/abc.gif' }] }),
  });

  try {
    const url = await fetchActionGif('hug');
    assert.equal(url, 'https://nekos.best/api/v2/hug/abc.gif');
  } finally {
    global.fetch = originalFetch;
  }
});

test('embed action memakai mention dari ID, bukan teks bebas', () => {
  const payload = buildActionPayload({
    action: 'hug',
    authorId: '1',
    targetId: '2',
    gifUrl: 'https://nekos.best/api/v2/hug/abc.gif',
  });
  const embed = payload.embeds[0].toJSON();
  assert.match(embed.description, /<@1>/);
  assert.match(embed.description, /<@2>/);
  assert.equal(embed.image.url, 'https://nekos.best/api/v2/hug/abc.gif');
});
