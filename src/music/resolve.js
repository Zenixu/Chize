const SEARCH_PREFIX = 'ytsearch:';

/**
 * Resolve identifier lewat Lavalink dengan satu percobaan ulang untuk pencarian YouTube.
 * LavaSrc kadang menerima entri yt-dlp dengan field null sehingga Lavalink gagal
 * menyusun respons track. Percobaan kedua memakai hasil YouTube yang baru.
 * @param {object} node node Shoukaku
 * @param {string} identifier identifier track
 * @returns {Promise<object>} hasil resolve dari Lavalink
 */
async function resolveWithRetry(node, identifier) {
  try {
    return await node.rest.resolve(identifier);
  } catch (error) {
    if (!identifier.startsWith(SEARCH_PREFIX)) throw error;
    return node.rest.resolve(identifier);
  }
}

module.exports = { resolveWithRetry };
