const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, StringSelectMenuBuilder,
} = require('discord.js');

const EMBED_COLOR = 0x5865f2;

/**
 * Katalog command musik per kategori, gaya halaman help Jockie Music.
 * Satu sumber untuk halaman kategori, dropdown, dan detail command.
 */
const MUSIC_HELP_PAGES = [
  {
    name: 'Playback',
    description: 'Commands used for playing',
    commands: [
      { name: 'play', usage: '/play query:<title/link> · c!play <title/link>', description: 'Queue a track or playlist from a search term or url (YouTube/Spotify)' },
      { name: 'pause', usage: '/pause · c!pause', description: 'Pause the current track' },
      { name: 'resume', usage: '/resume · c!resume', description: 'Resume the current track' },
      { name: 'skip', usage: '/skip · c!skip', description: 'Skip the current track (owner/requester directly, others vote)' },
      { name: 'voteskip', usage: '/voteskip · c!voteskip', description: 'Vote to skip when the session owner is AFK' },
      { name: 'previous', usage: '/previous · c!previous', description: 'Play the previous track again' },
      { name: 'stop', usage: '/stop · c!stop', description: 'Stop the music and leave the voice channel' },
      { name: 'seek', usage: 'c!seek <1:30|90>', description: 'Jump to a position in the track (prefix only)' },
    ],
  },
  {
    name: 'Queue',
    description: 'Commands used for the queue',
    commands: [
      { name: 'queue', usage: '/queue · c!queue', description: 'Show the queue with track ids' },
      { name: 'playnext', usage: '/playnext id:<id> · c!playnext <id>', description: 'Play that queued track now, earlier tracks shift after it' },
      { name: 'remove', usage: '/remove id:<id> · c!remove <id>', description: 'Remove a track from the queue by its id' },
      { name: 'clearqueue', usage: '/clearqueue · c!clear', description: 'Remove all tracks from the queue' },
      { name: 'shuffle', usage: '/shuffle · c!shuffle', description: 'Shuffle the queue' },
      { name: 'history', usage: '/history [number] · c!history [number]', description: 'Recently played tracks, replay one by number' },
      { name: 'favorite', usage: '/favorite · c!favorite', description: 'Save the current track to your favorites' },
      { name: 'favorites', usage: '/favorites [number] · c!favorites [number]', description: 'Your favorite tracks, play one by number' },
      { name: 'unfavorite', usage: '/unfavorite number:<n> · c!unfavorite <n>', description: 'Remove a track from your favorites' },
    ],
  },
  {
    name: 'Modes',
    description: 'Commands used for playback modes',
    commands: [
      { name: 'autoplay', usage: '/autoplay mode:enable|disable · c!autoplay', description: 'Similar songs automatically when the queue ends' },
      { name: 'loop', usage: '/loop mode:off|track|queue · c!loop', description: 'Loop the track or the whole queue' },
      { name: 'volume', usage: '/volume level:<0-100> · c!volume <0-100>', description: 'Set the playback volume' },
      { name: 'sleep', usage: '/sleep duration:<minutes|off> · c!sleep <minutes|off>', description: 'Stop and leave after a timer (max 1440 minutes)' },
    ],
  },
  {
    name: 'Info',
    description: 'Commands used for information',
    commands: [
      { name: 'nowplaying', usage: '/nowplaying · c!np', description: 'Show the currently playing track' },
      { name: 'lyrics', usage: '/lyrics [title] · c!lyrics [title]', description: 'Show lyrics for the current track or a given title' },
      { name: 'top music', usage: '/top category:music · c!top music', description: 'Music leaderboard: listening time in this server' },
    ],
  },
];

const TOTAL_PAGES = MUSIC_HELP_PAGES.length + 1;

/**
 * Tombol navigasi halaman help: << < > >>.
 * @param {number} page halaman aktif (0 = overview)
 * @returns {ActionRowBuilder} baris tombol
 */
function helpNavRow(page) {
  const button = (id, label, disabled) => new ButtonBuilder()
    .setCustomId(`music_help_page:${id}:${label}`)
    .setLabel(label)
    .setStyle(ButtonStyle.Secondary)
    .setDisabled(disabled);
  return new ActionRowBuilder().addComponents(
    button(0, '<<', page === 0),
    button(Math.max(0, page - 1), '<', page === 0),
    button(Math.min(TOTAL_PAGES - 1, page + 1), '>', page === TOTAL_PAGES - 1),
    button(TOTAL_PAGES - 1, '>>', page === TOTAL_PAGES - 1),
  );
}

/**
 * Payload halaman help musik (overview atau kategori).
 * @param {number} page halaman 0..TOTAL_PAGES-1
 * @returns {object} payload Discord
 */
function musicHelpPayload(page = 0) {
  const safePage = Math.min(Math.max(0, page), TOTAL_PAGES - 1);
  const embed = new EmbedBuilder().setColor(EMBED_COLOR);

  if (safePage === 0) {
    embed
      .setTitle('Music Help')
      .setDescription([
        `Page **1/${TOTAL_PAGES}**`,
        '',
        'Every music command also works as a slash command (`/play`, `/skip`, `/queue`, …). Music replies are in English.',
        '',
        '**Categories**',
        ...MUSIC_HELP_PAGES.map((category, index) => `**${index + 2}. ${category.name}** — ${category.description}`),
        '',
        'Use the buttons below to browse, or pick a command for more information.',
        'Note: YouTube live streams may fail to play; regular tracks are fine.',
      ].join('\n'));
    return { embeds: [embed], components: [helpNavRow(0)] };
  }

  const category = MUSIC_HELP_PAGES[safePage - 1];
  embed.setDescription([
    `Page **${safePage + 1}/${TOTAL_PAGES}**`,
    '',
    `__**${category.name}**__`,
    '--------------------------',
    category.description,
    '--------------------------',
    '',
    '**Commands**',
    ...category.commands.map((command) => `**${command.name}**: *${command.description}*`),
  ].join('\n'));

  const select = new StringSelectMenuBuilder()
    .setCustomId('music_help_pick')
    .setPlaceholder('Select a command for more information')
    .addOptions(category.commands.map((command) => ({
      label: command.name,
      value: command.name,
      description: command.description.slice(0, 100),
    })));

  return {
    embeds: [embed],
    components: [new ActionRowBuilder().addComponents(select), helpNavRow(safePage)],
  };
}

/**
 * Payload detail satu command musik.
 * @param {string} name nama command
 * @returns {?object} payload Discord atau null bila tidak dikenal
 */
function musicHelpDetailPayload(name) {
  for (let index = 0; index < MUSIC_HELP_PAGES.length; index += 1) {
    const category = MUSIC_HELP_PAGES[index];
    const command = category.commands.find((item) => item.name === name);
    if (!command) continue;
    const embed = new EmbedBuilder()
      .setColor(EMBED_COLOR)
      .setDescription([
        `__**${category.name}**__`,
        '--------------------------',
        '',
        `**${command.name}**: *${command.description}*`,
        '',
        `**Usage**: \`${command.usage}\``,
      ].join('\n'));
    const back = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`music_help_page:${index + 1}`)
        .setLabel('⬅ Back')
        .setStyle(ButtonStyle.Secondary),
    );
    return { embeds: [embed], components: [back] };
  }
  return null;
}

module.exports = { MUSIC_HELP_PAGES, TOTAL_PAGES, musicHelpPayload, musicHelpDetailPayload };
