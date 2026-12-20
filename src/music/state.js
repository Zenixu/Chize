const { createQueue } = require('./queue');

const states = new Map();

/**
 * Get or create the music state for one guild.
 * @param {string} guildId guild id
 * @returns {object} music state
 */
function getState(guildId) {
  if (!states.has(guildId)) {
    states.set(guildId, {
      queue: createQueue(),
      queuePage: 0,
      volume: 100,
      loopMode: 'off',
      autoplay: false,
      autoplayRequester: null,
      autoplayLoading: false,
      loadingPlaylist: false,
      playlistLoadId: 0,
      channelId: null,
      controlMessage: null,
      queueMessage: null,
      queueTimer: null,
      sessionOwnerId: null,
      emptyTimer: null,
      idleTimer: null,
      sleepTimer: null,
      sleepUntil: null,
      lastFailureKey: null,
      lastFailureAt: 0,
      ops: Promise.resolve(),
    });
  }
  return states.get(guildId);
}

/**
 * Run music operations for one guild in order.
 * @param {string} guildId guild id
 * @param {Function} task async task to run
 * @returns {Promise<unknown>} operation result
 */
function enqueue(guildId, task) {
  const state = getState(guildId);
  state.ops = state.ops.then(task, task);
  return state.ops;
}

module.exports = { getState, enqueue };
