const test = require('node:test');
const assert = require('node:assert/strict');
const { sendHelp, sendMusicHelp } = require('../src/menu');

/**
 * Pesan palsu untuk test help.
 * @returns {object} pesan dengan daftar balasan
 */
function makeMessage() {
  const replies = [];
  return { replies, reply: async (payload) => { replies.push(payload); return payload; } };
}

test('sendHelp tanpa topik menampilkan pilihan action, game, music, dan kbbi', async () => {
  const message = makeMessage();
  await sendHelp(message, '');
  const embed = message.replies[0].embeds[0].toJSON();

  assert.match(embed.title, /help — Chize/);
  assert.deepEqual(
    embed.fields.map((field) => field.name),
    ['Action', 'Minigame', 'Music', 'KBBI'],
  );
  assert.match(embed.fields[0].value, /c!hug/);
  assert.match(embed.fields[0].value, /Contoh: `c!hug @user`/);
});

test('sendHelp mencantumkan command tk', async () => {
  const message = makeMessage();
  await sendHelp(message, '');
  const embed = message.replies[0].embeds[0].toJSON();
  assert.match(embed.fields.find((field) => field.name === 'Minigame').value, /c!help tk/);
});

test('sendHelp topik action dan trivia tersedia', async () => {
  const actionMessage = makeMessage();
  await sendHelp(actionMessage, 'action');
  const actionEmbed = actionMessage.replies[0].embeds[0].toJSON();
  assert.match(actionEmbed.title, /help action/);

  const triviaMessage = makeMessage();
  await sendHelp(triviaMessage, 'trivia');
  const triviaEmbed = triviaMessage.replies[0].embeds[0].toJSON();
  assert.match(triviaEmbed.title, /help trivia/);
});

test('sendHelp topik music meneruskan ke help music', async () => {
  const message = makeMessage();
  await sendHelp(message, 'music');
  const embed = message.replies[0].embeds[0].toJSON();

  assert.match(embed.title, /help music/);
  assert.match(embed.fields.map((field) => field.value).join(' '), /c!play/);
});

test('sendMusicHelp mencantumkan kontrol dan tombol', async () => {
  const message = makeMessage();
  await sendMusicHelp(message);
  const embed = message.replies[0].embeds[0].toJSON();

  assert.match(embed.fields[0].value, /c!p/);
  assert.match(embed.fields[1].value, /skip/);
  assert.match(embed.fields[1].value, /c!join/);
  assert.match(embed.fields[2].value, /langsung diputar/);
});
