const test = require('node:test');
const assert = require('node:assert/strict');
const { createGenController } = require('../src/ai/gen');

function fakeMessage(content, id = 'u1') {
  const replies = [];
  return {
    content,
    author: { id, bot: false },
    channel: { sendTyping: async () => {} },
    reply: async (payload) => { replies.push(payload); },
    replies,
  };
}

test('c!gen tanpa prompt membalas format', async () => {
  const gen = createGenController({ url: 'https://x', token: 't' });
  const msg = fakeMessage('c!gen');
  assert.equal(await gen.handleMessage(msg), true);
  assert.match(msg.replies[0], /c!gen <prompt>/);
});

test('pesan bukan c!gen diabaikan', async () => {
  const gen = createGenController({ url: 'https://x', token: 't' });
  assert.equal(await gen.handleMessage(fakeMessage('halo')), false);
});

test('c!gen sukses membalas lampiran PNG', async () => {
  const fetchImpl = async (url, opts) => {
    assert.equal(url, 'https://x/generate');
    assert.equal(opts.headers.Authorization, 'Bearer t');
    assert.equal(JSON.parse(opts.body).prompt, 'kucing oren');
    return { ok: true, status: 200, arrayBuffer: async () => new Uint8Array([137, 80, 78, 71]).buffer };
  };
  const gen = createGenController({ url: 'https://x', token: 't', fetchImpl });
  const msg = fakeMessage('c!gen kucing oren');
  assert.equal(await gen.handleMessage(msg), true);
  assert.equal(msg.replies[0].files[0].name, 'chize-gen.png');
});

test('server mati membalas teks offline, bukan error mentah', async () => {
  const gen = createGenController({
    url: 'https://x', token: 't',
    fetchImpl: async () => { throw new Error('ECONNREFUSED'); },
  });
  const msg = fakeMessage('c!gen apa aja');
  await gen.handleMessage(msg);
  assert.match(msg.replies[0], /hibernasi|offline|tidur/i);
});
