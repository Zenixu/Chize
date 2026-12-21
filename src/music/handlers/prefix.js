const runtime = require('../runtime');
const texts = require('../texts');
const { getState, enqueue } = require('../state');
const {
  replyTemporary, getTextChannel, lyricsPayload, validateVoice, queuePayload, touchQueueMessage,
} = require('../shared');
const { canControlTrack } = require('../authorization');
const { attemptSkip } = require('../skip');
const { handleFavoritesCommand } = require('./favorites');
const { parseSleepDuration, parseSeekPosition } = require('./slash');
const {
  promoteTrack, removeTrack, clearUpcomingTracks, advance, shuffleQueue, recentHistory,
} = require('../queue');
const { trackInfo, buildHistoryEmbed, buildHistoryControls } = require('../embed');
const {
  playCurrent, updateNowPlaying, playNext, fillAutoplayQueue,
  attachPlayerEvents, stopMusic,
} = require('../player');
const { sendTemporaryToChannel } = require('../shared');

/**
 * Proses command music selain play.
 * @param {import('discord.js').Message} message pesan pemicu
 * @param {string} command nama command tanpa prefix
 * @param {string} args argumen mentah
 * @returns {Promise<void>} selesai setelah command diproses
 */
async function handleMusicCommand(message, command, args) {
  const guildId = message.guild.id;
  if (!runtime.shoukaku) {
    await replyTemporary(message, texts.notReady, 10000);
    return;
  }
  await enqueue(guildId, async () => {
    const state = getState(guildId);
    const player = runtime.shoukaku.players.get(guildId);
    if (!player && !['queue', 'join', 'lyrics', 'autoplay', 'history', 'sleep', 'favorites', 'unfavorite'].includes(command)) {
      await replyTemporary(message, texts.nothingPlaying);
      return;
    }
    state.channelId = message.channel.id;

    switch (command) {
      case 'join': {
        const voiceError = validateVoice(message);
        if (voiceError) {
          await replyTemporary(message, voiceError);
          return;
        }
        const channelId = message.member.voice.channel.id;
        if (runtime.shoukaku.connections.get(guildId)?.channelId === channelId) {
          await message.reply(texts.alreadyInVoice);
          return;
        }
        const joined = await runtime.shoukaku.joinVoiceChannel({ guildId, channelId, shardId: 0 });
        attachPlayerEvents(guildId, joined);
        state.sessionOwnerId = message.author.id;
        await message.reply(texts.joinedVoice(channelId));
        break;
      }
      case 'pause':
      case 'resume':
        await player.setPaused(command === 'pause');
        await updateNowPlaying(guildId);
        break;
      case 'skip':
      case 'voteskip': {
        const result = await attemptSkip(guildId, message.author.id);
        if (result.action === 'vote') {
          await message.reply(texts.voteSkipProgress(result.votes, result.needed));
        } else if (result.action === 'already') {
          await replyTemporary(message, texts.voteSkipAlready(result.votes, result.needed), 5000);
        } else if (result.action === 'not-in-voice') {
          await replyTemporary(message, texts.voteSkipNotInVoice, 5000);
        } else if (result.voted) {
          await message.reply(texts.voteSkipPassed(result.votes, result.needed));
        }
        break;
      }
      case 'favorite':
      case 'favorites':
      case 'unfavorite':
        await handleFavoritesCommand(message, command, args);
        break;
      case 'stop':
        await stopMusic(guildId);
        await message.reply(texts.stopped);
        return;
      case 'queue': {
        state.queuePage = 0;
        const channel = await getTextChannel(guildId);
        if (channel?.send) state.queueMessage = await channel.send(queuePayload(guildId)).catch(() => null);
        touchQueueMessage(state);
        break;
      }
      case 'np':
        await updateNowPlaying(guildId);
        break;
      case 'lyrics': {
        const payload = await lyricsPayload(args, state.queue.current);
        if (!payload) {
          await replyTemporary(
            message,
            args ? texts.lyricsNotFound : texts.lyricsNeedTitle,
            5000,
          );
          return;
        }
        await message.reply(payload);
        break;
      }
      case 'remove': {
        const target = state.queue.tracks[Number(args) - 1];
        if (target && !canControlTrack(state, message.author.id, target)) {
          await replyTemporary(message, texts.onlyOwnerControl, 5000);
          return;
        }
        const removed = removeTrack(state.queue, Number(args) - 1);
        if (!removed) {
          await replyTemporary(message, texts.invalidQueueId, 5000);
          return;
        }
        state.queuePage = 0;
        if (state.queueMessage) {
          await state.queueMessage.edit(queuePayload(guildId)).catch(() => null);
          touchQueueMessage(state);
        }
        await message.reply(texts.removedTitle(trackInfo(removed).title));
        break;
      }
      case 'clear': {
        if (state.sessionOwnerId && state.sessionOwnerId !== message.author.id) {
          await replyTemporary(message, texts.onlyOwnerControl, 5000);
          return;
        }
        const count = clearUpcomingTracks(state.queue);
        state.queuePage = 0;
        if (state.queueMessage) {
          await state.queueMessage.edit(queuePayload(guildId)).catch(() => null);
          touchQueueMessage(state);
        }
        await message.reply(texts.clearedQueue(count));
        break;
      }
      case 'loop': {
        const mode = args.toLowerCase();
        if (!['', 'off', 'track', 'queue'].includes(mode)) {
          await replyTemporary(message, texts.loopUsage, 5000);
          return;
        }
        state.loopMode = mode === '' ? (state.loopMode === 'off' ? 'track' : 'off') : mode;
        await updateNowPlaying(guildId);
        await message.reply(`🔁 Loop: ${state.loopMode}.`);
        break;
      }
      case 'autoplay': {
        const mode = args.toLowerCase();
        if (!['', 'on', 'off', 'enable', 'disable'].includes(mode)) {
          await replyTemporary(message, texts.autoplayUsage, 5000);
          return;
        }
        state.autoplay = mode === '' ? !state.autoplay : (mode === 'on' || mode === 'enable');
        if (state.autoplay) state.autoplayRequester = message.author.id;
        await updateNowPlaying(guildId);
        if (state.autoplay) await fillAutoplayQueue(guildId);
        await message.reply(`🎼 autoplay *${state.autoplay ? 'enable' : 'disable'}*`);
        break;
      }
      case 'shuffle':
        shuffleQueue(state.queue);
        state.queuePage = 0;
        if (state.queueMessage) await state.queueMessage.edit(queuePayload(guildId)).catch(() => null);
 touchQueueMessage(state);
        break;
      case 'volume': {
        const value = Number(args);
        if (!Number.isInteger(value) || value < 0 || value > 100) {
          await replyTemporary(message, texts.volumeRange);
          return;
        }
        state.volume = value;
        await player.setGlobalVolume(value);
        await updateNowPlaying(guildId);
        break;
      }
      case 'playnext': {
        if (!canControlTrack(state, message.author.id, state.queue.current)) {
          await replyTemporary(message, texts.onlyOwnerControl, 5000);
          return;
        }
        const moved = promoteTrack(state.queue, Number(args) - 1);
        if (!moved) {
          await replyTemporary(message, texts.invalidQueueId, 5000);
          return;
        }
        state.queuePage = 0;
        await playNext(guildId);
        if (state.queueMessage) {
          await state.queueMessage.edit(queuePayload(guildId)).catch(() => null);
          touchQueueMessage(state);
        }
        await message.reply(texts.playingTitle(trackInfo(moved).title));
        break;
      }
      case 'history': {
        const recent = recentHistory(state.queue, 10);
        if (!recent.length) {
          await replyTemporary(message, texts.historyEmpty, 5000);
          return;
        }
        const nomor = Number(args);
        if (args) {
          const track = recent[nomor - 1];
          if (!track) {
            await replyTemporary(message, texts.invalidHistoryNumber, 5000);
            return;
          }
          if (!player) {
            await replyTemporary(message, texts.historyNeedsPlayer, 5000);
            return;
          }
          track.info ??= {};
          track.info.requester = message.author.id;
          state.queue.tracks.unshift(track);
          if (!state.queue.current) {
            advance(state.queue);
            await playCurrent(guildId);
            await updateNowPlaying(guildId);
          }
          await message.reply(texts.historyQueued(trackInfo(track).title));
          return;
        }
        const historyMessage = await message.reply({
          embeds: [buildHistoryEmbed({
            guildName: message.guild?.name ?? 'Chize',
            tracks: recent,
          })],
          components: buildHistoryControls(recent),
        }).catch(() => null);
        if (historyMessage?.delete) {
          const timer = setTimeout(() => historyMessage.delete().catch(() => null), 60000);
          timer.unref?.();
        }
        break;
      }
      case 'sleep': {
        const parsed = parseSleepDuration(args);
        if (parsed.error) {
          await replyTemporary(message, parsed.error, 8000);
          return;
        }
        clearTimeout(state.sleepTimer);
        state.sleepTimer = null;
        state.sleepUntil = null;
        if (parsed.off) {
          await message.reply('💤 Sleep timer cancelled.');
          return;
        }
        if (!player) {
          await replyTemporary(message, texts.nothingPlaying, 5000);
          return;
        }
        state.sleepUntil = Date.now() + parsed.ms;
        state.sleepTimer = setTimeout(() => {
          enqueue(guildId, async () => {
            await sendTemporaryToChannel(guildId, '💤 Sleep timer finished. Chize stops and leaves the voice channel.');
            await stopMusic(guildId);
          }).catch((error) => console.error('Music sleep:', error.message));
        }, parsed.ms);
        state.sleepTimer.unref?.();
        await message.reply(`💤 Sleep timer: Chize will stop in ${parsed.label}. Cancel with \`/sleep duration:off\`.`);
        break;
      }
      case 'seek': {
        const position = parseSeekPosition(args);
        if (position === null) {
          await replyTemporary(message, texts.seekUsage, 5000);
          return;
        }
        const length = trackInfo(state.queue.current).length;
        if (length && position >= length) {
          await replyTemporary(message, texts.seekTooFar, 5000);
          return;
        }
        await player.seekTo(position);
        await updateNowPlaying(guildId);
        await message.reply(`⏩ Seeked to ${Math.floor(position / 60000)}:${String(Math.floor(position / 1000) % 60).padStart(2, '0')}.`);
        break;
      }
      case 'previous': {
        if (!canControlTrack(state, message.author.id, state.queue.current)) {
          await replyTemporary(message, texts.onlyOwnerControl, 5000);
          return;
        }
        const previous = state.queue.history.at(-1);
        if (!previous) {
          await replyTemporary(message, texts.noPrevious, 5000);
          return;
        }
        state.queue.history.pop();
        state.queue.tracks.unshift(previous);
        await playNext(guildId);
        await message.reply(texts.playingTitle(trackInfo(previous).title));
        break;
      }
      default:
        break;
    }
  });
}

module.exports = { handleMusicCommand };
