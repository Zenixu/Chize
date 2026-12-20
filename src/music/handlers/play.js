const runtime = require('../runtime');
const texts = require('../texts');
const { getState, enqueue } = require('../state');
const { replyTemporary, validateVoice } = require('../shared');
const { classifyInput, extractTracks } = require('../router');
const { resolveSpotifyQueueFast } = require('../spotify');
const { resolveWithRetry } = require('../resolve');
const { addTracks, advance } = require('../queue');
const { buildSearchPicker } = require('../embed');
const {
  clearLeaveTimers, playCurrent, updateNowPlaying, attachPlayerEvents,
} = require('../player');

/**
 * Proses command c!play.
 * @param {import('discord.js').Message} message pesan pemicu
 * @param {string} input URL atau query
 * @returns {Promise<void>} selesai setelah lagu masuk queue
 */
async function handlePlay(message, input) {
  const guildId = message.guild.id;
  if (!runtime.shoukaku) {
    await replyTemporary(message, texts.notReady, 10000);
    return;
  }
  await enqueue(guildId, async () => {
    const voiceError = validateVoice(message);
    if (voiceError) {
      await replyTemporary(message, voiceError);
      return;
    }

    const route = classifyInput(input);
    if (route.error) {
      await replyTemporary(message, route.error);
      return;
    }
    const node = runtime.shoukaku.options.nodeResolver(runtime.shoukaku.nodes);
    if (!node) {
      await replyTemporary(message, texts.notReady, 10000);
      return;
    }

    const state = getState(guildId);
    state.channelId = message.channel.id;
    clearLeaveTimers(state);

    let player = runtime.shoukaku.players.get(guildId);
    if (!player) {
      player = await runtime.shoukaku.joinVoiceChannel({
        guildId,
        channelId: message.member.voice.channel.id,
        shardId: 0,
      });
      attachPlayerEvents(guildId, player);
      state.sessionOwnerId = message.author.id;
    }

    if (route.source === 'spotify') {
      if (state.loadingPlaylist) {
        await replyTemporary(message, texts.playlistLoading, 5000);
        return;
      }
      state.loadingPlaylist = true;
      const loadId = ++state.playlistLoadId;
      const staged = await resolveSpotifyQueueFast(
        route.identifier,
        (identifier) => resolveWithRetry(node, identifier),
        undefined,
        async (track) => enqueue(guildId, async () => {
          if (loadId !== state.playlistLoadId) return;
          if (!track.info) track.info = {};
          track.info.requester = message.author.id;
          addTracks(state.queue, [track], message.author.id);
          if (!state.queue.current) {
            advance(state.queue);
            await playCurrent(guildId);
          }
          await updateNowPlaying(guildId);
        }),
      );
      if ('error' in staged) {
        state.loadingPlaylist = false;
        await replyTemporary(
          message,
          staged.error === 'error'
            ? texts.spotifyUnreadable
            : texts.spotifyFirstMissing,
          8000,
        );
        return;
      }

      let queuedPosition = null;
      if (!state.queue.current) {
        state.queue.current = staged.first;
        staged.first.info.requester = message.author.id;
        await playCurrent(guildId);
        await updateNowPlaying(guildId);
      } else {
        staged.first.info.requester = message.author.id;
        queuedPosition = state.queue.tracks.length + 1;
        addTracks(state.queue, [staged.first], message.author.id);
      }
      await message.reply(
        queuedPosition
          ? texts.playlistQueued(staged.name, queuedPosition)
          : texts.playlistLoaded(staged.name),
      );
      staged.remaining
        .then(() => enqueue(guildId, async () => {
          if (loadId !== state.playlistLoadId) return;
          state.loadingPlaylist = false;
          await updateNowPlaying(guildId);
        }))
        .catch((error) => {
          console.error('Spotify playlist resolve:', error.message);
          enqueue(guildId, async () => {
            if (loadId !== state.playlistLoadId) return;
            state.loadingPlaylist = false;
            await updateNowPlaying(guildId);
          }).catch((queueError) => console.error('Spotify playlist queue:', queueError.message));
        });
      return;
    }

    let result;
    try {
      result = await resolveWithRetry(node, route.identifier);
    } catch (error) {
      console.error('Music resolve:', error.message);
      await replyTemporary(message, texts.notReady, 10000);
      return;
    }
    const extracted = extractTracks(result);
    if (extracted.error === 'empty') {
      await replyTemporary(message, texts.noResults(input), 5000);
      return;
    }
    if (extracted.error === 'error') {
      await replyTemporary(message, texts.loadFailed, 10000);
      return;
    }

    if (route.kind === 'search') {
      const tracks = extracted.tracks.slice(0, 10);
      if (!tracks.length) {
        await replyTemporary(message, texts.noResults(input), 5000);
        return;
      }
      state.searchPickers ??= new Map();
      for (const picker of state.searchPickers.values()) clearTimeout(picker.timer);
      state.searchPickers.clear();
      for (const track of tracks) {
        if (!track.info) track.info = {};
        track.info.requester = message.author.id;
      }
      const pickerMessage = await message.reply(buildSearchPicker(input, tracks));
      const timer = setTimeout(() => {
        state.searchPickers.delete(pickerMessage.id);
        pickerMessage.delete().catch(() => null);
      }, 60000);
      timer.unref?.();
      state.searchPickers.set(pickerMessage.id, {
        requesterId: message.author.id,
        channelId: message.channel.id,
        voiceChannelId: message.member.voice.channel.id,
        tracks,
        timer,
      });
      return;
    }

    const tracks = extracted.tracks;
    for (const track of tracks) {
      if (!track.info) track.info = {};
      track.info.requester = message.author.id;
    }
    const { accepted, skipped } = addTracks(state.queue, tracks, message.author.id);
    if (!accepted) {
      await replyTemporary(message, texts.queueFull, 5000);
      return;
    }
    if (!state.queue.current) {
      advance(state.queue);
      await playCurrent(guildId);
    }
    await updateNowPlaying(guildId);
    const skippedText = skipped ? ` (${skipped} tracks trimmed)` : '';
    await message.reply(texts.addedTracks(accepted, extracted.name, skippedText));
  });
}

module.exports = { handlePlay };
