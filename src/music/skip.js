// Skip lagu: pemilik sesi atau requester bisa skip langsung; user lain
// di voice yang sama bisa vote skip (mis. pemilik sesi AFK).
//
// Ambang vote: ceil(manusia di voice / 2), minimal 1. Dengan 2 manusia
// (pemilik AFK + 1 pendengar) 1 vote cukup; 3 manusia butuh 2; 4 butuh
// 2; 5 butuh 3. Vote terikat ke track yang sedang diputar dan reset
// begitu track berganti. Satu user satu vote per track.

const runtime = require('./runtime');
const { getState } = require('./state');
const { shouldSkipTrack } = require('./authorization');
const { playNext } = require('./player');

/**
 * Jumlah vote yang dibutuhkan untuk skip.
 * @param {number} humanCount manusia di voice channel bot
 * @returns {number} ambang vote
 */
function votesNeeded(humanCount) {
  const count = Math.max(1, Math.floor(Number(humanCount) || 1));
  return Math.max(1, Math.ceil(count / 2));
}

/**
 * ID manusia yang sedang di voice channel bot satu guild.
 * @param {string} guildId ID guild
 * @returns {string[]} ID user manusia (tanpa bot, tanpa deafened tidak
 *   disaring di sini: vote tetap sah walau deafened)
 */
function humanIdsInBotVoice(guildId) {
  const channelId = runtime.shoukaku?.connections?.get(guildId)?.channelId;
  const guild = runtime.client?.guilds?.cache?.get(guildId);
  if (!channelId || !guild?.voiceStates?.cache) return [];
  const ids = [];
  for (const voiceState of guild.voiceStates.cache.values()) {
    if (voiceState.channelId === channelId && !voiceState.member?.user?.bot) {
      ids.push(voiceState.id ?? voiceState.member?.id);
    }
  }
  return ids.filter(Boolean);
}

/**
 * Coba skip atas nama user: langsung bila berhak, vote bila tidak.
 * Pemanggil harus sudah berada di dalam enqueue guild.
 * @param {string} guildId ID guild
 * @param {string} userId ID user yang meminta skip
 * @param {string[]} [humanIds] manusia di voice (default dari cache)
 * @returns {Promise<object>} {action: 'skipped'|'vote'|'already'|'not-in-voice',
 *   votes, needed} — 'skipped' juga untuk vote yang mencapai ambang
 *   (dengan voted: true)
 */
async function attemptSkip(guildId, userId, humanIds = null) {
  const state = getState(guildId);
  const track = state.queue.current;
  if (shouldSkipTrack(track, userId, state.sessionOwnerId)) {
    state.skipVotes?.clear();
    state.skipVoteTrackKey = null;
    await playNext(guildId);
    return { action: 'skipped', votes: 0, needed: 0 };
  }

  const humans = humanIds ?? humanIdsInBotVoice(guildId);
  if (!humans.includes(userId)) {
    return { action: 'not-in-voice', votes: 0, needed: votesNeeded(humans.length) };
  }

  const trackKey = track?.encoded ?? null;
  if (state.skipVoteTrackKey !== trackKey) {
    state.skipVoteTrackKey = trackKey;
    state.skipVotes = new Set();
  }
  const needed = votesNeeded(humans.length);
  if (state.skipVotes.has(userId)) {
    return { action: 'already', votes: state.skipVotes.size, needed };
  }
  state.skipVotes.add(userId);
  if (state.skipVotes.size >= needed) {
    const votes = state.skipVotes.size;
    state.skipVotes.clear();
    state.skipVoteTrackKey = null;
    await playNext(guildId);
    return { action: 'skipped', voted: true, votes, needed };
  }
  return { action: 'vote', votes: state.skipVotes.size, needed };
}

module.exports = { votesNeeded, humanIdsInBotVoice, attemptSkip };
