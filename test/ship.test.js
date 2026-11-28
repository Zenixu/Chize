const test = require('node:test');
const assert = require('node:assert/strict');
const {
  calculateScore,
  getVerdict,
  buildCardSvg,
  buildShipPayload,
  handleShip,
} = require('../src/games/ship');

/**
 * Buat user palsu untuk test.
 * @param {string} id ID user
 * @param {boolean} bot apakah user adalah bot
 * @returns {object} user palsu
 */
function makeUser(id, bot = false) {
  return {
    id,
    bot,
    displayAvatarURL: () => `https://cdn.discordapp.com/avatars/${id}/hash.png`,
  };
}

/**
 * Buat pesan palsu dengan mention.
 * @param {Array<object>} users user yang di-tag
 * @returns {object} pesan palsu
 */
function makeMessage(users, options = {}) {
  const replies = [];
  const typing = [];
  const members = options.members ?? [];
  const hasDuplicate = users.length !== new Set(users.map((user) => user.id)).size;
  const collection = hasDuplicate
    ? { values: () => users.values() }
    : new Map(users.map((user) => [user.id, user]));
  return {
    author: options.author ?? makeUser('author'),
    content: options.content ?? 'c!ship @user',
    guild: {
      members: {
        cache: new Map(members.map((member) => [member.id, member])),
        ...(options.fetchMembers ? { fetch: options.fetchMembers } : {}),
      },
    },
    mentions: { users: collection },
    channel: { sendTyping: async () => { typing.push(true); } },
    reply: async (payload) => { replies.push(payload); return payload; },
    replies,
    typing,
  };
}

const deps = {
  fetchAvatar: async () => 'QUJD',
  render: (svg) => Buffer.from(svg),
};

test('skor ship stabil dan urutan mention tidak mengubah hasil', () => {
  assert.equal(calculateScore('111', '222'), calculateScore('111', '222'));
  assert.equal(calculateScore('111', '222'), calculateScore('222', '111'));
  const score = calculateScore('111', '222');
  assert.ok(score >= 0 && score <= 100);
});

test('enam tier kena di batas atas dan bawah', () => {
  const expected = [
    [0, 'strangers'], [19, 'strangers'],
    [20, 'acquaintances'], [39, 'acquaintances'],
    [40, 'friends'], [59, 'friends'],
    [60, 'best friends'], [79, 'best friends'],
    [80, 'as lovers'], [94, 'as lovers'],
    [95, 'meant to be'], [100, 'meant to be'],
  ];
  for (const [score, label] of expected) {
    assert.equal(getVerdict(score).label, label, `skor ${score}`);
  }
});

test('SVG kartu memuat avatar, skor, dan label', () => {
  const svg = buildCardSvg('QUJD', 'REVG', 87, 'as lovers');
  assert.match(svg, /data:image\/png;base64,QUJD/);
  assert.match(svg, /data:image\/png;base64,REVG/);
  assert.match(svg, /87%/);
  assert.match(svg, /as lovers/);
});

test('payload memakai kartu PNG bila avatar dan render berhasil', async () => {
  const payload = await buildShipPayload(makeUser('111'), makeUser('222'), deps);
  assert.equal(payload.files.length, 1);
  assert.match(payload.files[0].attachment.toString(), /87%|strangers|acquaintances|friends|as lovers|meant to be/);
  assert.equal(payload.content, undefined);
  assert.deepEqual(payload.allowedMentions, { parse: [] });
});

test('payload jatuh ke embed bila render gagal', async () => {
  const payload = await buildShipPayload(makeUser('111'), makeUser('222'), {
    ...deps,
    render: () => null,
  });
  assert.equal(payload.embeds.length, 1);
  assert.equal(payload.files, undefined);
  const embed = payload.embeds[0].toJSON();
  assert.equal(embed.fields, undefined);
  assert.equal(embed.footer, undefined);
  assert.match(embed.description, /best friends|strangers|friends|as lovers|meant to be|acquaintances/);
});

test('pasangan khusus selalu dapat 98', () => {
  const a = '1494654418874929353';
  const b = '798916044546113546';
  assert.equal(calculateScore(a, b), 98);
  assert.equal(calculateScore(b, a), 98);
  assert.equal(getVerdict(98).label, 'meant to be');
});

test('handleShip menolak format dan mention tidak valid', async () => {
  const cases = [
    makeMessage([], { content: 'c!ship' }),
    makeMessage([makeUser('111'), makeUser('111')], { content: 'c!ship @a @a' }),
    makeMessage([makeUser('111'), makeUser('222', true)], { content: 'c!ship @a @b' }),
    makeMessage([makeUser('author')], { content: 'c!ship @author', author: makeUser('author') }),
    makeMessage([makeUser('111', true)], { content: 'c!ship @bot' }),
  ];
  for (const message of cases) {
    await handleShip(message, deps);
    assert.match(String(message.replies[0]), /(Format|bot|diri sendiri|berbeda)/);
    assert.equal(message.typing.length, 1);
  }
});

test('c!ship @user memasangkan author dengan user yang di-tag', async () => {
  const author = makeUser('author');
  const target = makeUser('111');
  const message = makeMessage([target], { content: 'c!ship @target', author });
  await handleShip(message, { ...deps, render: () => null });
  assert.equal(message.replies[0].embeds.length, 1);
  assert.match(JSON.stringify(message.replies[0]), /<@author>/);
  assert.match(JSON.stringify(message.replies[0]), /<@111>/);
});

test('c!ship random mengambil user acak dari guild', async () => {
  const author = makeUser('author');
  const member = makeUser('333');
  const message = makeMessage([], {
    content: 'c!ship random',
    author,
    members: [makeUser('author'), member, makeUser('444', true)],
  });
  await handleShip(message, { ...deps, render: () => null });
  assert.equal(message.replies[0].embeds.length, 1);
  assert.match(JSON.stringify(message.replies[0]), /<@333>/);
});

test('c!ship random memakai fetch saat cache kosong', async () => {
  const author = makeUser('author');
  const member = makeUser('555');
  const message = makeMessage([], {
    content: 'c!ship random',
    author,
    fetchMembers: async () => new Map([
      ['author', author],
      ['555', { id: '555', user: member }],
    ]),
  });
  await handleShip(message, { ...deps, render: () => null });
  assert.equal(message.replies[0].embeds.length, 1);
  assert.match(JSON.stringify(message.replies[0]), /<@555>/);
});

test('c!ship random menjelaskan kegagalan fetch member', async () => {
  const message = makeMessage([], {
    content: 'c!ship random',
    author: makeUser('author'),
    fetchMembers: async () => { throw new Error('Missing Access'); },
  });
  await handleShip(message, deps);
  assert.match(message.replies[0], /Server Members Intent/);
});

test('c!ship random menolak guild tanpa member lain', async () => {
  const author = makeUser('author');
  const message = makeMessage([], {
    content: 'c!ship random',
    author,
    members: [author, makeUser('bot', true)],
  });
  await handleShip(message, deps);
  assert.match(message.replies[0], /Tidak ada member lain/);
});

test('embed fallback hanya memuat skor, label, dan tagline', async () => {
  const payload = await buildShipPayload(makeUser('111'), makeUser('222'), {
    fetchAvatar: async () => 'QUJD',
    render: () => null,
  });
  const embed = payload.embeds[0].toJSON();
  assert.match(embed.title, /Ship/);
  assert.match(embed.description, /<@111>/);
  assert.match(embed.description, /<@222>/);
  assert.equal(embed.fields, undefined);
  assert.equal(embed.footer, undefined);
});

test('handleShip membalas kartu untuk dua user valid', async () => {
  const message = makeMessage([makeUser('111'), makeUser('222')], { content: 'c!ship @a @b' });
  await handleShip(message, deps);
  assert.equal(message.replies.length, 1);
  assert.equal(message.replies[0].files.length, 1);
});
