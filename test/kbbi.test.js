const test = require('node:test');
const assert = require('node:assert/strict');
const { sendKbbiDefinition, normalizeQuery } = require('../src/kbbi');

/**
 * Buat pesan palsu yang menyimpan balasan bot.
 * @returns {object} pesan dengan daftar reply
 */
function makeMessage() {
  const replies = [];
  return {
    replies,
    reply: async (payload) => {
      replies.push(payload);
      return payload;
    },
  };
}

test('normalisasi query membuang karakter di luar huruf', () => {
  assert.equal(normalizeQuery('  Kucing! '), 'kucing');
  assert.equal(normalizeQuery('nasi goreng'), 'nasigoreng');
});

test('c!kbbi menampilkan arti kata yang tersedia', async () => {
  const message = makeMessage();

  await sendKbbiDefinition(message, 'makan');

  assert.equal(typeof message.replies[0], 'object');
  const embed = message.replies[0].embeds[0].toJSON();
  assert.match(embed.title, /makan/);
  assert.match(embed.description, /memasukkan makanan pokok/);
});

test('c!kbbi punya arti untuk kata KBBI umum seperti nasi', async () => {
  const message = makeMessage();

  await sendKbbiDefinition(message, 'nasi');

  const embed = message.replies[0].embeds[0].toJSON();
  assert.match(embed.description, /beras yang sudah dimasak/);
});

test('c!kbbi menolak kata yang tidak ada di KBBI', async () => {
  const message = makeMessage();

  await sendKbbiDefinition(message, 'krab');

  assert.match(message.replies[0], /tidak ada dalam KBBI/);
});

test('c!kbbi membedakan kata tanpa arti dari kata yang tidak ada', async () => {
  const message = makeMessage();

  await sendKbbiDefinition(message, 'amprung');

  assert.match(message.replies[0], /artinya belum tersedia/);
});

test('c!kbbi tanpa argumen memberi format penggunaan', async () => {
  const message = makeMessage();

  await sendKbbiDefinition(message, '');

  assert.match(message.replies[0], /c!kbbi <kata>/);
});
