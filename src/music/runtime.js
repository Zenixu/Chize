/**
 * Shared music runtime: the Discord client and the Shoukaku (Lavalink)
 * manager, set once by initMusic in index.js.
 *
 * Keeping both behind one object lets every music module reach them
 * without circular imports, and makes the whole src/music folder
 * portable to a standalone music bot: only index.js wires the client.
 */
module.exports = {
  client: null,
  shoukaku: null,
};
