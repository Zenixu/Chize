require('dotenv').config();

const { Client, GatewayIntentBits, MessageFlags } = require('discord.js');
const { PREFIX, ASK_HIBERNATING, VOICE_HIBERNATING } = require('./src/config');
const { sendMenu, sendHelp, sendSkHelp, sendActionHelp, sendTriviaHelp, sendCharacterHelp, sendInformation, sendUpdateInfo } = require('./src/menu');
const { sendKbbiDefinition } = require('./src/kbbi');
const { createLobby, handleButton, checkWord, forceEndGame } = require('./src/games/sambungKata');
const {
  createTriviaSetup,
  handleTriviaInteraction,
  handleTriviaMessage,
  forceEndTrivia,
} = require('./src/games/trivia');
const {
  createLobby: createCharacterLobby,
  handleInteraction: handleCharacterInteraction,
  handleMessage: handleCharacterMessage,
} = require('./src/games/tebakKarakter');
const {
  createLobby: createNumberLobby,
  handleInteraction: handleNumberInteraction,
  handleMessage: handleNumberMessage,
  stopGame: stopNumberGame,
} = require('./src/games/tebakAngka');
const { handleShip } = require('./src/games/ship');
const { createAskController } = require('./src/ai/ask');
const { createGenController } = require('./src/ai/gen');
const { createVoiceController } = require('./src/voice');
const {
  handleCommand: handleTodCommand,
  handleInteraction: handleTodInteraction,
} = require('./src/games/truthOrDare');
const {
  GAMES_INTERACTION_PREFIX,
  GAME_SLASH_COMMAND_NAMES,
  sendGamesMenu,
  registerGameSlashCommands,
  handleGameSlashCommand,
  handleGamesInteraction,
} = require('./src/games/menu');
const { ACTION_NAMES, handleAction } = require('./src/actions');
const { handleTopCommand, handleProfileCommand } = require('./src/leaderboard');
const { createBotLease } = require('./src/botLease');
const {
  initMusic,
  restorePersistedQueues,
  flushMusicState,
  handlePlay,
  handleMusicCommand,
  handleMusicInteraction,
  handleMusicSlashCommand,
  MUSIC_SLASH_COMMAND_NAMES,
  registerMusicSlashCommands,
} = require('./src/music');

// Kode Discord untuk interaksi yang sudah kedaluwarsa atau sudah dijawab.
const STALE_INTERACTION_CODES = new Set([10062, 40060]);

// GuildMembers dipakai c!ship random. Harus diaktifkan di Developer Portal dulu,
// kalau tidak client akan ditolak dengan "Used disallowed intents".
const intents = [
  GatewayIntentBits.Guilds,
  GatewayIntentBits.GuildMessages,
  GatewayIntentBits.MessageContent,
  GatewayIntentBits.GuildVoiceStates,
];
if (process.env.ENABLE_GUILD_MEMBERS === '1') intents.push(GatewayIntentBits.GuildMembers);
const client = new Client({ intents });

let askController = null;
let genController = null;
let voiceController = null;

client.on('messageCreate', async (message) => {
  try {
    if (message.author.bot || !message.guild) return;

    if (genController && await genController.handleMessage(message)) return;
    if (askController && await askController.handleMessage(message)) return;
    if (voiceController && await voiceController.handleCommand(message)) return;

    const musicMatch = message.content.trim().match(/^c!(playnext|play|pause|resume|voteskip|skip|stop|queue|np|lyrics|remove|clear|loop|autoplay|shuffle|volume|history|sleep|seek|previous|favorites|favorite|fav|unfavorite)(?:\s+([\s\S]*))?$/);
    if (musicMatch) {
      if (musicMatch[1] === 'play') await handlePlay(message, (musicMatch[2] ?? '').trim());
      else await handleMusicCommand(message, musicMatch[1] === 'fav' ? 'favorite' : musicMatch[1], (musicMatch[2] ?? '').trim());
      return;
    }

    const content = message.content.trim();
    if (content === `${PREFIX}top` || content.startsWith(`${PREFIX}top `)) {
      await handleTopCommand(message, content.slice(`${PREFIX}top`.length));
      return;
    }
    if (content === `${PREFIX}profile` || content.startsWith(`${PREFIX}profile `)) {
      await handleProfileCommand(message, content.slice(`${PREFIX}profile`.length));
      return;
    }
    if (content === `${PREFIX}ta stop`) {
      await stopNumberGame(message);
      return;
    }
    if (content === `${PREFIX}ta`) {
      await createNumberLobby(message);
      return;
    }
    if (await handleNumberMessage(message)) return;
    if (content === `${PREFIX}ship` || content.startsWith(`${PREFIX}ship `)) {
      await handleShip(message);
      return;
    }
    if (await handleTodCommand(message)) return;
    if (content === `${PREFIX}tk`) {
      await createCharacterLobby(message);
      return;
    }
    if (await handleCharacterMessage(message)) return;
    if (content === `${PREFIX}help` || content === `${PREFIX}help `) {
      await sendHelp(message, '');
      return;
    }
    if (content === `${PREFIX}help sk` || content === `${PREFIX}sk help`) {
      await sendSkHelp(message);
      return;
    }
    if (content === `${PREFIX}help trivia`) {
      await sendTriviaHelp(message);
      return;
    }
    if (content === `${PREFIX}help tk`) {
      await sendCharacterHelp(message);
      return;
    }
    if (content === `${PREFIX}help action`) {
      await sendActionHelp(message);
      return;
    }
    if (content.startsWith(`${PREFIX}help `)) {
      await sendHelp(message, content.slice(`${PREFIX}help`.length).trim());
      return;
    }
    if (content === `${PREFIX}menu`) {
      await sendMenu(message);
      return;
    }
    if (content === `${PREFIX}games`) {
      await sendGamesMenu(message);
      return;
    }
    if (content === `${PREFIX}information`) {
      await sendInformation(message);
      return;
    }
    if (content === `${PREFIX}update` || content === `${PREFIX}infoupdate`) {
      await sendUpdateInfo(message);
      return;
    }
    if (content === `${PREFIX}sambungkata` || content === `${PREFIX}sk`) {
      await createLobby(message);
      return;
    }
    if (content === `${PREFIX}trivia stop`) {
      await forceEndTrivia(message);
      return;
    }
    if (content === `${PREFIX}trivia`) {
      await createTriviaSetup(message);
      return;
    }
    const actionCommand = content.match(/^c!(baka|cuddle|feed|hug|kiss|pat|poke|slap|tickle)(?:\s|$)/);
    if (actionCommand && ACTION_NAMES.includes(actionCommand[1])) {
      await handleAction(message, actionCommand[1]);
      return;
    }
    if (content === `${PREFIX}sk stop`) {
      await forceEndGame(message);
      return;
    }
    if (content === `${PREFIX}kbbi` || content.startsWith(`${PREFIX}kbbi `)) {
      await sendKbbiDefinition(message, content.slice(`${PREFIX}kbbi`.length).trim());
      return;
    }
    if (await handleTriviaMessage(message)) return;

    await checkWord(message);
  } catch (error) {
    console.error('Gagal memproses pesan:', error.name ?? error.message ?? error);
  }
});

client.on('interactionCreate', async (interaction) => {
  if (interaction.isChatInputCommand?.()) {
    try {
      if (MUSIC_SLASH_COMMAND_NAMES.has(interaction.commandName)) await handleMusicSlashCommand(interaction);
      else if (GAME_SLASH_COMMAND_NAMES.has(interaction.commandName)) await handleGameSlashCommand(interaction);
      else if (interaction.commandName === 'top') {
        if (!interaction.guild) {
          await interaction.reply({ content: 'Papan skor hanya bisa dibuka di server.', ephemeral: true });
          return;
        }
        await interaction.deferReply();
        const category = interaction.options?.getString?.('category') ?? '';
        await handleTopCommand({
          guild: interaction.guild,
          author: interaction.user,
          member: interaction.member,
          reply: (payload) => interaction.editReply(payload),
        }, category === 'total' ? '' : category);
      }
      else if (interaction.commandName === 'help') await sendHelp(interaction, interaction.options?.getString?.('topic') ?? '');
      else if (interaction.commandName === 'menu') await sendMenu(interaction);
      else if (interaction.commandName === 'information') await sendInformation(interaction);
    } catch (error) {
      console.error('Gagal memproses slash command:', error);
    }
    return;
  }

  const isGameButton = interaction.isButton?.() && interaction.customId?.startsWith('sk_');
  const isTriviaControl = (interaction.isButton?.() || interaction.isStringSelectMenu?.())
    && interaction.customId?.startsWith('trivia_');
  const isCharacterControl = (interaction.isButton?.() || interaction.isStringSelectMenu?.())
    && interaction.customId?.startsWith('tk_');
  const isNumberControl = (interaction.isButton?.() || interaction.isStringSelectMenu?.())
    && interaction.customId?.startsWith('ta_');
  const isTodControl = interaction.isButton?.() && interaction.customId?.startsWith('tod_');
  const isMusicControl = (interaction.isButton?.() || interaction.isStringSelectMenu?.())
    && interaction.customId?.startsWith('music_');
  const isGamesMenuControl = (interaction.isButton?.() || interaction.isStringSelectMenu?.())
    && interaction.customId?.startsWith(GAMES_INTERACTION_PREFIX);
  if (!isGameButton && !isTriviaControl && !isCharacterControl && !isNumberControl && !isTodControl && !isMusicControl && !isGamesMenuControl) return;

  try {
    if (isMusicControl) await handleMusicInteraction(interaction);
    else if (isGamesMenuControl) await handleGamesInteraction(interaction);
    else if (isTriviaControl) await handleTriviaInteraction(interaction);
    else if (isCharacterControl) await handleCharacterInteraction(interaction);
    else if (isNumberControl) await handleNumberInteraction(interaction);
    else if (isTodControl) await handleTodInteraction(interaction);
    else await handleButton(interaction);
  } catch (error) {
    if (!STALE_INTERACTION_CODES.has(error?.code)) {
      console.error('Gagal memproses interaksi:', error);
      const warning = { content: '❌ Gagal memproses tombol.', flags: MessageFlags.Ephemeral };
      if (interaction.deferred || interaction.replied) {
        await interaction.followUp(warning).catch(() => null);
      } else {
        await interaction.reply(warning).catch(() => null);
      }
    }
  }
});

async function registerAllSlashCommands(discordClient) {
  try {
    await registerMusicSlashCommands(discordClient);
  } catch (error) {
    console.error('Gagal mendaftarkan slash command musik:', error.message ?? error);
  }
  try {
    await registerGameSlashCommands(discordClient);
  } catch (error) {
    console.error('Gagal mendaftarkan slash command games:', error.message ?? error);
  }
}

client.once('clientReady', () => {
  console.log(`Chize aktif: ${client.user.tag}`);
  askController = createAskController({ botId: client.user.id, hibernating: ASK_HIBERNATING });
  genController = createGenController();
  voiceController = createVoiceController({ hibernating: VOICE_HIBERNATING });
  registerAllSlashCommands(client);
  restorePersistedQueues().catch((error) => {
    console.error('Gagal memulihkan antrean musik:', error.message ?? error);
  });
});

// Shoukaku harus dibuat sebelum login: connector-nya menunggu event ready.
initMusic(client);

const token = process.env.DISCORD_BOT_TOKEN;
if (!token) throw new Error('DISCORD_BOT_TOKEN kosong. Isi file .env.');

// Penjaga anti-double: hanya satu box yang boleh login Discord. Box
// standby yang menyala sendiri menunggu dorman sampai lease bebas.
const botLease = createBotLease();
let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`Menerima ${signal}, flush state dan lepas lease...`);
  const timeout = new Promise((resolve) => { setTimeout(resolve, 5000); });
  await Promise.race([
    (async () => {
      await flushMusicState().catch(() => null);
      await botLease.release().catch(() => null);
    })(),
    timeout,
  ]);
  client.destroy();
  process.exit(0);
}
process.on('SIGTERM', () => { shutdown('SIGTERM'); });
process.on('SIGINT', () => { shutdown('SIGINT'); });

botLease.acquire()
  .then((allowed) => {
    if (!allowed || shuttingDown) return null;
    return client.login(token);
  })
  .catch((error) => {
    console.error('Gagal login Discord:', error.message ?? error);
    process.exitCode = 1;
  });
