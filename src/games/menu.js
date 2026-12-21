const {
  ActionRowBuilder,
  EmbedBuilder,
  MessageFlags,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
  ButtonBuilder,
  ButtonStyle,
} = require('discord.js');
const { PREFIX } = require('../config');

const DISCORD_MAX_GLOBAL_COMMANDS = 100;
const GAMES_INTERACTION_PREFIX = 'games_';
const GAMES_SELECT_CUSTOM_ID = 'games_select';
const GAME_WEB_BASE_URL = process.env.GAME_WEB_BASE_URL || 'https://chize-games.pages.dev';

const GAME_STATUS = {
  SOON: 'soon',
  READY: 'ready',
};

const STATUS_LABELS = {
  [GAME_STATUS.SOON]: 'Segera',
  [GAME_STATUS.READY]: 'Tersedia',
};

const GAME_CATEGORIES = [
  { id: 'board', name: 'Board', emoji: '🎲' },
  { id: 'kartu', name: 'Kartu', emoji: '🃏' },
  { id: 'tebak', name: 'Tebak-tebakan', emoji: '🧩' },
];

const GAME_CATALOG = [
  {
    id: 'ular-tangga',
    name: 'Ular Tangga',
    category: 'board',
    status: GAME_STATUS.READY,
    webPath: '/',
    description: 'Ular Tangga neon 5 map, posisi ular/tangga acak tiap game.',
  },
  {
    id: 'ludo',
    name: 'Ludo',
    category: 'board',
    status: GAME_STATUS.SOON,
    description: 'Gerakkan bidak menuju markas tengah.',
  },
  {
    id: 'dam',
    name: 'Dam',
    category: 'board',
    status: GAME_STATUS.SOON,
    description: 'Strategi papan klasik saling makan bidak.',
  },
  {
    id: 'remi',
    name: 'Remi',
    category: 'kartu',
    status: GAME_STATUS.SOON,
    description: 'Susun kombinasi kartu terbaik.',
  },
  {
    id: 'cangkulan',
    name: 'Cangkulan',
    category: 'kartu',
    status: GAME_STATUS.SOON,
    description: 'Habiskan kartu di tangan sesuai jenis.',
  },
  {
    id: 'domino',
    name: 'Domino',
    category: 'kartu',
    status: GAME_STATUS.SOON,
    description: 'Sambungkan kartu domino hingga habis.',
  },
  {
    id: 'tebak-gambar',
    name: 'Tebak Gambar',
    category: 'tebak',
    status: GAME_STATUS.SOON,
    description: 'Tebak petunjuk visual di papan canvas.',
  },
  {
    id: 'tebak-kata',
    name: 'Tebak Kata',
    category: 'tebak',
    status: GAME_STATUS.SOON,
    description: 'Susun dan tebak kata di papan canvas.',
  },
];

// Registry handler per game ID agar modul game pertama bisa langsung
// menempel tanpa mengubah routing menu atau slash command.
const defaultGameHandlers = new Map();

/**
 * Normalisasi nama atau slug game untuk pencocokan katalog.
 * @param {string} input nama atau ID game
 * @returns {string} kunci ternormalisasi
 */
function normalizeGameKey(input) {
  return String(input ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, '-');
}

/**
 * Cari kategori game berdasarkan ID.
 * @param {string} categoryId ID kategori
 * @returns {?object} objek kategori atau null
 */
function findCategory(categoryId) {
  return GAME_CATEGORIES.find((category) => category.id === categoryId) ?? null;
}

/**
 * Cari game dari katalog berdasarkan ID atau nama tampil.
 * @param {string} nameOrId nama atau ID game
 * @returns {?object} entri katalog atau null
 */
function findGame(nameOrId) {
  const key = normalizeGameKey(nameOrId);
  if (!key) return null;
  return GAME_CATALOG.find(
    (game) => game.id === key || normalizeGameKey(game.name) === key,
  ) ?? null;
}

/**
 * Daftarkan handler untuk satu game ke registry menu/slash.
 * @param {string} gameId ID game di katalog (mis. 'ular-tangga')
 * @param {object} handlers kumpulan handler ({ play, lobby, top, select })
 * @returns {void}
 */
function registerGameHandlers(gameId, handlers) {
  if (!gameId || !handlers || typeof handlers !== 'object') return;
  defaultGameHandlers.set(gameId, handlers);
}

/**
 * Tentukan status efektif sebuah game dengan memperhitungkan registry.
 * @param {object} game entri katalog game
 * @param {Map<string, object>} [registry] registry handler opsional
 * @returns {'soon'|'ready'} status game
 */
function getEffectiveGameStatus(game, registry = defaultGameHandlers) {
  const registered = registry?.get?.(game.id);
  if (game.status === GAME_STATUS.READY || registered?.play || registered?.select) {
    return GAME_STATUS.READY;
  }
  return GAME_STATUS.SOON;
}

/**
 * Susun payload embed dan dropdown menu /games.
 * @param {Map<string, object>} [registry] registry handler opsional
 * @returns {object} payload balasan Discord
 */
function buildGamesMenuPayload(registry = defaultGameHandlers) {
  const fields = GAME_CATEGORIES.map((category) => {
    const items = GAME_CATALOG.filter((game) => game.category === category.id);
    const lines = items.map((game) => {
      const label = STATUS_LABELS[getEffectiveGameStatus(game, registry)] ?? STATUS_LABELS[GAME_STATUS.SOON];
      return `• **${game.name}** — \`${label}\``;
    });
    return {
      name: `${category.emoji} ${category.name}`,
      value: lines.join('\n'),
    };
  });

  fields.push({
    name: '🏆 Leaderboard',
    value: '• **Papan Skor Game** — `Segera` (`/game top <nama>`)',
  });

  const embed = new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle('🎮 Menu Game — Chize')
    .setDescription(
      'Pilih game lewat dropdown di bawah, atau pakai `/game play <nama>`, `/game lobby`, dan `/game top <nama>`.',
    )
    .addFields(fields)
    .setFooter({
      text: `Ketik ${PREFIX}games atau /games untuk membuka menu ini lagi • Status Segera berarti sedang disiapkan.`,
    });

  const selectMenu = new StringSelectMenuBuilder()
    .setCustomId(GAMES_SELECT_CUSTOM_ID)
    .setPlaceholder('Pilih game...')
    .addOptions(GAME_CATALOG.map((game) => {
      const category = findCategory(game.category);
      const statusLabel = STATUS_LABELS[getEffectiveGameStatus(game, registry)] ?? STATUS_LABELS[GAME_STATUS.SOON];
      return {
        label: game.name,
        value: game.id,
        description: `${category?.name ?? 'Game'} • Status: ${statusLabel}`.slice(0, 100),
        emoji: category?.emoji,
      };
    }));

  return {
    embeds: [embed],
    components: [new ActionRowBuilder().addComponents(selectMenu)],
  };
}

/**
 * Kirim menu game ke message (c!games) atau slash interaction (/games).
 * @param {import('discord.js').Message|import('discord.js').ChatInputCommandInteraction} target pemicu
 * @param {Map<string, object>} [registry] registry handler opsional
 * @returns {Promise<unknown>} hasil reply Discord
 */
function sendGamesMenu(target, registry = defaultGameHandlers) {
  return target.reply(buildGamesMenuPayload(registry));
}

/**
 * Definisi slash command /games dan /game.
 * Memakai subcommand agar tetap hemat kuota 100 global command Discord.
 * @returns {Array<object>} payload JSON application commands
 */
function gameSlashCommands() {
  const gameChoices = GAME_CATALOG.map((game) => ({
    name: game.name,
    value: game.id,
  }));

  const gamesCommand = new SlashCommandBuilder()
    .setName('games')
    .setDescription('Tampilkan menu daftar game canvas Chize');

  const gameCommand = new SlashCommandBuilder()
    .setName('game')
    .setDescription('Mainkan game canvas, kelola lobby, atau lihat papan skor')
    .addSubcommand((sub) => sub
      .setName('play')
      .setDescription('Mulai bermain salah satu game canvas')
      .addStringOption((option) => option
        .setName('nama')
        .setDescription('Nama game yang ingin dimainkan')
        .setRequired(true)
        .addChoices(...gameChoices)))
    .addSubcommand((sub) => sub
      .setName('lobby')
      .setDescription('Lihat atau buat lobby game canvas')
      .addStringOption((option) => option
        .setName('nama')
        .setDescription('Nama game (opsional)')
        .setRequired(false)
        .addChoices(...gameChoices)))
    .addSubcommand((sub) => sub
      .setName('top')
      .setDescription('Lihat leaderboard game canvas')
      .addStringOption((option) => option
        .setName('nama')
        .setDescription('Nama game untuk leaderboard')
        .setRequired(false)
        .addChoices(...gameChoices)));

  return [gamesCommand, gameCommand].map((command) => command.toJSON());
}

const GAME_SLASH_COMMAND_NAMES = new Set(gameSlashCommands().map((command) => command.name));

/**
 * Daftarkan slash command /games dan /game sebagai global application commands.
 * Command global lama (musik, /help, /top, /menu, dll.) dipertahankan dan
 * jumlah total dicek terhadap batas 100 global command Discord.
 * @param {import('discord.js').Client} client client Discord yang sudah ready
 * @returns {Promise<void>} selesai setelah registrasi
 */
async function registerGameSlashCommands(client) {
  const definitions = gameSlashCommands();
  const existing = await client.application.commands.fetch();
  const kept = [...existing.values()]
    .filter((command) => !GAME_SLASH_COMMAND_NAMES.has(command.name))
    .map((command) => (typeof command.toJSON === 'function' ? command.toJSON() : command));
  const payload = [...kept, ...definitions];
  const chatInputCount = payload.filter((command) => !command.type || command.type === 1).length;
  if (chatInputCount > DISCORD_MAX_GLOBAL_COMMANDS) {
    throw new Error(
      `Jumlah global slash command (${chatInputCount}) melebihi batas Discord (${DISCORD_MAX_GLOBAL_COMMANDS}).`,
    );
  }
  await client.application.commands.set(payload);
  console.log(`Game slash commands registered: ${definitions.length}.`);
}

/**
 * Balas interaksi secara ephemeral dengan aman.
 * @param {import('discord.js').Interaction} interaction interaksi Discord
 * @param {string} content isi pesan
 * @returns {Promise<unknown>} hasil reply
 */
function replyEphemeral(interaction, content) {
  return interaction.reply({ content, flags: MessageFlags.Ephemeral });
}

const gameLobbies = new Map();

function lobbyPlayer(user) {
  return {
    id: user.id,
    name: user.globalName || user.username || 'Pemain',
    avatar: typeof user.displayAvatarURL === 'function'
      ? user.displayAvatarURL({ extension: 'png', size: 128 })
      : '',
  };
}

function gameWebUrl(game, players) {
  const url = new URL(game.webPath || '/', GAME_WEB_BASE_URL);
  url.searchParams.set('players', players.map((pl) => pl.name).join(','));
  url.searchParams.set('avatars', players.map((pl) => encodeURIComponent(pl.avatar || '')).join(','));
  return url.toString();
}

function lobbyPayload(lobby) {
  const names = lobby.players.map((pl, i) => `${i + 1}. ${pl.name}`).join('\n');
  const embed = new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle(`Lobby ${lobby.game.name}`)
    .setDescription(`Pemain (${lobby.players.length}/4):\n${names}\n\nKlik Gabung untuk ikut. Host klik Mulai bila sudah siap (minimal 2 pemain, atau tambah Chize di web).`);
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`games_join:${lobby.id}`).setLabel('Gabung').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(`games_leave:${lobby.id}`).setLabel('Keluar').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`games_start:${lobby.id}`).setLabel('Mulai').setStyle(ButtonStyle.Success),
  );
  return { embeds: [embed], components: [row] };
}

async function replyGameWebLink(interaction, game) {
  const lobby = {
    id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`,
    game,
    hostId: interaction.user?.id || 'host',
    players: [lobbyPlayer(interaction.user || { id: 'host', username: 'Pemain' })],
  };
  gameLobbies.set(lobby.id, lobby);
  setTimeout(() => gameLobbies.delete(lobby.id), 30 * 60 * 1000).unref?.();
  return interaction.reply(lobbyPayload(lobby));
}

async function handleLobbyButton(interaction) {
  const [action, lobbyId] = String(interaction.customId).split(':');
  const lobby = gameLobbies.get(lobbyId);
  if (!lobby) {
    await replyEphemeral(interaction, 'Lobby sudah berakhir. Buat lagi lewat /games.');
    return true;
  }
  if (action === 'games_join') {
    if (lobby.players.some((pl) => pl.id === interaction.user.id)) {
      await replyEphemeral(interaction, 'Kamu sudah di lobby.');
      return true;
    }
    if (lobby.players.length >= 4) {
      await replyEphemeral(interaction, 'Lobby penuh (4 pemain).');
      return true;
    }
    lobby.players.push(lobbyPlayer(interaction.user));
    await interaction.update(lobbyPayload(lobby));
    return true;
  }
  if (action === 'games_leave') {
    lobby.players = lobby.players.filter((pl) => pl.id !== interaction.user.id);
    if (!lobby.players.length) {
      gameLobbies.delete(lobby.id);
      await interaction.update({ content: 'Lobby dibubarkan.', embeds: [], components: [] });
      return true;
    }
    if (lobby.hostId === interaction.user.id) lobby.hostId = lobby.players[0].id;
    await interaction.update(lobbyPayload(lobby));
    return true;
  }
  if (action === 'games_start') {
    if (interaction.user.id !== lobby.hostId) {
      await replyEphemeral(interaction, 'Hanya host yang bisa memulai.');
      return true;
    }
    gameLobbies.delete(lobby.id);
    const roomServer = process.env.GAME_ROOM_SERVER_URL || 'https://chize-games-room.maybe4zen.workers.dev';
    try {
      const res = await fetch(`${roomServer}/api/rooms`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(process.env.GAME_ROOM_SECRET ? { Authorization: `Bearer ${process.env.GAME_ROOM_SECRET}` } : {}),
        },
        body: JSON.stringify({ players: lobby.players, withChize: lobby.players.length < 2 }),
      });
      if (!res.ok) throw new Error(`room server ${res.status}`);
      const { roomId } = await res.json();
      const buttons = lobby.players.map((pl) => {
        const url = new URL('/', GAME_WEB_BASE_URL);
        url.searchParams.set('room', roomId);
        url.searchParams.set('player', pl.id);
        return new ButtonBuilder()
          .setLabel(`Main sebagai ${pl.name}`.slice(0, 80))
          .setStyle(ButtonStyle.Link)
          .setURL(url.toString());
      });
      const mentions = lobby.players.map((pl) => `<@${pl.id}>`).join(' ');
      await interaction.update({
        content: `**${lobby.game.name}** dimulai! ${mentions}\nTekan tombol namamu untuk masuk dari perangkatmu sendiri.`,
        embeds: [],
        components: [new ActionRowBuilder().addComponents(...buttons)],
      });
    } catch (error) {
      console.error('Gagal membuat ruangan game:', error);
      const url = gameWebUrl(lobby.game, lobby.players);
      const button = new ButtonBuilder().setLabel(`Main ${lobby.game.name}`).setStyle(ButtonStyle.Link).setURL(url);
      await interaction.update({
        content: `Server ruangan belum bisa dihubungi, main lokal dulu ya. Pemain: ${lobby.players.map((pl) => pl.name).join(', ')}.`,
        embeds: [],
        components: [new ActionRowBuilder().addComponents(button)],
      });
    }
    return true;
  }
  return false;
}

/**
 * Tangani slash command /games dan /game (play, lobby, top).
 * @param {import('discord.js').ChatInputCommandInteraction} interaction interaksi slash
 * @param {Map<string, object>} [registry] registry handler opsional
 * @returns {Promise<unknown>} hasil pemrosesan command
 */
async function handleGameSlashCommand(interaction, registry = defaultGameHandlers) {
  if (interaction.commandName === 'games') {
    return sendGamesMenu(interaction, registry);
  }
  if (interaction.commandName !== 'game') return null;

  const subcommand = interaction.options?.getSubcommand?.(false) ?? '';
  const rawName = interaction.options?.getString?.('nama') ?? '';
  const game = rawName ? findGame(rawName) : null;
  const entryHandlers = game ? registry?.get?.(game.id) : null;

  if (subcommand === 'play') {
    if (entryHandlers?.play) return entryHandlers.play(interaction, game);
    if (game?.webPath) return replyGameWebLink(interaction, game);
    const label = game ? `**${game.name}**` : `Game \`${rawName || '-'}\``;
    return replyEphemeral(
      interaction,
      `⏳ ${label} segera hadir! Fitur \`/game play\` sedang disiapkan.`,
    );
  }

  if (subcommand === 'lobby') {
    const lobbyHandler = entryHandlers?.lobby ?? (!rawName ? registry?.get?.('__lobby__')?.lobby : null);
    if (lobbyHandler) return lobbyHandler(interaction, game);
    const targetText = game
      ? `Lobby **${game.name}**`
      : rawName
        ? `Lobby game \`${rawName}\``
        : 'Fitur `/game lobby`';
    return replyEphemeral(
      interaction,
      `⏳ ${targetText} segera hadir! Lobby permainan sedang disiapkan.`,
    );
  }

  if (subcommand === 'top') {
    const topHandler = entryHandlers?.top ?? (!rawName ? registry?.get?.('__top__')?.top : null);
    if (topHandler) return topHandler(interaction, game);
    const targetText = game
      ? `Leaderboard **${game.name}**`
      : rawName
        ? `Leaderboard game \`${rawName}\``
        : 'Leaderboard game (`/game top`)';
    return replyEphemeral(
      interaction,
      `⏳ ${targetText} segera hadir! Papan skor game sedang disiapkan.`,
    );
  }

  return replyEphemeral(interaction, '⏳ Fitur `/game` ini segera hadir!');
}

/**
 * Tangani interaksi dropdown pilih game dari menu /games.
 * @param {import('discord.js').Interaction} interaction interaksi komponen
 * @param {Map<string, object>} [registry] registry handler opsional
 * @returns {Promise<boolean>} true bila interaksi ditangani modul ini
 */
async function handleGamesInteraction(interaction, registry = defaultGameHandlers) {
  if (interaction.isButton?.() && String(interaction.customId).startsWith('games_')) {
    return handleLobbyButton(interaction);
  }
  if (!interaction.isStringSelectMenu?.() || interaction.customId !== GAMES_SELECT_CUSTOM_ID) {
    return false;
  }

  const selectedId = interaction.values?.[0] ?? '';
  const game = findGame(selectedId);
  if (!game) {
    await replyEphemeral(interaction, '❌ Game tidak ditemukan di katalog.');
    return true;
  }

  const registered = registry?.get?.(game.id);
  const handler = registered?.select ?? registered?.play;
  if (!handler && game.webPath) {
    await replyGameWebLink(interaction, game);
    return true;
  }
  if (getEffectiveGameStatus(game, registry) === GAME_STATUS.READY && handler) {
    await handler(interaction, game);
    return true;
  }

  const category = findCategory(game.category);
  const categoryText = category ? ` (${category.name})` : '';
  await replyEphemeral(
    interaction,
    `⏳ **${game.name}**${categoryText} segera hadir! Game ini belum tersedia dan sedang disiapkan.`,
  );
  return true;
}

module.exports = {
  DISCORD_MAX_GLOBAL_COMMANDS,
  GAMES_INTERACTION_PREFIX,
  GAMES_SELECT_CUSTOM_ID,
  GAME_STATUS,
  STATUS_LABELS,
  GAME_CATEGORIES,
  GAME_CATALOG,
  GAME_SLASH_COMMAND_NAMES,
  normalizeGameKey,
  findCategory,
  findGame,
  registerGameHandlers,
  getEffectiveGameStatus,
  buildGamesMenuPayload,
  sendGamesMenu,
  gameSlashCommands,
  registerGameSlashCommands,
  handleGameSlashCommand,
  handleGamesInteraction,
  gameWebUrl,
  GAME_WEB_BASE_URL,
};
