const test = require('node:test');
const assert = require('node:assert/strict');
const {
  isValidCatalog,
  pickQuestion,
  buildPayload,
  handleInteraction,
  handleCommand,
  hasActiveSession,
} = require('../src/games/truthOrDare');
const catalog = require('../data/truth-or-dare/questions.json');

const source = {
  truth: [
    { text: 'Pernah mencontek?', adult: false },
    { text: 'Apa ketakutan terbesarmu?', adult: false },
    { text: 'Pertanyaan 18+ truth', adult: true },
  ],
  dare: [
    { text: 'Tunjukkan foto terakhirmu.', adult: false },
    { text: 'Pertanyaan 18+ dare', adult: true },
  ],
};

/**
 * Buat pesan dengan channel yang bisa mengirim dan menghapus.
 * @param {string} guildId ID guild
 * @param {string} authorId ID pengirim
 * @param {string} content isi pesan
 * @returns {object} pesan palsu
 */
function makeMessage(guildId, authorId, content = 'c!tod') {
  const sent = [];
  const deleted = [];
  const editable = () => ({ delete: async () => { deleted.push(true); } });
  const channel = { id: 'text-1', send: async (payload) => { sent.push(payload); return editable(); } };
  return {
    guild: { id: guildId },
    author: { id: authorId, bot: false },
    channel,
    content,
    reply: async (payload) => { sent.push(payload); return editable(); },
    sent,
    deleted,
  };
}

/**
 * Buat interaksi tombol palsu.
 * @param {string} guildId ID guild
 * @param {string} userId ID user
 * @param {string} customId custom ID
 * @returns {object} interaksi palsu
 */
function makeInteraction(guildId, userId, customId) {
  const replies = [];
  return {
    guildId,
    channelId: 'text-1',
    customId,
    user: { id: userId },
    reply: async (payload) => { replies.push(payload); return payload; },
    deferUpdate: async () => {},
    replies,
  };
}

test('katalog ToD berisi 138 truth dan 155 dare', () => {
  assert.equal(catalog.truth.length, 138);
  assert.equal(catalog.dare.length, 155);
  assert.match(catalog.source, /party-game-sentences/);
});

test('katalog valid hanya bila truth dan dare ada', () => {
  assert.equal(isValidCatalog(source), true);
  assert.equal(isValidCatalog({ truth: [], dare: [{}] }), false);
});

test('mode default membuang pertanyaan 18+', () => {
  const session = { adult: false, last: { truth: null, dare: null } };
  for (let index = 0; index < 10; index += 1) {
    const picked = pickQuestion(session, 'truth', source);
    assert.equal(picked.adult, false);
  }
});

test('mode 18+ mengikutsertakan pertanyaan berflag', () => {
  const session = { adult: true, last: { truth: null, dare: null } };
  const labels = new Set();
  for (let index = 0; index < 30; index += 1) labels.add(pickQuestion(session, 'truth', source).text);
  assert.equal(labels.size, 3);
});

test('pertanyaan tidak berulang berturut-turut', () => {
  const session = { adult: false, last: { truth: null, dare: null } };
  let previous = null;
  for (let index = 0; index < 10; index += 1) {
    const current = pickQuestion(session, 'truth', source).text;
    assert.notEqual(current, previous);
    previous = current;
  }
});

test('payload memuat tombol dan allowedMentions', () => {
  const payload = buildPayload({ adult: false });
  const serialized = JSON.stringify(payload);
  for (const id of ['tod_truth', 'tod_dare', 'tod_adult', 'tod_stop']) {
    assert.match(serialized, new RegExp(id));
  }
  assert.deepEqual(payload.allowedMentions, { parse: [] });
});

test('tombol 18+ dan stop hanya host', async () => {
  const guildId = 'g-tod-host';
  const message = makeMessage(guildId, 'host');
  await handleCommand(message);
  const outsider = makeInteraction(guildId, 'p2', 'tod_adult');
  await handleInteraction(outsider, source);
  assert.match(outsider.replies[0].content, /host/);
  const stopOutsider = makeInteraction(guildId, 'p2', 'tod_stop');
  await handleInteraction(stopOutsider, source);
  assert.match(stopOutsider.replies[0].content, /host/);
  assert.equal(hasActiveSession(guildId), true);
  await handleCommand(makeMessage(guildId, 'host', 'c!tod stop'));
  assert.equal(hasActiveSession(guildId), false);
});

test('tombol truth dipakai pemain biasa dan pesan lama dihapus', async () => {
  const guildId = 'g-tod-play';
  const message = makeMessage(guildId, 'host');
  await handleCommand(message);
  const before = message.deleted.length;
  const player = makeInteraction(guildId, 'p2', 'tod_truth');
  await handleInteraction(player, source);
  assert.equal(message.deleted.length, before + 1);
  assert.match(JSON.stringify(message.sent.at(-1)), /Truth/);
  await handleCommand(makeMessage(guildId, 'host', 'c!tod stop'));
});

test('c!tod menolak sesi kedua dalam satu guild', async () => {
  const guildId = 'g-tod-dup';
  const first = makeMessage(guildId, 'host');
  await handleCommand(first);
  const second = makeMessage(guildId, 'p2');
  await handleCommand(second);
  assert.match(String(second.sent.at(-1)), /sudah berjalan/);
  await handleCommand(makeMessage(guildId, 'host', 'c!tod stop'));
});
