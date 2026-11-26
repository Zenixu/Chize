const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createLobby,
  handleInteraction,
  handleMessage,
  stopGame,
  hasActiveGame,
  buildLobbyPayload,
} = require('../src/games/tebakAngka');

/**
 * Buat pesan dengan saluran dan balasan yang bisa diedit.
 * @param {string} guildId ID guild
 * @param {string} authorId ID pengirim
 * @returns {object} pesan palsu
 */
function makeMessage(guildId, authorId) {
  const sent = [];
  const deleted = [];
  const editable = () => ({
    edit: async (payload) => { sent.push(payload); return editable(); },
    delete: async () => { deleted.push(true); },
  });
  const channel = { id: 'text-1', send: async (payload) => { sent.push(payload); return editable(); } };
  return {
    guild: { id: guildId },
    author: { id: authorId, bot: false },
    channel,
    content: '',
    reply: async (payload) => { sent.push(payload); return editable(); },
    sent,
    deleted,
  };
}

/**
 * Buat interaksi tombol atau select menu palsu.
 * @param {string} guildId ID guild
 * @param {string} userId ID user
 * @param {string} customId custom ID
 * @param {Array<string>} values nilai select menu
 * @returns {object} interaksi palsu
 */
function makeInteraction(guildId, userId, customId, values = []) {
  const replies = [];
  return {
    guildId,
    customId,
    values,
    user: { id: userId },
    reply: async (payload) => { replies.push(payload); return payload; },
    update: async (payload) => { replies.push(payload); return payload; },
    deferUpdate: async () => {},
    replies,
  };
}

test('lobby memuat mode normal default dan tombol kontrol', async () => {
  const guildId = 'g-ta-lobby';
  const message = makeMessage(guildId, 'host');
  await createLobby(message);
  const serialized = JSON.stringify(buildLobbyPayload({ players: ['host'], mode: 'normal' }));
  assert.match(serialized, /ta_mode/);
  assert.match(serialized, /ta_join/);
  assert.match(serialized, /ta_start/);
  assert.match(serialized, /ta_cancel/);
  assert.match(serialized, /1–100/);
  await stopGame(message);
});

test('join dibatasi dua pemain', async () => {
  const guildId = 'g-ta-join';
  const message = makeMessage(guildId, 'host');
  await createLobby(message);
  await handleInteraction(makeInteraction(guildId, 'p2', 'ta_join'));
  const third = makeInteraction(guildId, 'p3', 'ta_join');
  await handleInteraction(third);
  assert.match(third.replies[0].content, /penuh/);
  await stopGame(message);
});

test('mode dan mulai hanya untuk host, hard memakai batas 200', async () => {
  const guildId = 'g-ta-mode';
  const message = makeMessage(guildId, 'host');
  await createLobby(message);
  const outsider = makeInteraction(guildId, 'p2', 'ta_mode', ['hard']);
  await handleInteraction(outsider);
  assert.match(outsider.replies[0].content, /host/);
  await handleInteraction(makeInteraction(guildId, 'host', 'ta_mode', ['hard']));
  await handleInteraction(makeInteraction(guildId, 'host', 'ta_start'), () => 137);
  assert.match(JSON.stringify(message.sent.at(-1)), /1–200|137/);
  assert.equal(hasActiveGame(guildId), true);
  await stopGame(message);
});

test('tebakan menyempitkan rentang dan bergiliran', async () => {
  const guildId = 'g-ta-guess';
  const host = makeMessage(guildId, 'host');
  await createLobby(host);
  await handleInteraction(makeInteraction(guildId, 'p2', 'ta_join'));
  await handleInteraction(makeInteraction(guildId, 'host', 'ta_start'), () => 42);

  const guess = (authorId, value) => {
    const message = makeMessage(guildId, authorId);
    message.content = String(value);
    return message;
  };
  assert.equal(await handleMessage(guess('host', 50)), true);
  assert.match(JSON.stringify(host.sent.at(-1)), /terlalu besar/);
  assert.match(JSON.stringify(host.sent.at(-1)), /1–49/);
  assert.equal(host.deleted.length, 2);

  assert.equal(await handleMessage(guess('p2', 20)), true);
  assert.match(JSON.stringify(host.sent.at(-1)), /terlalu kecil/);
  assert.match(JSON.stringify(host.sent.at(-1)), /21–49/);

  assert.equal(await handleMessage(guess('outsider', 42)), false);
  assert.equal(await handleMessage(guess('host', 42)), true);
  assert.match(JSON.stringify(host.sent.at(-1)), /benar/);
  assert.doesNotMatch(JSON.stringify(host.sent.at(-1)), /"Giliran"/);
  assert.equal(hasActiveGame(guildId), false);
});

test('stop game hanya untuk host', async () => {
  const guildId = 'g-ta-stop';
  const message = makeMessage(guildId, 'host');
  await createLobby(message);
  const outsider = makeMessage(guildId, 'p2');
  await stopGame(outsider);
  assert.match(String(outsider.sent.at(-1)), /host/);
  assert.equal(hasActiveGame(guildId), true);
  await stopGame(message);
  assert.equal(hasActiveGame(guildId), false);
});
