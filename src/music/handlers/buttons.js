const { MessageFlags } = require('discord.js');
const runtime = require('../runtime');
const texts = require('../texts');
const { getState, enqueue } = require('../state');
const {
  getTextChannel, sendTemporaryToChannel, lyricsPayload, queuePayload, touchQueueMessage,
} = require('../shared');
const { canControlTrack } = require('../authorization');
const { attemptSkip } = require('../skip');
const { saveCurrentToFavorites, playFavoriteTrack } = require('./favorites');
const { defaultFavoritesStore } = require('../favorites');
const { promoteTrack, addTracks, advance, shuffleQueue, recentHistory } = require('../queue');
const { trackInfo } = require('../embed');
const { musicHelpPayload, musicHelpDetailPayload } = require('../help');
const {
  clearLeaveTimers, playCurrent, updateNowPlaying, playNext,
  fillAutoplayQueue, attachPlayerEvents, stopMusic,
} = require('../player');

/**
 * Proses tombol dan select menu music.
 * @param {import('discord.js').Interaction} interaction interaksi Discord
 * @returns {Promise<void>} selesai setelah interaksi diproses
 */
async function handleMusicInteraction(interaction) {
  if (!runtime.shoukaku) {
    await interaction.reply({ content: texts.notReadyShort, flags: MessageFlags.Ephemeral }).catch(() => null);
    return;
  }
  if (interaction.customId?.startsWith('music_help_page:')) {
    const page = Number(interaction.customId.split(':')[1]) || 0;
    await interaction.update(musicHelpPayload(page)).catch(() => null);
    return;
  }
  if (interaction.customId === 'music_help_pick') {
    const payload = musicHelpDetailPayload(interaction.values?.[0]);
    if (payload) await interaction.update(payload).catch(() => null);
    return;
  }
  if (interaction.customId === 'music_lyrics') {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral }).catch(() => null);
    if (!interaction.deferred) return;
    const track = getState(interaction.guild.id).queue.current;
    const payload = await lyricsPayload('', track);
    await interaction.editReply(payload ?? { content: texts.lyricsNotFound }).catch(() => null);
    return;
  }

  if (interaction.customId === 'music_pick') {
    const state = getState(interaction.guild.id);
    const picker = state.searchPickers?.get(interaction.message.id);
    if (!picker) {
      await interaction.reply({ content: texts.pickerExpired, flags: MessageFlags.Ephemeral }).catch(() => null);
      return;
    }
    if (picker.requesterId !== interaction.user.id) {
      await interaction.reply({ content: texts.onlyRequesterPick, flags: MessageFlags.Ephemeral }).catch(() => null);
      return;
    }
    const track = picker.tracks[Number(interaction.values?.[0])];
    if (!track) {
      await interaction.reply({ content: texts.invalidPick, flags: MessageFlags.Ephemeral }).catch(() => null);
      return;
    }
    clearTimeout(picker.timer);
    state.searchPickers.delete(interaction.message.id);
    await interaction.deferUpdate().catch(() => null);
    await interaction.message.delete().catch(() => null);
    await enqueue(interaction.guild.id, async () => {
      const player = runtime.shoukaku.players.get(interaction.guild.id);
      const voiceChannelId = runtime.client.guilds.cache.get(interaction.guild.id)?.members.cache.get(picker.requesterId)?.voice.channelId;
      if (!voiceChannelId || voiceChannelId !== picker.voiceChannelId) {
        await sendTemporaryToChannel(picker.channelId, texts.sameVoiceChannel);
        return;
      }
      track.info.requester = picker.requesterId;
      addTracks(state.queue, [track], picker.requesterId);
      clearLeaveTimers(state);
      if (!player) {
        const joined = await runtime.shoukaku.joinVoiceChannel({
          guildId: interaction.guild.id,
          channelId: picker.voiceChannelId,
          shardId: 0,
        });
        attachPlayerEvents(interaction.guild.id, joined);
        state.sessionOwnerId = picker.requesterId;
      }
      if (!state.queue.current) {
        advance(state.queue);
        await playCurrent(interaction.guild.id);
      }
      await updateNowPlaying(interaction.guild.id);
      await sendTemporaryToChannel(interaction.guild.id, texts.nowPlayingTitle(trackInfo(track).title));
    });
    return;
  }

  const guildId = interaction.guild.id;
  await enqueue(guildId, async () => {
    const state = getState(guildId);
    const player = runtime.shoukaku.players.get(guildId);

    if (interaction.customId === 'music_close') {
      await interaction.message.delete().catch(() => null);
      if (state.queueMessage?.id === interaction.message.id) state.queueMessage = null;
      if (state.controlMessage?.id === interaction.message.id) state.controlMessage = null;
      return;
    }
    if (interaction.customId === 'music_history_pick') {
      const recent = recentHistory(state.queue, 10);
      const track = recent[Number(interaction.values?.[0])];
      if (!track) {
        await interaction.reply({ content: texts.invalidHistoryNumber, flags: MessageFlags.Ephemeral }).catch(() => null);
        return;
      }
      if (!player) {
        await interaction.reply({ content: texts.historyNeedsPlayer, flags: MessageFlags.Ephemeral }).catch(() => null);
        return;
      }
      await interaction.deferUpdate().catch(() => null);
      await interaction.message.delete().catch(() => null);
      track.info ??= {};
      track.info.requester = interaction.user.id;
      state.queue.tracks.unshift(track);
      if (!state.queue.current) {
        advance(state.queue);
        await playCurrent(guildId);
        await updateNowPlaying(guildId);
      }
      await sendTemporaryToChannel(guildId, texts.historyQueued(trackInfo(track).title));
      return;
    }
    if (interaction.customId === 'music_favorite_pick') {
      const favorites = await defaultFavoritesStore.listFavorites(interaction.user.id);
      const track = favorites?.[Number(interaction.values?.[0])];
      if (!track) {
        await interaction.reply({ content: texts.favoriteInvalidNumber, flags: MessageFlags.Ephemeral }).catch(() => null);
        return;
      }
      await interaction.deferUpdate().catch(() => null);
      await interaction.message.delete().catch(() => null);
      const result = await playFavoriteTrack({
        guild: interaction.guild,
        channel: interaction.channel,
        author: interaction.user,
        member: interaction.member,
      }, track);
      await sendTemporaryToChannel(guildId, result);
      return;
    }
    if (interaction.customId === 'music_promote') {
      if (!canControlTrack(state, interaction.user.id, state.queue.current)) {
        await interaction.reply({ content: texts.onlyOwnerControl, flags: MessageFlags.Ephemeral }).catch(() => null);
        return;
      }
      const index = Number(interaction.values?.[0]);
      const moved = promoteTrack(state.queue, index);
      if (!moved) {
        await interaction.reply({ content: texts.trackNotInQueue, flags: MessageFlags.Ephemeral }).catch(() => null);
        return;
      }
      state.queuePage = 0;
      await interaction.deferUpdate().catch(() => null);
      await playNext(guildId);
      if (state.queueMessage) {
        await state.queueMessage.edit(queuePayload(guildId)).catch(() => null);
        touchQueueMessage(state);
      }
      await sendTemporaryToChannel(guildId, texts.playingTitle(trackInfo(moved).title));
      return;
    }

    await interaction.deferUpdate().catch(() => null);

    switch (interaction.customId) {
      case 'music_pause':
        if (player) await player.setPaused(!player.paused);
        await updateNowPlaying(guildId);
        break;
      case 'music_skip': {
        if (!player) break;
        const result = await attemptSkip(guildId, interaction.user.id);
        if (result.action === 'vote') {
          await sendTemporaryToChannel(guildId, texts.voteSkipProgress(result.votes, result.needed));
        } else if (result.action === 'already') {
          await interaction.followUp({ content: texts.voteSkipAlready(result.votes, result.needed), flags: MessageFlags.Ephemeral }).catch(() => null);
        } else if (result.action === 'not-in-voice') {
          await interaction.followUp({ content: texts.voteSkipNotInVoice, flags: MessageFlags.Ephemeral }).catch(() => null);
        } else if (result.voted) {
          await sendTemporaryToChannel(guildId, texts.voteSkipPassed(result.votes, result.needed));
        }
        break;
      }
      case 'music_favorite': {
        const result = await saveCurrentToFavorites(guildId, interaction.user.id);
        await interaction.followUp({ content: result, flags: MessageFlags.Ephemeral }).catch(() => null);
        break;
      }
      case 'music_previous': {
        if (!canControlTrack(state, interaction.user.id, state.queue.current)) {
          await interaction.followUp({ content: texts.onlyOwnerControl, flags: MessageFlags.Ephemeral }).catch(() => null);
          break;
        }
        const previous = state.queue.history.at(-1);
        if (!previous) {
          await interaction.followUp({ content: texts.noPrevious, flags: MessageFlags.Ephemeral }).catch(() => null);
          break;
        }
        state.queue.history.pop();
        state.queue.tracks.unshift(previous);
        await playNext(guildId);
        break;
      }
      case 'music_loop': {
        state.loopMode = state.loopMode === 'off' ? 'track' : state.loopMode === 'track' ? 'queue' : 'off';
        await updateNowPlaying(guildId);
        break;
      }
      case 'music_stop':
        await stopMusic(guildId);
        break;
      case 'music_shuffle':
        shuffleQueue(state.queue);
        state.queuePage = 0;
        if (state.queueMessage) await state.queueMessage.edit(queuePayload(guildId)).catch(() => null);
 touchQueueMessage(state);
        break;
      case 'music_voldown':
      case 'music_volup': {
        const step = interaction.customId === 'music_volup' ? 10 : -10;
        state.volume = Math.min(100, Math.max(0, state.volume + step));
        await player?.setGlobalVolume(state.volume);
        await updateNowPlaying(guildId);
        break;
      }
      case 'music_autoplay': {
        state.autoplay = !state.autoplay;
        if (state.autoplay) state.autoplayRequester = interaction.user.id;
        await updateNowPlaying(guildId);
        if (state.autoplay) await fillAutoplayQueue(guildId);
        break;
      }
      case 'music_queue': {
        const channel = await getTextChannel(guildId);
        if (channel?.send) {
          state.queueMessage = await channel.send(queuePayload(guildId)).catch(() => null);
          touchQueueMessage(state);
        }
        break;
      }
      case 'music_prev':
      case 'music_next': {
        state.queuePage += interaction.customId === 'music_next' ? 1 : -1;
        if (state.queueMessage) {
          await state.queueMessage.edit(queuePayload(guildId)).catch(() => null);
          touchQueueMessage(state);
        }
        break;
      }
      default:
        break;
    }
  });
}

module.exports = { handleMusicInteraction };
