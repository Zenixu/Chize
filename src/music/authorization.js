/**
 * Periksa apakah user boleh melewati track yang sedang diputar.
 * @param {?object} track track aktif
 * @param {string} userId ID user yang meminta skip
 * @returns {boolean} true bila requester cocok atau metadata requester tidak ada
 */
function shouldSkipTrack(track, userId) {
  const requesterId = track?.info?.requester;
  return !requesterId || requesterId === userId;
}

module.exports = { shouldSkipTrack };
