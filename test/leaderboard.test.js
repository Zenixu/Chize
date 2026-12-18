const test = require('node:test');
const assert = require('node:assert/strict');
const {
  sambungKataRewards,
  triviaRewards,
  tebakKarakterRewards,
  tebakAngkaRewards,
  parseTopArg,
  createSessionId,
} = require('../src/leaderboard/rewards');
const { createFirestoreStore, validateAwardInput } = require('../src/leaderboard/firestoreStore');
const { awardGameRewards, handleTopCommand } = require('../src/leaderboard');

const A = '111111111111111111';
const B = '222222222222222222';
const GUILD = '999999999999999999';

// Fake store in-memory dengan kontrak yang sama seperti firestoreStore:
// awardRewards idempoten per sessionId+userId, getTop terurut menurun.
function createFakeStore() {
  const results = new Set();
  const players = new Map();
  const gameXp = new Map();
  return {
    players,
    async awardRewards({ guildId, sessionId, game, entries }) {
      validateAwardInput({ guildId, sessionId, game, entries });
      const awarded = [];
      const skipped = [];
      for (const entry of entries) {
        const key = `${sessionId}_${entry.userId}`;
        if (results.has(key)) {
          skipped.push(entry.userId);
          continue;
        }
        results.add(key);
        const player = players.get(entry.userId) ?? { xpTotal: 0, coin: 0 };
        player.xpTotal += entry.xp;
        player.coin = Math.max(0, player.coin + entry.coin);
        players.set(entry.userId, player);
        const gk = `${game}_${entry.userId}`;
        gameXp.set(gk, (gameXp.get(gk) ?? 0) + entry.xp);
        awarded.push(entry.userId);
      }
      return { awarded, skipped };
    },
    async getTop({ game }) {
      if (!game) {
        return [...players.entries()]
          .map(([userId, p]) => ({ userId, xp: p.xpTotal, coin: p.coin }))
          .sort((a, b) => b.xp - a.xp).slice(0, 10);
      }
      return [...gameXp.entries()]
        .filter(([key]) => key.startsWith(`${game}_`))
        .map(([key, xp]) => ({ userId: key.slice(game.length + 1), xp, coin: null }))
        .sort((a, b) => b.xp - a.xp).slice(0, 10);
    },
  };
}

test('sambung kata: pemenang 50 XP + 30 coin, peserta lain poin/10', () => {
  const entries = sambungKataRewards({
    playerIds: [A, B],
    points: { [A]: 150, [B]: 87 },
    winnerId: A,
    botEnabled: false,
    completed: true,
  });
  assert.deepEqual(entries, [
    { userId: A, xp: 50, coin: 30, score: 150, won: true },
    { userId: B, xp: 8, coin: 0, score: 87, won: false },
  ]);
});

test('sambung kata lawan bot: hadiah pemenang manusia separuh', () => {
  const [winner] = sambungKataRewards({
    playerIds: [A],
    points: { [A]: 150, bot: 90 },
    winnerId: A,
    botEnabled: true,
    completed: true,
  });
  assert.equal(winner.xp, 25);
  assert.equal(winner.coin, 15);
});

test('sambung kata bot menang: manusia tetap dapat XP peserta, bot tidak dicatat', () => {
  const entries = sambungKataRewards({
    playerIds: [A],
    points: { [A]: 64, bot: 150 },
    winnerId: 'bot',
    botEnabled: true,
    completed: true,
  });
  assert.deepEqual(entries, [{ userId: A, xp: 6, coin: 0, score: 64, won: false }]);
});

test('trivia: XP skala 2/3 dari skor kecepatan, juara bonus 20 XP + 20 coin', () => {
  const entries = triviaRewards({
    playerIds: [A, B],
    scores: new Map([[A, 45], [B, 15]]),
    completed: true,
  });
  // A: 45*2/3=30 + bonus 20; B: 15*2/3=10.
  assert.deepEqual(entries, [
    { userId: A, xp: 50, coin: 20, score: 45, won: true },
    { userId: B, xp: 10, coin: 0, score: 15, won: false },
  ]);
});

test('trivia seri di teratas: keduanya juara', () => {
  const entries = triviaRewards({
    playerIds: [A, B],
    scores: new Map([[A, 30], [B, 30]]),
    completed: true,
  });
  assert.ok(entries.every((entry) => entry.won && entry.coin === 20));
});

test('tebak karakter: 10 XP per benar, juara bonus 20 XP + 20 coin', () => {
  const entries = tebakKarakterRewards({
    playerIds: [A, B],
    scores: new Map([[A, 3], [B, 1]]),
    completed: true,
  });
  assert.deepEqual(entries, [
    { userId: A, xp: 50, coin: 20, score: 3, won: true },
    { userId: B, xp: 10, coin: 0, score: 1, won: false },
  ]);
});

test('tebak angka: bonus kecepatan penuh dalam 3 tebakan, lalu menyusut', () => {
  const fast = tebakAngkaRewards({
    playerIds: [A, B], winnerId: A, guesses: 2, completed: true,
  });
  assert.deepEqual(fast[0], { userId: A, xp: 50, coin: 30, score: 49, won: true });
  assert.deepEqual(fast[1], { userId: B, xp: 0, coin: 0, score: 0, won: false });

  const slow = tebakAngkaRewards({
    playerIds: [A, B], winnerId: A, guesses: 13, completed: true,
  });
  // Bonus habis setelah 13 tebakan: XP dasar 30, coin dasar 20.
  assert.equal(slow[0].xp, 30);
  assert.equal(slow[0].coin, 20);
});

test('game batal/dihentikan paksa tidak memberi hadiah di semua game', () => {
  assert.deepEqual(sambungKataRewards({
    playerIds: [A], points: { [A]: 150 }, winnerId: A, botEnabled: false, completed: false,
  }), []);
  assert.deepEqual(triviaRewards({
    playerIds: [A], scores: new Map([[A, 45]]), completed: false,
  }), []);
  assert.deepEqual(tebakKarakterRewards({
    playerIds: [A], scores: new Map([[A, 5]]), completed: false,
  }), []);
  assert.deepEqual(tebakAngkaRewards({
    playerIds: [A], winnerId: A, guesses: 1, completed: false,
  }), []);
});

test('parse argumen c!top hanya menerima total atau game yang dikenal', () => {
  assert.deepEqual(parseTopArg(''), { ok: true, game: null });
  assert.deepEqual(parseTopArg(' sk '), { ok: true, game: 'sk' });
  assert.deepEqual(parseTopArg('TRIVIA'), { ok: true, game: 'trivia' });
  assert.deepEqual(parseTopArg('tk'), { ok: true, game: 'tk' });
  assert.deepEqual(parseTopArg('ta'), { ok: true, game: 'ta' });
  assert.equal(parseTopArg('ship').ok, false);
  assert.equal(parseTopArg('../../etc').ok, false);
  assert.equal(parseTopArg('sk extra').ok, false);
});

test('sessionId unik dan aman untuk ID dokumen', () => {
  const one = createSessionId(GUILD, 'sk');
  const two = createSessionId(GUILD, 'sk');
  assert.notEqual(one, two);
  assert.match(one, /^[A-Za-z0-9_-]+$/);
});

test('idempotensi: sesi yang sama tidak memberi hadiah dua kali', async () => {
  const store = createFakeStore();
  const input = {
    guildId: GUILD,
    sessionId: createSessionId(GUILD, 'ta'),
    game: 'ta',
    entries: tebakAngkaRewards({ playerIds: [A, B], winnerId: A, guesses: 2, completed: true }),
  };
  const first = await awardGameRewards(input, store);
  const second = await awardGameRewards(input, store);
  assert.deepEqual(first.awarded.sort(), [A, B].sort());
  assert.deepEqual(second.awarded, []);
  assert.deepEqual(second.skipped.sort(), [A, B].sort());
  assert.equal(store.players.get(A).xpTotal, 50);
  assert.equal(store.players.get(A).coin, 30);
});

test('kegagalan store tidak melempar error ke akhir game', async () => {
  const broken = {
    awardRewards: async () => { throw new Error('firestore down'); },
    getTop: async () => { throw new Error('firestore down'); },
  };
  const result = await awardGameRewards({
    guildId: GUILD,
    sessionId: createSessionId(GUILD, 'sk'),
    game: 'sk',
    entries: [{ userId: A, xp: 50, coin: 30, score: 150, won: true }],
  }, broken);
  assert.equal(result, null);
});

test('validasi input award menolak ID dan nilai tidak valid', () => {
  const base = {
    guildId: GUILD,
    sessionId: 'sesi_1',
    game: 'sk',
    entries: [{ userId: A, xp: 1, coin: 0, score: 0, won: false }],
  };
  assert.doesNotThrow(() => validateAwardInput(base));
  assert.throws(() => validateAwardInput({ ...base, guildId: 'bukan-angka' }));
  assert.throws(() => validateAwardInput({ ...base, game: 'ship' }));
  assert.throws(() => validateAwardInput({
    ...base,
    entries: [{ userId: A, xp: -5, coin: 0, score: 0, won: false }],
  }));
});

test('tanpa kredensial env, store Firestore nonaktif (null)', () => {
  assert.equal(createFirestoreStore({ env: {} }), null);
  assert.equal(createFirestoreStore({
    env: { FIREBASE_SERVICE_ACCOUNT_JSON: '  ', FIREBASE_SERVICE_ACCOUNT_PATH: '' },
  }), null);
});

function fakeTopMessage() {
  const replies = [];
  return {
    guild: { id: GUILD },
    author: { id: A, bot: false },
    reply: async (payload) => { replies.push(payload); },
    replies,
  };
}

test('c!top saat papan skor nonaktif membalas santai', async () => {
  const msg = fakeTopMessage();
  assert.equal(await handleTopCommand(msg, '', null), true);
  assert.match(msg.replies[0], /belum aktif/);
});

test('c!top argumen tidak dikenal membalas format', async () => {
  const msg = fakeTopMessage();
  await handleTopCommand(msg, 'ship', createFakeStore());
  assert.match(msg.replies[0], /c!top sk\|trivia\|tk\|ta/);
});

test('c!top menampilkan peringkat dari store', async () => {
  const store = createFakeStore();
  await awardGameRewards({
    guildId: GUILD,
    sessionId: createSessionId(GUILD, 'tk'),
    game: 'tk',
    entries: tebakKarakterRewards({
      playerIds: [A, B],
      scores: new Map([[A, 3], [B, 1]]),
      completed: true,
    }),
  }, store);
  const msg = fakeTopMessage();
  await handleTopCommand(msg, '', store);
  const embed = msg.replies[0].embeds[0];
  assert.match(embed.data.description, new RegExp(`1\\. <@${A}> — \\*\\*50 XP\\*\\*`));
  assert.match(embed.data.description, new RegExp(`2\\. <@${B}> — \\*\\*10 XP\\*\\*`));
});
