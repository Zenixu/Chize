const { createQueue } = require('./queue');
const { schedulePersist, persistNow, restoreQueue } = require('./persistence');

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
      skipVotes: new Set(),
      skipVoteTrackKey: null,
      voiceChannelId: null,
      restored: false,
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
  const run = async () => {
    // Hook sentral persistensi: semua mutasi antrean (play, skip,
    // previous, playnext, remove, clear, shuffle, stop, autoplay fill)
    // berjalan lewat enqueue, jadi cukup di sini — pulihkan sekali di
    // pemakaian pertama, lalu jadwalkan snapshot ter-debounce sesudahnya.
    if (!state.restored) {
      state.restored = true;
      await restoreQueue(guildId, state).catch(() => null);
    }
    try {
      return await task();
    } finally {
      schedulePersist(guildId, state);
    }
  };
  state.ops = state.ops.then(run, run);
  return state.ops;
}

/**
 * Tulis snapshot semua guild sekarang (dipanggil saat shutdown/rotasi
 * supaya perubahan antrean terakhir tidak hilang kena debounce).
 * @returns {Promise<void>} selesai setelah semua snapshot dicoba tulis
 */
async function flushAllPersist() {
  await Promise.all([...states.entries()].map(
    ([guildId, state]) => persistNow(guildId, state).catch(() => null),
  ));
}

module.exports = { getState, enqueue, flushAllPersist };
