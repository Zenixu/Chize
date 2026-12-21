const test = require('node:test');
const assert = require('node:assert/strict');
const { ApplicationCommandOptionType, MessageFlags } = require('discord.js');
const {
  DISCORD_MAX_GLOBAL_COMMANDS,
  GAMES_SELECT_CUSTOM_ID,
  GAME_CATALOG,
  GAME_SLASH_COMMAND_NAMES,
  findGame,
  buildGamesMenuPayload,
  sendGamesMenu,
  gameSlashCommands,
  registerGameSlashCommands,
  handleGameSlashCommand,
  handleGamesInteraction,
} = require('../src/games/menu');
const { MUSIC_SLASH_COMMAND_NAMES } = require('../src/music/handlers/slash');

function makeSlashInteraction({ commandName, subcommand = null, nama = null }) {
  const replies = [];
  return {
    replies,
    commandName,
    isChatInputCommand: () => true,
    options: {
      getSubcommand: () => subcommand,
      getString: (key) => (key === 'nama' ? nama : null),
    },
    reply: async (payload) => {
      replies.push(payload);
      return payload;
    },
  };
}

function makeSelectInteraction({ customId = GAMES_SELECT_CUSTOM_ID, values = [], isSelect = true }) {
  const replies = [];
  return {
    replies,
    customId,
    values,
    isStringSelectMenu: () => isSelect,
    reply: async (payload) => {
      replies.push(payload);
      return payload;
    },
  };
}

test('buildGamesMenuPayload: memuat kategori Board, Kartu, Tebak-tebakan, Leaderboard dan status Segera', () => {
  const payload = buildGamesMenuPayload();
  const embed = payload.embeds[0].toJSON();

  assert.match(embed.title, /Menu Game/i);
  assert.deepEqual(
    embed.fields.map((field) => field.name),
    ['🎲 Board', '🃏 Kartu', '🧩 Tebak-tebakan', '🏆 Leaderboard'],
  );

  const [board, kartu, tebak, leaderboard] = embed.fields;
  assert.match(board.value, /\*\*Ular Tangga\*\* — `Tersedia`/);
  for (const name of ['Ludo', 'Dam']) {
    assert.match(board.value, new RegExp(`\\*\\*${name}\\*\\* — \`Segera\``));
  }
  for (const name of ['Remi', 'Cangkulan', 'Domino']) {
    assert.match(kartu.value, new RegExp(`\\*\\*${name}\\*\\* — \`Segera\``));
  }
  for (const name of ['Tebak Gambar', 'Tebak Kata']) {
    assert.match(tebak.value, new RegExp(`\\*\\*${name}\\*\\* — \`Segera\``));
  }
  assert.match(leaderboard.value, /Segera/);

  assert.equal(payload.components.length, 1);
  const select = payload.components[0].toJSON().components[0];
  assert.equal(select.custom_id, GAMES_SELECT_CUSTOM_ID);
  assert.equal(select.placeholder, 'Pilih game...');
  assert.equal(select.options.length, GAME_CATALOG.length);
  for (const option of select.options) {
    assert.match(option.description, option.value === 'ular-tangga' ? /Status: Tersedia/ : /Status: Segera/);
  }
});

test('sendGamesMenu: c!games dan /games mengirim menu yang sama', async () => {
  const prefixReplies = [];
  const prefixMessage = {
    reply: async (payload) => {
      prefixReplies.push(payload);
      return payload;
    },
  };
  const slashInteraction = makeSlashInteraction({ commandName: 'games' });

  await sendGamesMenu(prefixMessage);
  await handleGameSlashCommand(slashInteraction);

  assert.equal(prefixReplies.length, 1);
  assert.equal(slashInteraction.replies.length, 1);
  assert.deepEqual(
    prefixReplies[0].embeds[0].toJSON(),
    slashInteraction.replies[0].embeds[0].toJSON(),
  );
  assert.deepEqual(
    prefixReplies[0].components[0].toJSON(),
    slashInteraction.replies[0].components[0].toJSON(),
  );
});

test('handleGamesInteraction: memilih game belum tersedia membalas ephemeral segera hadir', async () => {
  for (const game of GAME_CATALOG) {
    const interaction = makeSelectInteraction({ values: [game.id] });
    const handled = await handleGamesInteraction(interaction);
    assert.equal(handled, true);
    assert.equal(interaction.replies.length, 1);
    assert.equal(interaction.replies[0].flags, MessageFlags.Ephemeral);
    assert.match(interaction.replies[0].content, new RegExp(game.name));
    if (game.id === 'ular-tangga') {
      assert.match(interaction.replies[0].content, /siap dimainkan/i);
      assert.ok(interaction.replies[0].components?.length);
    } else {
      assert.match(interaction.replies[0].content, /segera hadir/i);
    }
  }
});

test('handleGamesInteraction: ID tidak dikenal membalas ephemeral dan customId lain diabaikan', async () => {
  const unknown = makeSelectInteraction({ values: ['catur'] });
  assert.equal(await handleGamesInteraction(unknown), true);
  assert.equal(unknown.replies[0].flags, MessageFlags.Ephemeral);
  assert.match(unknown.replies[0].content, /tidak ditemukan/i);

  const other = makeSelectInteraction({ customId: 'music_pick', values: ['0'] });
  assert.equal(await handleGamesInteraction(other), false);
  assert.equal(other.replies.length, 0);

  const nonSelect = makeSelectInteraction({ isSelect: false, values: ['ludo'] });
  assert.equal(await handleGamesInteraction(nonSelect), false);
});

test('handleGamesInteraction & registry: siap dipakai saat game pertama didaftarkan', async () => {
  const calls = [];
  const registry = new Map([
    ['ular-tangga', {
      play: async (interaction, game) => { calls.push(['play', game.id, interaction.commandName ?? interaction.customId]); },
      lobby: async (interaction, game) => { calls.push(['lobby', game.id]); },
      top: async (interaction, game) => { calls.push(['top', game.id]); },
    }],
  ]);

  const menuPayload = buildGamesMenuPayload(registry);
  const boardField = menuPayload.embeds[0].toJSON().fields[0].value;
  assert.match(boardField, /\*\*Ular Tangga\*\* — `Tersedia`/);
  assert.match(boardField, /\*\*Ludo\*\* — `Segera`/);

  await handleGamesInteraction(makeSelectInteraction({ values: ['ular-tangga'] }), registry);
  await handleGameSlashCommand(makeSlashInteraction({ commandName: 'game', subcommand: 'play', nama: 'Ular Tangga' }), registry);
  await handleGameSlashCommand(makeSlashInteraction({ commandName: 'game', subcommand: 'lobby', nama: 'ular-tangga' }), registry);
  await handleGameSlashCommand(makeSlashInteraction({ commandName: 'game', subcommand: 'top', nama: 'ular tangga' }), registry);

  assert.deepEqual(calls, [
    ['play', 'ular-tangga', GAMES_SELECT_CUSTOM_ID],
    ['play', 'ular-tangga', 'game'],
    ['lobby', 'ular-tangga'],
    ['top', 'ular-tangga'],
  ]);
});

test('gameSlashCommands: /games dan /game dengan subcommand play, lobby, top tanpa mengubah /play musik', () => {
  const commands = gameSlashCommands();
  assert.deepEqual(commands.map((command) => command.name), ['games', 'game']);
  assert.equal(GAME_SLASH_COMMAND_NAMES.has('play'), false);
  assert.equal(MUSIC_SLASH_COMMAND_NAMES.has('play'), true);
  assert.equal(MUSIC_SLASH_COMMAND_NAMES.has('games'), false);
  assert.equal(MUSIC_SLASH_COMMAND_NAMES.has('game'), false);

  const gameCmd = commands.find((command) => command.name === 'game');
  assert.deepEqual(
    gameCmd.options.map((option) => [option.name, option.type]),
    [
      ['play', ApplicationCommandOptionType.Subcommand],
      ['lobby', ApplicationCommandOptionType.Subcommand],
      ['top', ApplicationCommandOptionType.Subcommand],
    ],
  );
  const playOption = gameCmd.options[0].options[0];
  assert.equal(playOption.name, 'nama');
  assert.equal(playOption.required, true);
  assert.equal(playOption.choices.length, GAME_CATALOG.length);
  assert.equal(findGame('Tebak Gambar')?.id, 'tebak-gambar');
});

test('handleGameSlashCommand: /game play, lobby, dan top membalas ephemeral segera hadir', async () => {
  const playInt = makeSlashInteraction({ commandName: 'game', subcommand: 'play', nama: 'ludo' });
  const lobbyInt = makeSlashInteraction({ commandName: 'game', subcommand: 'lobby' });
  const topInt = makeSlashInteraction({ commandName: 'game', subcommand: 'top', nama: 'remi' });
  const topAllInt = makeSlashInteraction({ commandName: 'game', subcommand: 'top' });

  await handleGameSlashCommand(playInt);
  await handleGameSlashCommand(lobbyInt);
  await handleGameSlashCommand(topInt);
  await handleGameSlashCommand(topAllInt);

  for (const interaction of [playInt, lobbyInt, topInt, topAllInt]) {
    assert.equal(interaction.replies.length, 1);
    assert.equal(interaction.replies[0].flags, MessageFlags.Ephemeral);
    assert.match(interaction.replies[0].content, /segera hadir/i);
  }
  assert.match(playInt.replies[0].content, /Ludo/);
  assert.match(topInt.replies[0].content, /Remi/);
});

test('registerGameSlashCommands: mempertahankan command lama dan menjaga batas 100 global command', async () => {
  const existing = new Map([
    ['play', { name: 'play', toJSON: () => ({ name: 'play', description: 'Music play' }) }],
    ['help', { name: 'help', toJSON: () => ({ name: 'help', description: 'Help' }) }],
    ['top', { name: 'top', toJSON: () => ({ name: 'top', description: 'Top' }) }],
    ['games', { name: 'games', toJSON: () => ({ name: 'games', description: 'Old games' }) }],
  ]);
  let written = null;
  const fakeClient = {
    application: {
      commands: {
        fetch: async () => existing,
        set: async (payload) => { written = payload; },
      },
    },
  };

  await registerGameSlashCommands(fakeClient);
  assert.deepEqual(
    written.map((command) => command.name),
    ['play', 'help', 'top', 'games', 'game'],
  );

  // Bila command lama sudah hampir penuh, jangan menimpa atau melewati batas 100.
  const fullExisting = new Map();
  for (let i = 0; i < DISCORD_MAX_GLOBAL_COMMANDS - 1; i += 1) {
    fullExisting.set(`cmd${i}`, { name: `cmd${i}`, toJSON: () => ({ name: `cmd${i}`, type: 1 }) });
  }
  let overLimitSetCalled = false;
  await assert.rejects(
    () => registerGameSlashCommands({
      application: {
        commands: {
          fetch: async () => fullExisting,
          set: async () => { overLimitSetCalled = true; },
        },
      },
    }),
    /100/,
  );
  assert.equal(overLimitSetCalled, false);
});
