const test = require('node:test');
const assert = require('node:assert/strict');
const {
  formatDuration,
  buildNowPlayingEmbed,
  buildNowPlayingControls,
  buildQueueEmbed,
  buildQueueControls,
  buildSearchPicker,
} = require('../src/music/embed');

/**
 * Track palsu untuk test embed.
 * @returns {object} track
 */
function makeTrack() {
  return {
    info: {
      title: 'Lagu Satu',
      author: 'Artis',
      length: 215000,
      sourceName: 'youtube',
      requester: '123',
      artworkUrl: 'https://example.com/art.jpg',
    },
  };
}

test('formatDuration menampilkan mm:ss', () => {
  assert.equal(formatDuration(0), '0:00');
  assert.equal(formatDuration(215000), '3:35');
  assert.equal(formatDuration(3723000), '1:02:03');
});

test('embed now playing memakai dua field inline tanpa sumber', () => {
  const embed = buildNowPlayingEmbed({ track: makeTrack(), position: 60000, volume: 80 }).toJSON();

  assert.match(embed.title, /Sedang Diputar/);
  assert.match(embed.description, /Lagu Satu/);
  assert.equal(embed.fields.length, 2);
  assert.ok(embed.fields.every((field) => field.inline === true));
  assert.match(embed.fields[0].value, /<@123>/);
  assert.match(embed.footer.text, /Volume: 80%/);
});

test('kontrol now playing punya pause dinamis dan tidak lebih dari 5 per baris', () => {
  const rows = buildNowPlayingControls(true).map((row) => row.toJSON());

  assert.match(rows[0].components[0].label, /Resume/);
  assert.ok(rows.every((row) => row.components.length <= 5));
  assert.equal(rows[1].components.some((component) => component.custom_id === 'music_promote'), false);
  const ids = rows.flatMap((row) => row.components.map((component) => component.custom_id));
  assert.ok(ids.includes('music_shuffle'));
  assert.ok(ids.includes('music_lyrics'));
  assert.equal(ids.includes('music_next'), false);
  assert.deepEqual(
    rows[1].components.map((component) => component.label),
    ['🔉-', '🔊+', '🔁 Autoplay OFF', '📼 Queue', '✖ Close'],
  );
});

test('tombol autoplay menampilkan status aktif', () => {
  const rows = buildNowPlayingControls(false, true).map((row) => row.toJSON());
  const button = rows[1].components.find((component) => component.custom_id === 'music_autoplay');
  assert.equal(button.label, '🔁 Autoplay ON');
  assert.equal(button.style, 3);
});

test('kontrol queue kosong hanya memuat tombol', () => {
  const controls = buildQueueControls({ page: 0, totalPages: 1, items: [] }).map((row) => row.toJSON());

  assert.equal(controls.length, 1);
  assert.equal(controls[0].components.length, 4);
  assert.ok(controls[0].components.some((component) => component.custom_id === 'music_shuffle'));
});

test('hasil pencarian tampil sebagai picker 1-10', () => {
  const tracks = Array.from({ length: 10 }, (_, index) => ({
    info: { title: `Lagu ${index + 1}`, author: 'Artis', length: 180000 },
  }));
  const payload = buildSearchPicker('lagu uji', tracks);
  const embed = payload.embeds[0].toJSON();
  const components = payload.components.map((row) => row.toJSON());

  assert.match(embed.description, /10\.\*\* Lagu 10/);
  assert.equal(components[0].components[0].custom_id, 'music_pick');
  assert.equal(components[0].components[0].options.length, 10);
});

test('embed queue dan select menu memakai nomor absolut', () => {
  const page = { page: 0, totalPages: 2, items: [{ index: 10, track: makeTrack() }] };
  const embed = buildQueueEmbed({ guildName: 'Rumah', page }).toJSON();
  const controls = buildQueueControls(page).map((row) => row.toJSON());

  assert.match(embed.description, /\*\*11\.\*\* Lagu Satu/);
  assert.equal(controls[0].components[0].type, 3);
  assert.equal(controls[0].components[0].options[0].value, '10');
});
