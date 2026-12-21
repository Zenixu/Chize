const test = require('node:test');
const assert = require('node:assert/strict');
const {
  sambungKataRewards,
  triviaRewards,
  tebakKarakterRewards,
  tebakAngkaRewards,
  parseTopArg,
  createSessionId,
  rewardInfoText,
  formatRewardAnnouncement,
} = require('../src/leaderboard/rewards');
const { createFirestoreStore, validateAwardInput } = require('../src/leaderboard/firestoreStore');
const {
  awardGameRewards, handleTopCommand, handleProfileCommand,
  formatRewardAnnouncement: formatFromIndex,
} = require('../src/leaderboard');
const {
  levelForXp, winRate, favoriteGame, normalizeGameStats, summarizeProfile,
} = require('../src/leaderboard/profile');

const A = '111111111111111111';
const B = '222222222222222222';
const GUILD = '999999999999999999';

// Fake store in-memory dengan kontrak yang sama seperti firestoreStore:
// awardRewards idempoten per sessionId+userId, getTop terurut menurun.
function createFakeStore() {
  const results = new Set();
  const players = new Map();
  const gameXp = new Map();
  const stats = new Map();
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
        const xpBefore = player.xpTotal;
        player.xpTotal += entry.xp;
        player.coin = Math.max(0, player.coin + entry.coin);
        players.set(entry.userId, player);
        const gk = `${game}_${entry.userId}`;
        gameXp.set(gk, (gameXp.get(gk) ?? 0) + entry.xp);
        const stat = stats.get(gk) ?? { played: 0, won: 0, xpEarned: 0, bestScore: 0 };
        stat.played += 1;
        stat.won += entry.won ? 1 : 0;
        stat.xpEarned += entry.xp;
        stat.bestScore = Math.max(stat.bestScore, entry.score);
        stats.set(gk, stat);
        const levelBefore = levelForXp(xpBefore).level;
        const levelAfter = levelForXp(player.xpTotal).level;
        awarded.push({
          userId: entry.userId,
          xp: entry.xp,
          coin: entry.coin,
          xpTotal: player.xpTotal,
          coinTotal: player.coin,
          levelBefore,
          levelAfter,
          leveledUp: levelAfter > levelBefore,
        });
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
    async getProfile({ userId }) {
      const games = {};
      for (const game of ['sk', 'trivia', 'tk', 'ta']) {
        const stat = stats.get(`${game}_${userId}`);
        if (stat) games[game] = { ...stat };
      }
      const player = players.get(userId);
      if (!player) {
        return {
          exists: false, xpTotal: 0, coin: 0, rank: null,
          equippedTitle: null, equippedBadge: null, games,
        };
      }
      const above = [...players.values()].filter((p) => p.xpTotal > player.xpTotal).length;
      return {
        exists: true,
        xpTotal: player.xpTotal,
        coin: player.coin,
        rank: above + 1,
        equippedTitle: player.equippedTitle ?? null,
        equippedBadge: player.equippedBadge ?? null,
        games,
      };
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
  assert.deepEqual(parseTopArg(''), { ok: true, game: null, music: false });
  assert.deepEqual(parseTopArg('total'), { ok: true, game: null, music: false });
  assert.deepEqual(parseTopArg('music'), { ok: true, game: null, music: true });
  assert.deepEqual(parseTopArg(' sk '), { ok: true, game: 'sk', music: false });
  assert.deepEqual(parseTopArg('TRIVIA'), { ok: true, game: 'trivia', music: false });
  assert.deepEqual(parseTopArg('tk'), { ok: true, game: 'tk', music: false });
  assert.deepEqual(parseTopArg('ta'), { ok: true, game: 'ta', music: false });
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
  assert.deepEqual(first.awarded.map((row) => row.userId).sort(), [A, B].sort());
  assert.deepEqual(
    first.awarded.find((row) => row.userId === A),
    {
      userId: A, xp: 50, coin: 30, xpTotal: 50, coinTotal: 30,
      levelBefore: 1, levelAfter: 1, leveledUp: false,
    },
  );
  // Kedua kali idempoten: tidak ada hadiah baru, jadi tidak ada pengumuman.
  assert.deepEqual(second.awarded, []);
  assert.equal(formatRewardAnnouncement(second.awarded), '');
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
  assert.match(msg.replies[0], /c!top music\|sk\|trivia\|tk\|ta/);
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

test('level dari XP: 0 XP level 1, ambang level berikutnya kuadrat', () => {
  const zero = levelForXp(0);
  assert.equal(zero.level, 1);
  assert.equal(zero.progress, 0);
  assert.equal(zero.nextLevelXp, 100);
  assert.equal(zero.xpToNextLevel, 100);
  assert.equal(zero.progressBar, '▱'.repeat(10));

  assert.equal(levelForXp(99).level, 1);
  assert.equal(levelForXp(100).level, 2);
  assert.equal(levelForXp(399).level, 2);
  assert.equal(levelForXp(400).level, 3);

  const halfway = levelForXp(250); // level 2: 100..400, tepat tengah
  assert.equal(halfway.level, 2);
  assert.equal(halfway.progress, 0.5);
  assert.equal(halfway.progressBar, '▰'.repeat(5) + '▱'.repeat(5));
  assert.equal(halfway.xpToNextLevel, 150);

  // Input aneh tidak menghasilkan progress negatif atau di atas 100%.
  assert.equal(levelForXp(-50).level, 1);
  assert.equal(levelForXp(undefined).xpTotal, 0);
  assert.ok(levelForXp(10 ** 9).progress <= 1);
});

test('win rate dan game favorit', () => {
  assert.equal(winRate(0, 0), 0);
  assert.equal(winRate(1, 4), 25);
  assert.equal(winRate(2, 3), 67);
  assert.equal(winRate(5, 5), 100);

  const games = normalizeGameStats({
    sk: { played: 4, won: 1, xpEarned: 80, bestScore: 150 },
    trivia: { played: 2, won: 2, xpEarned: 80, bestScore: 45 },
  });
  // XP seri: yang lebih sering main jadi favorit.
  assert.equal(favoriteGame(games), 'sk');
  assert.equal(favoriteGame(normalizeGameStats({})), null);
  // Game yang belum dimainkan tetap ada dengan nilai 0.
  assert.deepEqual(games.tk, { played: 0, won: 0, xpEarned: 0, bestScore: 0 });
});

test('ringkasan profil kosong ramah, bukan error', () => {
  const summary = summarizeProfile(null);
  assert.equal(summary.exists, false);
  assert.equal(summary.level.level, 1);
  assert.equal(summary.xpTotal, 0);
  assert.equal(summary.coin, 0);
  assert.equal(summary.rank, null);
  assert.equal(summary.totals.played, 0);
  assert.equal(summary.favoriteGame, null);
  assert.equal(summary.equippedTitle, null);
});

function fakeProfileMessage({ author, mentioned = null } = {}) {
  const replies = [];
  const sender = author ?? {
    id: A, bot: false, username: 'zennn', globalName: 'Zennn',
    displayAvatarURL: () => 'https://cdn.example/avatar.png',
  };
  return {
    guild: { id: GUILD },
    author: sender,
    member: { displayName: sender.globalName ?? sender.username },
    mentions: {
      users: { first: () => mentioned },
      members: { first: () => (mentioned ? { id: mentioned.id, displayName: mentioned.globalName } : null) },
    },
    reply: async (payload) => { replies.push(payload); },
    replies,
  };
}

test('c!profile menampilkan profil ringkas tanpa menang/win rate/rincian game', async () => {
  const store = createFakeStore();
  await awardGameRewards({
    guildId: GUILD,
    sessionId: createSessionId(GUILD, 'sk'),
    game: 'sk',
    entries: sambungKataRewards({
      playerIds: [A, B], points: { [A]: 150, [B]: 87 },
      winnerId: A, botEnabled: false, completed: true,
    }),
  }, store);
  await awardGameRewards({
    guildId: GUILD,
    sessionId: createSessionId(GUILD, 'ta'),
    game: 'ta',
    entries: tebakAngkaRewards({ playerIds: [A, B], winnerId: B, guesses: 4, completed: true }),
  }, store);

  const msg = fakeProfileMessage();
  assert.equal(await handleProfileCommand(msg, '', store), true);
  const embed = msg.replies[0].embeds[0];
  assert.equal(msg.replies[0].allowedMentions.parse.length, 0);
  assert.match(embed.data.title, /Zennn/);
  assert.equal(embed.data.thumbnail.url, 'https://cdn.example/avatar.png');
  const fields = Object.fromEntries(embed.data.fields.map((f) => [f.name, f.value]));
  assert.match(fields['Level 1'], /50 \/ 100 XP • kurang 50 XP lagi/);
  assert.match(fields.Coin, /30/);
  // B punya XP lebih banyak (8 + 48), jadi A peringkat 2.
  assert.equal(fields.Peringkat, '**#2**');
  assert.equal(fields['Total main'], '**2**');
  assert.equal(embed.data.description, undefined);
  // Tampilan simple: hanya level + coin/peringkat/total main, tanpa
  // game favorit, menang, win rate, rincian per game, dan footer.
  assert.deepEqual(
    embed.data.fields.map((f) => f.name),
    ['Level 1', 'Coin', 'Peringkat', 'Total main'],
  );
  const rendered = JSON.stringify(embed.data);
  assert.doesNotMatch(rendered, /favorit|menang|win rate|skor terbaik/i);
  assert.equal(embed.data.footer, undefined);
});

test('c!profile @user menampilkan profil yang di-mention', async () => {
  const store = createFakeStore();
  const other = {
    id: B, bot: false, username: 'teman', globalName: 'Teman',
    displayAvatarURL: () => 'https://cdn.example/teman.png',
  };
  const msg = fakeProfileMessage({ mentioned: other });
  await handleProfileCommand(msg, `<@${B}>`, store);
  const embed = msg.replies[0].embeds[0];
  assert.match(embed.data.title, /Teman/);
  // Belum punya data: profil kosong yang ramah.
  assert.match(embed.data.description, /belum pernah main/);
  const fields = Object.fromEntries(embed.data.fields.map((f) => [f.name, f.value]));
  assert.match(fields['Level 1'], /0 \/ 100 XP/);
  assert.match(fields.Coin, /0/);
  assert.equal(fields.Peringkat, 'belum berperingkat');
  assert.equal(fields['Total main'], '**0**');
  assert.doesNotMatch(JSON.stringify(embed.data), /menang|win rate/i);
});

test('c!profile menolak bot dan argumen tidak dikenal', async () => {
  const store = createFakeStore();
  const botUser = { id: B, bot: true, username: 'botlain', globalName: 'BotLain' };
  const botMsg = fakeProfileMessage({ mentioned: botUser });
  await handleProfileCommand(botMsg, `<@${B}>`, store);
  assert.match(botMsg.replies[0], /bot nggak punya profil/);

  const badMsg = fakeProfileMessage();
  await handleProfileCommand(badMsg, 'bukan-mention', store);
  assert.match(badMsg.replies[0], /c!profile @user/);

  const extraMsg = fakeProfileMessage({
    mentioned: { id: B, bot: false, username: 'teman', globalName: 'Teman' },
  });
  await handleProfileCommand(extraMsg, `<@${B}> ekstra`, store);
  assert.match(extraMsg.replies[0], /formatnya/);
});

test('c!profile saat papan skor nonaktif membalas santai', async () => {
  const msg = fakeProfileMessage();
  assert.equal(await handleProfileCommand(msg, '', null), true);
  assert.match(msg.replies[0], /belum aktif/);
});

test('getProfile Firestore: dokumen, statistik, peringkat count, gelar/badge', async () => {
  const playerData = {
    xpTotal: 250, coin: 75, equippedTitle: 'Raja Sambung Kata', equippedBadge: '🏆',
  };
  const statsDocs = [
    { id: 'sk', data: () => ({ played: 4, won: 2, xpEarned: 150, bestScore: 150 }) },
    { id: 'ship', data: () => ({ played: 9, won: 9, xpEarned: 999, bestScore: 100 }) },
  ];
  const db = {
    collection: () => ({
      doc: () => ({
        collection: () => ({
          doc: () => ({
            get: async () => ({ exists: true, data: () => playerData }),
            collection: () => ({ get: async () => ({ docs: statsDocs }) }),
          }),
          where: (field, op, value) => {
            assert.equal(field, 'xpTotal');
            assert.equal(op, '>');
            assert.equal(value, 250);
            return { count: () => ({ get: async () => ({ data: () => ({ count: 2 }) }) }) };
          },
        }),
      }),
    }),
  };
  const store = createFirestoreStore({ db });
  const profile = await store.getProfile({ guildId: GUILD, userId: A });
  assert.equal(profile.exists, true);
  assert.equal(profile.xpTotal, 250);
  assert.equal(profile.coin, 75);
  assert.equal(profile.rank, 3);
  assert.equal(profile.equippedTitle, 'Raja Sambung Kata');
  assert.deepEqual(profile.games.sk, { played: 4, won: 2, xpEarned: 150, bestScore: 150 });
  assert.equal(profile.games.ship, undefined);

  await assert.rejects(() => store.getProfile({ guildId: GUILD, userId: 'bukan-angka' }));
});


test('pengumuman hadiah: format, total terbaru, naik level, urutan XP', () => {
  const text = formatRewardAnnouncement([
    {
      userId: B, xp: 8, coin: 0, xpTotal: 8, coinTotal: 0,
      levelBefore: 1, levelAfter: 1, leveledUp: false,
    },
    {
      userId: A, xp: 50, coin: 30, xpTotal: 320, coinTotal: 85,
      levelBefore: 2, levelAfter: 3, leveledUp: true,
    },
    // 0 XP 0 coin tidak ditampilkan.
    {
      userId: '333333333333333333', xp: 0, coin: 0, xpTotal: 0, coinTotal: 0,
      levelBefore: 1, levelAfter: 1, leveledUp: false,
    },
  ]);
  assert.equal(text, [
    '🎁 Hadiah game ini:',
    `<@${A}> +50 XP • +30 coin (total 320 XP • 🪙 85) 🎉 naik ke level 3!`,
    `<@${B}> +8 XP (total 8 XP • 🪙 0)`,
  ].join('\n'));
  // Formatter yang sama diekspor dari index layanan.
  assert.equal(formatFromIndex, formatRewardAnnouncement);
});

test('pengumuman hadiah kosong bila tidak ada yang dapat apa-apa', () => {
  assert.equal(formatRewardAnnouncement(null), '');
  assert.equal(formatRewardAnnouncement(undefined), '');
  assert.equal(formatRewardAnnouncement([]), '');
  assert.equal(formatRewardAnnouncement([
    { userId: A, xp: 0, coin: 0, xpTotal: 10, coinTotal: 5 },
  ]), '');
  // Tanpa total terbaru, pengumuman tetap tampil tanpa kurung total.
  assert.equal(
    formatRewardAnnouncement([{ userId: A, xp: 10, coin: 0 }]),
    `🎁 Hadiah game ini:\n<@${A}> +10 XP`,
  );
});

test('award mengembalikan total dan naik level; nonaktif/gagal kosong', async () => {
  const store = createFakeStore();
  store.players.set(A, { xpTotal: 80, coin: 55 });
  const result = await awardGameRewards({
    guildId: GUILD,
    sessionId: createSessionId(GUILD, 'sk'),
    game: 'sk',
    entries: [{ userId: A, xp: 50, coin: 30, score: 150, won: true }],
  }, store);
  assert.deepEqual(result.awarded, [{
    userId: A, xp: 50, coin: 30, xpTotal: 130, coinTotal: 85,
    levelBefore: 1, levelAfter: 2, leveledUp: true,
  }]);
  assert.match(
    formatRewardAnnouncement(result.awarded),
    /naik ke level 2!/,
  );

  // Store nonaktif: null, jadi game tidak mengumumkan hadiah palsu.
  const inactive = await awardGameRewards({
    guildId: GUILD,
    sessionId: createSessionId(GUILD, 'sk'),
    game: 'sk',
    entries: [{ userId: A, xp: 50, coin: 30, score: 150, won: true }],
  }, null);
  assert.equal(inactive, null);
  assert.equal(formatRewardAnnouncement(inactive?.awarded), '');
});

test('info hadiah lobby tiap game kompetitif', () => {
  assert.match(rewardInfoText('sk'), /pemenang \+50 XP & \+30 coin \(lawan bot separuh\)/);
  assert.match(rewardInfoText('trivia'), /jawaban benar \+3–10 XP/);
  assert.match(rewardInfoText('trivia'), /juara sesi bonus \+20 XP & \+20 coin/);
  assert.match(rewardInfoText('tk'), /\+10 XP per jawaban benar/);
  assert.match(rewardInfoText('ta'), /pemenang \+30–50 XP & \+20–30 coin/);
  for (const game of ['sk', 'trivia', 'tk', 'ta']) {
    assert.match(rewardInfoText(game), /Hadiahnya tampil di akhir game\./);
  }
  assert.equal(rewardInfoText('ship'), '');
});
