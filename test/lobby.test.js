const test = require('node:test');
const assert = require('node:assert/strict');
const { createLobby, createGameEmbed, chooseBotWord, playBotTurn, rollBotWord, refreshDeadChain, sendGameState, cleanupOldEmbeds, eliminatePlayer, handleButton, checkWord, forceEndGame } = require('../src/games/sambungKata');
const { getLastSyllable } = require('../src/games/syllables');
const { LOBBY_STALE_MS } = require('../src/config');
const words = require('../data/words.json');
const englishWordSet = new Set(require('../data/words.en.json'));

/**
 * Channel palsu cukup untuk createLobby dan update embed.
 * @param {string} [id] ID channel palsu
 * @returns {object} channel dengan method send
 */
function makeChannel(id = 'channel-1') {
  const message = {
    id,
    edit: async () => message,
    delete: async () => message,
  };
  return { id, send: async () => message, message };
}

/**
 * Buat pesan atau interaksi palsu untuk test lobby.
 * @param {object} options opsi test
 * @returns {object} actor palsu
 */
function makeActor({ guildId = 'g1', userId = 'host', customId = '' } = {}) {
  return {
    guild: { id: guildId },
    author: { id: userId },
    user: { id: userId },
    customId,
    channel: makeChannel(),
    message: { id: 'test-message' },
    reply: async (payload) => payload,
  };
}

test('pemain yang masih punya nyawa tidak langsung tereliminasi', async () => {
  const game = {
    players: ['host', 'bot'],
    lives: { host: 3, bot: 3 },
    points: { host: 0, bot: 0 },
    turn: 1,
    logs: [],
  };

  const finished = await eliminatePlayer(game, 'bot', { send: async () => null });

  assert.equal(finished, false);
  assert.deepEqual(game.players, ['host', 'bot']);
});

test('embed menampilkan kata sebelumnya dan awalan besar', () => {
  const game = {
    players: ['host'], points: { host: 0 }, lives: { host: 3 }, rolls: { host: 3 },
    turn: 0, timeLeft: 30, expected: 'ka', lastWord: 'katak',
  };
  const embed = createGameEmbed(game).toJSON();
  assert.match(embed.description, /Kata sebelumnya:\n## \*\*KATAK\*\*/);
  assert.match(embed.description, /Awalan berikutnya:\n## \*\*KA\*\*/);
});

test('bot memilih kata yang valid dan belum dipakai', () => {
  const game = { expected: 'ka', usedWords: new Set(['kaki']) };
  const pick = chooseBotWord(game);
  assert.ok(pick);
  assert.ok(pick.startsWith('ka'));
  assert.equal(pick, pick.toLowerCase());
  assert.equal(game.usedWords.has(pick), false);
});

test('tombol Bahasa mengganti mode lobby ke Inggris', async () => {
  const guildId = 'g-lang';
  const sent = [];
  const lobbyMessage = { id: 'lobby-message', edit: async (payload) => { sent.push(payload); return lobbyMessage; }, delete: async () => lobbyMessage };
  const channel = { send: async (payload) => { sent.push(payload); return lobbyMessage; } };
  const actor = { guild: { id: guildId }, author: { id: 'host' }, user: { id: 'host' }, channel, message: lobbyMessage, reply: async () => null };
  const originalRandom = Math.random;
  Math.random = () => 0;
  try {
    await createLobby(actor);
    await handleButton({ ...actor, customId: 'sk_lang' });
    const last = sent.at(-1);
    const languageField = last.embeds[0].toJSON().fields.find((field) => field.name === '🌐 Bahasa');
    const languageButton = last.components[0].toJSON().components.find((component) => component.custom_id === 'sk_lang');
    assert.match(languageField.value, /English/);
    assert.match(languageButton.label, /English/);
    await handleButton({ ...actor, customId: 'sk_add_bot' });
    await handleButton({ ...actor, customId: 'sk_start' });
    const statePayload = sent.find((payload) => payload.embeds?.[0]?.toJSON?.().description?.includes('Kata sebelumnya'));
    const startWord = statePayload.embeds[0].toJSON().description.match(/Kata sebelumnya:\n## \*\*(.+?)\*\*/)[1].toLowerCase();
    assert.equal(englishWordSet.has(startWord), true);
  } finally {
    Math.random = originalRandom;
    await forceEndGame({ guild: { id: guildId }, author: { id: 'host' }, reply: async () => null });
  }
});

test('giliran awal diacak dan bot bergerak bila mendapat giliran pertama', async () => {
  const guildId = 'g-random-turn';
  const sent = [];
  const message = { id: 'game-message', edit: async (payload) => { sent.push(payload); return message; }, delete: async () => message };
  const channel = { send: async (payload) => { sent.push(payload); return message; } };
  const actor = { guild: { id: guildId }, author: { id: 'host' }, user: { id: 'host' }, channel, message, reply: async () => null };
  const originalRandom = Math.random;
  Math.random = () => 0.99;
  try {
    await createLobby(actor);
    await handleButton({ ...actor, customId: 'sk_add_bot' });
    await handleButton({ ...actor, customId: 'sk_start' });
    const statePayload = sent.find((payload) => payload.embeds?.[0]?.toJSON?.().description?.includes('Kata sebelumnya'));
    assert.match(statePayload.embeds[0].toJSON().fields[0].value, /▶ \*\*Chize\*\*/);
    await new Promise((resolve) => setTimeout(resolve, 1700));
    assert.equal(sent.some((item) => typeof item === 'string' && /^[a-z]+$/.test(item)), true);
  } finally {
    Math.random = originalRandom;
    await forceEndGame({ guild: { id: guildId }, author: { id: 'host' }, reply: async () => null });
  }
});

test('orang lain tidak bisa menghentikan lobby sebelum batas waktu', async () => {
  const guildId = 'g-stale-fresh';
  const channel = makeChannel('channel-game');
  const actor = { guild: { id: guildId }, author: { id: 'host' }, channel, reply: async () => null };
  try {
    await createLobby(actor);
    const reply = await forceEndGame({ guild: { id: guildId }, author: { id: 'other' }, reply: async (content) => content });
    assert.match(String(reply), /Hanya host yang bisa menghentikan lobby/);
  } finally {
    await forceEndGame({ guild: { id: guildId }, author: { id: 'host' }, reply: async () => null });
  }
});

test('orang lain bisa menghentikan lobby setelah 2 menit', async () => {
  const guildId = 'g-stale-old';
  const channel = makeChannel('channel-game');
  const actor = { guild: { id: guildId }, author: { id: 'host' }, channel, reply: async () => null };
  const originalNow = Date.now;
  try {
    Date.now = () => originalNow() - LOBBY_STALE_MS - 1000;
    await createLobby(actor);
    Date.now = originalNow;
    const reply = await forceEndGame({ guild: { id: guildId }, author: { id: 'other' }, reply: async (content) => content });
    assert.match(String(reply), /Game dihentikan oleh/);
  } finally {
    Date.now = originalNow;
    await forceEndGame({ guild: { id: guildId }, author: { id: 'host' }, reply: async () => null });
  }
});

test('game berjalan tetap hanya bisa dihentikan host', async () => {
  const guildId = 'g-stale-started';
  const sent = [];
  const message = { id: 'game-message', edit: async (payload) => { sent.push(payload); return message; }, delete: async () => message };
  const channel = makeChannel('channel-game');
  channel.send = async (payload) => { sent.push(payload); return message; };
  const actor = { guild: { id: guildId }, author: { id: 'host' }, user: { id: 'host' }, channel, message, reply: async () => null };
  const originalRandom = Math.random;
  const originalNow = Date.now;
  Math.random = () => 0;
  try {
    Date.now = () => originalNow() - LOBBY_STALE_MS - 1000;
    await createLobby(actor);
    Date.now = originalNow;
    await handleButton({ ...actor, customId: 'sk_add_bot', channelId: 'channel-game' });
    await handleButton({ ...actor, customId: 'sk_start', channelId: 'channel-game' });
    const reply = await forceEndGame({ guild: { id: guildId }, author: { id: 'other' }, reply: async (content) => content });
    assert.match(String(reply), /Hanya host yang bisa menghentikan game/);
  } finally {
    Math.random = originalRandom;
    Date.now = originalNow;
    await forceEndGame({ guild: { id: guildId }, author: { id: 'host' }, reply: async () => null });
  }
});

test('jawaban dari channel lain diabaikan', async () => {
  const guildId = 'g-cross-channel-answer';
  const sent = [];
  const channelGame = makeChannel('channel-game');
  const channelOther = makeChannel('channel-other');
  const message = { id: 'game-message', edit: async (payload) => { sent.push(payload); return message; }, delete: async () => message };
  channelGame.send = async (payload) => { sent.push(payload); return message; };
  channelOther.send = async (payload) => { sent.push(payload); return message; };
  const actor = { guild: { id: guildId }, author: { id: 'host' }, user: { id: 'host' }, channel: channelGame, message, reply: async () => null };
  const originalRandom = Math.random;
  Math.random = () => 0;
  try {
    await createLobby(actor);
    await handleButton({ ...actor, customId: 'sk_add_bot' });
    await handleButton({ ...actor, customId: 'sk_start' });
    const statePayload = sent.find((payload) => payload.embeds?.[0]?.toJSON?.().description?.includes('Kata sebelumnya'));
    const startWord = statePayload.embeds[0].toJSON().description.match(/Kata sebelumnya:\n## \*\*(.+?)\*\*/)[1].toLowerCase();
    const expected = getLastSyllable(startWord);
    const answer = words.find((word) => word !== startWord && word.startsWith(expected) && word.length >= 3);
    const before = sent.length;
    const replies = [];

    await checkWord({
      guild: { id: guildId }, author: { id: 'host' }, channel: channelOther,
      content: answer,
      reply: async (content) => { replies.push(content); return { delete: async () => {} }; },
    });

    assert.equal(replies.length, 0);
    assert.equal(sent.length, before);
  } finally {
    Math.random = originalRandom;
    await forceEndGame({ guild: { id: guildId }, author: { id: 'host' }, reply: async () => null });
  }
});

test('tombol dari pesan basi ditolak', async () => {
  const guildId = 'g-stale-button';
  const sent = [];
  const channelGame = makeChannel('channel-game');
  channelGame.send = async (payload) => { sent.push(payload); return channelGame.message; };
  const actor = { guild: { id: guildId }, author: { id: 'host' }, user: { id: 'host' }, channel: channelGame, message: channelGame.message, reply: async () => null };
  try {
    await createLobby(actor);
    const before = sent.length;
    const replies = [];
    await handleButton({
      ...actor,
      customId: 'sk_join',
      message: { id: 'stale-message' },
      reply: async (content) => { replies.push(content); return content; },
    });
    assert.match(replies[0].content ?? replies[0], /sudah basi/);
    assert.equal(sent.length, before);
  } finally {
    await forceEndGame({ guild: { id: guildId }, author: { id: 'host' }, reply: async () => null });
  }
});

test('tombol dari channel lain ditolak', async () => {
  const guildId = 'g-cross-channel-button';
  const sent = [];
  const channelGame = makeChannel('channel-game');
  const message = { id: 'game-message', edit: async (payload) => { sent.push(payload); return message; }, delete: async () => message };
  channelGame.send = async (payload) => { sent.push(payload); return message; };
  const actor = { guild: { id: guildId }, author: { id: 'host' }, user: { id: 'host' }, channel: channelGame, message, reply: async () => null };
  try {
    await createLobby(actor);
    const before = sent.length;
    const replies = [];
    await handleButton({
      ...actor,
      customId: 'sk_join',
      channelId: 'channel-other',
      reply: async (content) => { replies.push(content); return content; },
    });
    assert.match(replies[0].content ?? replies[0], /channel game/);
    assert.equal(sent.length, before);
  } finally {
    await forceEndGame({ guild: { id: guildId }, author: { id: 'host' }, reply: async () => null });
  }
});

test('balasan validasi kata salah dihapus otomatis', async () => {
  const guildId = 'g-validation';
  const sent = [];
  const message = { id: 'game-message', edit: async (payload) => { sent.push(payload); return message; }, delete: async () => message };
  const channel = { send: async (payload) => { sent.push(payload); return message; } };
  const actor = { guild: { id: guildId }, author: { id: 'host' }, user: { id: 'host' }, channel, message, reply: async () => null };
  const originalRandom = Math.random;
  Math.random = () => 0.99;
  try {
    await createLobby(actor);
    await handleButton({ ...actor, customId: 'sk_add_bot' });
    await handleButton({ ...actor, customId: 'sk_start' });
    const statePayload = sent.find((payload) => payload.embeds?.[0]?.toJSON?.().description?.includes('Kata sebelumnya'));
    const startWord = statePayload.embeds[0].toJSON().description.match(/Kata sebelumnya:\n## \*\*(.+?)\*\*/)[1].toLowerCase();
    const replies = [];
    await checkWord({
      guild: { id: guildId }, author: { id: 'bot' }, channel,
      content: `${getLastSyllable(startWord)}zzqq`,
      reply: async (content) => {
        const reply = { content, deleted: false, delete: async function deleteReply() { this.deleted = true; return this; } };
        replies.push(reply);
        return reply;
      },
    });
    assert.match(replies[0].content, /bukan kata KBBI/);
    await new Promise((resolve) => setTimeout(resolve, 2600));
    assert.equal(replies[0].deleted, true);
  } finally {
    Math.random = originalRandom;
    await forceEndGame({ guild: { id: guildId }, author: { id: 'host' }, reply: async () => null });
  }
});
