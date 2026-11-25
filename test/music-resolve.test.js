const test = require('node:test');
const assert = require('node:assert/strict');
const { resolveWithRetry } = require('../src/music/resolve');

/**
 * Buat node Shoukaku palsu dengan deretan hasil.
 * @param {Array<object|Error>} results hasil atau error per pemanggilan
 * @returns {object} node palsu beserta penghitung panggilan
 */
function makeNode(results) {
  const calls = [];
  return {
    calls,
    rest: {
      resolve: async (identifier) => {
        calls.push(identifier);
        const next = results[calls.length - 1];
        if (next instanceof Error) throw next;
        return next;
      },
    },
  };
}

test('resolve sukses tidak mengulang', async () => {
  const node = makeNode([{ loadType: 'search' }]);
  const result = await resolveWithRetry(node, 'ytsearch:juicy luicy');
  assert.equal(result.loadType, 'search');
  assert.deepEqual(node.calls, ['ytsearch:juicy luicy']);
});

test('resolve ytsearch gagal sekali lalu diulang', async () => {
  const node = makeNode([new Error('NullPointerException'), { loadType: 'search' }]);
  const result = await resolveWithRetry(node, 'ytsearch:crayon case surabaya');
  assert.equal(result.loadType, 'search');
  assert.equal(node.calls.length, 2);
});

test('resolve ytsearch gagal dua kali tetap melempar error', async () => {
  const node = makeNode([new Error('pertama'), new Error('kedua')]);
  await assert.rejects(() => resolveWithRetry(node, 'ytsearch:crayon'), /kedua/);
  assert.equal(node.calls.length, 2);
});

test('resolve URL tidak diulang saat gagal', async () => {
  const node = makeNode([new Error('gagal')]);
  await assert.rejects(
    () => resolveWithRetry(node, 'https://www.youtube.com/watch?v=g8ENtHe2hMU'),
    /gagal/,
  );
  assert.equal(node.calls.length, 1);
});
