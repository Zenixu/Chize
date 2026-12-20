/**
 * Periksa apakah user boleh melewati track yang sedang diputar.
 * Boleh bila user adalah pemilik sesi (yang memasukkan Chize ke voice)
 * atau requester track itu sendiri.
 * @param {?object} track track aktif
 * @param {string} userId ID user yang meminta skip
 * @param {?string} sessionOwnerId ID pemilik sesi musik
 * @returns {boolean} true bila boleh skip
 */
function shouldSkipTrack(track, userId, sessionOwnerId = null) {
  if (sessionOwnerId && sessionOwnerId === userId) return true;
  const requesterId = track?.info?.requester;
  return !requesterId || requesterId === userId;
}

/**
 * Periksa apakah user boleh mengganti urutan/lagu (playnext, previous,
 * promote, remove, clear). Pemilik sesi selalu boleh; user biasa hanya
 * boleh atas track yang dia request sendiri.
 * @param {object} state state guild (punya sessionOwnerId)
 * @param {string} userId ID user
 * @param {?object} track track terkait, bila ada
 * @returns {boolean} true bila boleh
 */
function canControlTrack(state, userId, track = null) {
  if (state?.sessionOwnerId && state.sessionOwnerId === userId) return true;
  const requesterId = track?.info?.requester;
  if (!state?.sessionOwnerId && !requesterId) return true;
  return Boolean(requesterId) && requesterId === userId;
}

module.exports = { shouldSkipTrack, canControlTrack };
