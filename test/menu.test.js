const test = require('node:test');
const assert = require('node:assert/strict');
const {
  sendHelp,
  sendMusicHelp,
  sendMenu,
  sendInformation,
  sendUpdateInfo,
  sendTebakAngkaHelp,
  sendShipHelp,
  sendTodHelp,
  sendAskHelp,
} = require('../src/menu');

/**
 * Pesan palsu untuk test help.
 * @returns {object} pesan dengan daftar balasan
 */
function makeMessage() {
  const replies = [];
  return { replies, reply: async (payload) => { replies.push(payload); return payload; } };
}

test('sendHelp tanpa topik tidak menampilkan kbbi', async () => {
  const message = makeMessage();
  await sendHelp(message, '');
  const embed = message.replies[0].embeds[0].toJSON();

  assert.match(embed.title, /help — Chize/);
  assert.deepEqual(
    embed.fields.map((field) => field.name),
    ['Action', 'Minigame', 'Music'],
  );
  assert.doesNotMatch(JSON.stringify(embed), /kbbi/i);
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

test('sendMenu menampilkan kbbi, tebak angka, information, dan update', async () => {
  const message = makeMessage();
  await sendMenu(message);
  const embed = message.replies[0].embeds[0].toJSON();
  const serialized = JSON.stringify(embed);

  assert.match(serialized, /c!kbbi/);
  assert.match(serialized, /c!ta/);
  assert.match(serialized, /c!ship/);
  assert.match(serialized, /c!tod/);
  assert.match(serialized, /c!ask/);
  assert.match(serialized, /c!information/);
  assert.match(serialized, /c!update/);
});

test('sendInformation mencantumkan pembuat dan deskripsi bot', async () => {
  const message = makeMessage();
  await sendInformation(message);
  const embed = message.replies[0].embeds[0].toJSON();
  const serialized = JSON.stringify(embed);

  assert.match(serialized, /@aruthtale/);
  assert.match(serialized, /@zennrch/);
  assert.match(serialized, /instagram\.com\/aruthtale/);
  assert.match(serialized, /tiktok\.com\/@aruthtale/);
  assert.match(embed.description, /mini games dan music/);
});

test('sendUpdateInfo menampilkan daftar pembaruan', async () => {
  const message = makeMessage();
  await sendUpdateInfo(message);
  const embed = message.replies[0].embeds[0].toJSON();

  assert.match(embed.description, /c!ta/);
  assert.match(embed.description, /c!update/);
});

test('topik help ta, ship, tod, dan ask tersedia', async () => {
  const cases = [
    [sendTebakAngkaHelp, /help ta/, /hard \(1–200\)/],
    [sendShipHelp, /help ship/, /c!ship random/],
    [sendTodHelp, /help tod/, /18\+/],
    [sendAskHelp, /help ask/, /Cooldown 10 detik/],
  ];
  for (const [sender, title, body] of cases) {
    const message = makeMessage();
    await sender(message);
    const embed = message.replies[0].embeds[0].toJSON();
    assert.match(embed.title, title);
    assert.match(JSON.stringify(embed), body);
  }
});
