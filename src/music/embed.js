const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  StringSelectMenuBuilder,
} = require('discord.js');

const EMBED_COLOR = 0x5865f2;

/**
 * Ambil info lagu dari track Shoukaku.
 * @param {object} track track dari Lavalink
 * @returns {object} info lagu yang sudah dinormalisasi
 */
function trackInfo(track) {
  const info = track?.info ?? track ?? {};
  return {
    title: info.title ?? 'Unknown track',
    author: info.author ?? '-',
    length: info.length ?? 0,
    artworkUrl: info.artworkUrl ?? null,
    sourceName: info.sourceName ?? 'unknown',
    requester: info.requester ?? null,
  };
}

/**
 * Format durasi milidetik jadi mm:ss atau hh:mm:ss.
 * @param {number} milliseconds durasi
 * @returns {string} durasi terformat
 */
function formatDuration(milliseconds) {
  const total = Math.max(0, Math.floor(milliseconds / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const pad = (value) => String(value).padStart(2, '0');
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${minutes}:${pad(seconds)}`;
}

/**
 * Susun embed now playing.
 * @param {object} options opsi embed
 * @returns {EmbedBuilder} embed now playing
 */
function buildNowPlayingEmbed({
  track,
  position = 0,
  queuePosition = 1,
  queueSize = 1,
  volume = 100,
  loop = 'off',
  autoplay = false,
  paused = false,
}) {
  const info = trackInfo(track);
  const embed = new EmbedBuilder()
    .setColor(EMBED_COLOR)
    .setTitle(`${paused ? '⏸ Paused' : '🎵 Now Playing'}`)
    .setDescription(`## **${info.title}**\n${info.author}`)
    .addFields(
      { name: 'Requested by', value: info.requester ? `<@${info.requester}>` : '-', inline: true },
      { name: 'Duration', value: `${formatDuration(position)} / ${formatDuration(info.length)}`, inline: true },
    )
    .setFooter({
      text: `Queue position: ${queuePosition}/${queueSize} • Volume: ${volume}% • Loop: ${loop} • Autoplay: ${autoplay ? 'on' : 'off'}`,
    });

  if (info.artworkUrl && /^https?:\/\//.test(info.artworkUrl)) {
    embed.setThumbnail(info.artworkUrl);
  }
  return embed;
}

/**
 * Tombol kontrol now playing.
 * @param {boolean} paused apakah player sedang jeda
 * @param {boolean} autoplay apakah autoplay aktif
 * @param {string} loop mode loop aktif
 * @returns {Array<ActionRowBuilder>} baris tombol
 */
function buildNowPlayingControls(paused = false, autoplay = false, loop = 'off') {
  return [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('music_previous').setLabel('⏮ Previous').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId('music_pause')
        .setLabel(paused ? '▶ Resume' : '⏸ Pause')
        .setStyle(paused ? ButtonStyle.Success : ButtonStyle.Primary),
      new ButtonBuilder().setCustomId('music_skip').setLabel('⏭ Skip').setStyle(ButtonStyle.Primary),
    ),
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('music_loop')
        .setLabel(loop === 'off' ? '🔁 Loop' : `🔁 Loop ${loop}`)
        .setStyle(loop === 'off' ? ButtonStyle.Secondary : ButtonStyle.Success),
      new ButtonBuilder().setCustomId('music_shuffle').setLabel('🔀 Shuffle').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId('music_autoplay')
        .setLabel(autoplay ? '🎼 Autoplay ON' : '🎼 Autoplay OFF')
        .setStyle(autoplay ? ButtonStyle.Success : ButtonStyle.Secondary),
    ),
    new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('music_voldown').setLabel('🔉 Volume -').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('music_volup').setLabel('🔊 Volume +').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('music_queue').setLabel('📼 Queue').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('music_favorite').setLabel('⭐ Favorite').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('music_stop').setLabel('⏹ End Session').setStyle(ButtonStyle.Danger),
    ),
  ];
}

/**
 * Susun embed daftar hasil pencarian.
 * @param {string} query teks pencarian user
 * @param {Array<object>} tracks hasil dari Lavalink
 * @returns {{embeds: Array<EmbedBuilder>, components: Array<ActionRowBuilder>}} payload pilihan lagu
 */
function buildSearchPicker(query, tracks) {
  const lines = tracks.map((track, index) => {
    const info = trackInfo(track);
    return `**${index + 1}.** ${info.title} — ${info.author} • ${formatDuration(info.length)}`;
  });
  const embed = new EmbedBuilder()
    .setColor(EMBED_COLOR)
    .setTitle('🔎 Search results')
    .setDescription(`**${query}**\n\n${lines.join('\n')}`)
    .setFooter({ text: 'Pick a track. Only the requester can choose.' });
  const select = new StringSelectMenuBuilder()
    .setCustomId('music_pick')
    .setPlaceholder('Pick a track (1-10)')
    .addOptions(tracks.slice(0, 10).map((track, index) => {
      const info = trackInfo(track);
      return {
        label: `${index + 1}. ${info.title}`.slice(0, 100),
        value: String(index),
        description: info.author.slice(0, 100),
      };
    }));
  return { embeds: [embed], components: [new ActionRowBuilder().addComponents(select)] };
}

/**
 * Susun embed queue.
 * @param {object} options opsi embed
 * @returns {EmbedBuilder} embed queue
 */
function buildQueueEmbed({ guildName, page }) {
  const lines = page.items.map(({ index, track: item }) => {
    const info = trackInfo(item);
    const requester = info.requester ? `<@${info.requester}>` : '-';
    return `**${index + 1}.** ${info.title} — ${info.author} • ${formatDuration(info.length)} • ${requester}`;
  });
  return new EmbedBuilder()
    .setColor(EMBED_COLOR)
    .setTitle(`🎼 Queue — ${guildName}`)
    .setDescription(lines.length ? lines.join('\n') : 'The queue is empty.')
    .setFooter({ text: `Page ${page.page + 1}/${page.totalPages}` });
}

/**
 * Select menu dan tombol queue.
 * @param {object} page halaman queue dari paginateQueue
 * @returns {Array<ActionRowBuilder>} baris komponen
 */
function buildQueueControls(page) {
  const buttons = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('music_prev').setLabel('⬅ Prev').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('music_next').setLabel('➡ Next').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('music_shuffle').setLabel('🔀 Shuffle').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('music_close').setLabel('✖ Close').setStyle(ButtonStyle.Danger),
  );
  if (!page.items.length) return [buttons];

  const select = new StringSelectMenuBuilder()
    .setCustomId('music_promote')
    .setPlaceholder('Pick a track to play now')
    .addOptions(page.items.slice(0, 10).map(({ index, track: item }) => {
      const info = trackInfo(item);
      return {
        label: `${index + 1}. ${info.title}`.slice(0, 100),
        value: String(index),
        description: info.author.slice(0, 100),
      };
    }));

  return [new ActionRowBuilder().addComponents(select), buttons];
}

/**
 * Embed riwayat lagu, gaya sama dengan queue.
 * @param {object} options opsi embed
 * @returns {EmbedBuilder} embed history
 */
function buildHistoryEmbed({ guildName, tracks }) {
  const lines = tracks.map((track, index) => {
    const info = trackInfo(track);
    const requester = info.requester ? `<@${info.requester}>` : '-';
    return `**${index + 1}.** ${info.title} — ${info.author} • ${formatDuration(info.length)} • ${requester}`;
  });
  return new EmbedBuilder()
    .setColor(EMBED_COLOR)
    .setTitle(`🕘 History — ${guildName}`)
    .setDescription(lines.length ? lines.join('\n') : 'No tracks played yet.')
    .setFooter({ text: 'Newest first • Pick a track below to replay it' });
}

/**
 * Select menu replay + tombol close untuk history.
 * @param {Array<object>} tracks daftar history terbaru dulu
 * @returns {Array<ActionRowBuilder>} baris komponen
 */
function buildHistoryControls(tracks) {
  const buttons = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('music_close').setLabel('✖ Close').setStyle(ButtonStyle.Danger),
  );
  if (!tracks.length) return [buttons];
  const select = new StringSelectMenuBuilder()
    .setCustomId('music_history_pick')
    .setPlaceholder('Pick a track to replay')
    .addOptions(tracks.slice(0, 10).map((track, index) => {
      const info = trackInfo(track);
      return {
        label: `${index + 1}. ${info.title}`.slice(0, 100),
        value: String(index),
        description: info.author.slice(0, 100),
      };
    }));
  return [new ActionRowBuilder().addComponents(select), buttons];
}

/**
 * Embed daftar favorit user.
 * @param {object} options opsi embed
 * @returns {EmbedBuilder} embed favorites
 */
function buildFavoritesEmbed({ displayName, tracks }) {
  const shown = tracks.slice(0, 25);
  const lines = shown.map((track, index) => {
    const info = trackInfo(track);
    return `**${index + 1}.** ${info.title} — ${info.author} • ${formatDuration(info.length)}`;
  });
  if (tracks.length > shown.length) {
    lines.push(`…and ${tracks.length - shown.length} more. Play one with \`/favorites number:<n>\`.`);
  }
  return new EmbedBuilder()
    .setColor(EMBED_COLOR)
    .setTitle(`⭐ ${displayName}'s Favorites`)
    .setDescription(lines.length ? lines.join('\n') : 'No favorites yet.')
    .setFooter({ text: 'Pick a track below to play it, or use /favorites number:<n>' });
}

/**
 * Select menu putar favorit + tombol close.
 * @param {Array<object>} tracks daftar favorit
 * @returns {Array<ActionRowBuilder>} baris komponen
 */
function buildFavoritesControls(tracks) {
  const buttons = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('music_close').setLabel('✖ Close').setStyle(ButtonStyle.Danger),
  );
  if (!tracks.length) return [buttons];
  const select = new StringSelectMenuBuilder()
    .setCustomId('music_favorite_pick')
    .setPlaceholder('Pick a favorite to play')
    .addOptions(tracks.slice(0, 25).map((track, index) => {
      const info = trackInfo(track);
      return {
        label: `${index + 1}. ${info.title}`.slice(0, 100),
        value: String(index),
        description: String(info.author).slice(0, 100),
      };
    }));
  return [new ActionRowBuilder().addComponents(select), buttons];
}

module.exports = {
  trackInfo,
  formatDuration,
  buildNowPlayingEmbed,
  buildNowPlayingControls,
  buildSearchPicker,
  buildQueueEmbed,
  buildQueueControls,
  buildHistoryEmbed,
  buildHistoryControls,
  buildFavoritesEmbed,
  buildFavoritesControls,
};
