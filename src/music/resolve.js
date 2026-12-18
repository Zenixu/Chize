/**
 * Resolve identifier ke Lavalink dengan retry singkat.
 * Node kadang belum siap sesaat setelah reconnect; coba lagi beberapa kali
 * sebelum menyerah supaya c!play tidak langsung gagal.
 * @param {object} node node Lavalink (shoukaku)
 * @param {string} identifier identifier ytsearch:/URL
 * @param {number} [tries] jumlah percobaan
 * @returns {Promise<object>} hasil loadtracks Lavalink
 */
async function resolveWithRetry(node, identifier, tries = 3) {
  let lastError;
  for (let attempt = 0; attempt < tries; attempt += 1) {
    try {
      return await node.rest.resolve(identifier);
    } catch (error) {
      lastError = error;
      if (attempt < tries - 1) {
        await new Promise((resolve) => setTimeout(resolve, 1000 * (attempt + 1)));
      }
    }
  }
  throw lastError;
}

module.exports = { resolveWithRetry };
