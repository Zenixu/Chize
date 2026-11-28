require('dotenv').config();

const { Client, GatewayIntentBits, MessageFlags } = require('discord.js');
const { PREFIX } = require('./src/config');
const { sendMenu, sendHelp, sendSkHelp, sendActionHelp, sendTriviaHelp, sendCharacterHelp, sendMusicHelp, sendInformation, sendUpdateInfo } = require('./src/menu');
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
const {
  handleCommand: handleTodCommand,
  handleInteraction: handleTodInteraction,
} = require('./src/games/truthOrDare');
const { ACTION_NAMES, handleAction } = require('./src/actions');
const { initMusic, handlePlay, handleMusicCommand, handleMusicInteraction } = require('./src/music');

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
initMusic(client);

let askController = null;

client.on('messageCreate', async (message) => {
  try {
    if (message.author.bot || !message.guild) return;

    if (askController && await askController.handleMessage(message)) return;

    const content = message.content.trim();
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
    if (content === `${PREFIX}help music`) {
      await sendMusicHelp(message);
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
    if (
      content === `${PREFIX}play` || content.startsWith(`${PREFIX}play `)
      || content === `${PREFIX}p` || content.startsWith(`${PREFIX}p `)
    ) {
      const command = content.startsWith(`${PREFIX}play`) ? `${PREFIX}play` : `${PREFIX}p`;
      await handlePlay(message, content.slice(command.length).trim());
      return;
    }
    const musicCommand = content.match(/^c!(join|pause|resume|skip|stop|queue|np|shuffle|volume|remove|clear|loop|autoplay|lyrics)(?:\s+(.*))?$/);
    if (musicCommand) {
      await handleMusicCommand(message, musicCommand[1], musicCommand[2]?.trim() ?? '');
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
      if (interaction.commandName === 'help') await sendHelp(interaction, '');
      else if (interaction.commandName === 'menu') await sendMenu(interaction);
      else if (interaction.commandName === 'information') await sendInformation(interaction);
    } catch (error) {
      console.error('Gagal memproses slash command:', error);
    }
    return;
  }

  const isMusicControl = (interaction.isButton?.() || interaction.isStringSelectMenu?.())
    && interaction.customId?.startsWith('music_');
  const isGameButton = interaction.isButton?.() && interaction.customId?.startsWith('sk_');
  const isTriviaControl = (interaction.isButton?.() || interaction.isStringSelectMenu?.())
    && interaction.customId?.startsWith('trivia_');
  const isCharacterControl = (interaction.isButton?.() || interaction.isStringSelectMenu?.())
    && interaction.customId?.startsWith('tk_');
  const isNumberControl = (interaction.isButton?.() || interaction.isStringSelectMenu?.())
    && interaction.customId?.startsWith('ta_');
  const isTodControl = interaction.isButton?.() && interaction.customId?.startsWith('tod_');
  if (!isMusicControl && !isGameButton && !isTriviaControl && !isCharacterControl && !isNumberControl && !isTodControl) return;

  try {
    if (isMusicControl) await handleMusicInteraction(interaction);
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

client.once('clientReady', () => {
  console.log(`Chize aktif: ${client.user.tag}`);
  askController = createAskController({ botId: client.user.id });
});

const token = process.env.DISCORD_BOT_TOKEN;
if (!token) throw new Error('DISCORD_BOT_TOKEN kosong. Isi file .env.');
client.login(token);
