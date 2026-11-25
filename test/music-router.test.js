const test = require('node:test');
const assert = require('node:assert/strict');
const { classifyInput, extractTracks, limitTracks } = require('../src/music/router');

test('URL YouTube dikenali tanpa parameter tracking', () => {
  const video = classifyInput('https://www.youtube.com/watch?v=abc123&si=xyz&t=42');
  assert.equal(video.source, 'youtube');
  assert.equal(video.kind, 'track');
  assert.equal(video.identifier, 'https://www.youtube.com/watch?v=abc123');

  const playlist = classifyInput('https://music.youtube.com/playlist?list=PL123&si=xyz');
  assert.equal(playlist.kind, 'playlist');
  assert.equal(playlist.identifier, 'https://www.youtube.com/playlist?list=PL123');
});

test('watch dengan list biasa memakai video, bukan playlist', () => {
  const result = classifyInput('https://www.youtube.com/watch?v=abc123&list=PL123');
  assert.equal(result.kind, 'track');
  assert.equal(result.identifier, 'https://www.youtube.com/watch?v=abc123');
});

test('watch dengan list RD diperlakukan playlist mix', () => {
  const result = classifyInput('https://www.youtube.com/watch?v=zwZEH1-G7MQ&list=RDMMg8ENtHe2hMU&index=1');
  assert.equal(result.kind, 'playlist');
  assert.equal(result.identifier, 'https://www.youtube.com/watch?v=zwZEH1-G7MQ&list=RDMMg8ENtHe2hMU');
});

test('ID video polos dan host lain ditolak', () => {
  assert.equal(classifyInput('dQw4w9WgXcQ').identifier, 'ytsearch:dQw4w9WgXcQ');
  assert.match(classifyInput('https://soundcloud.com/foo/bar').error, /YouTube dan Spotify/);
  assert.match(classifyInput('https://youtube.com/').error, /tidak didukung/);
});

test('URL dan URI Spotify dikenali', () => {
  const album = classifyInput('https://open.spotify.com/intl-id/album/abc123?si=xyz');
  assert.equal(album.source, 'spotify');
  assert.equal(album.kind, 'album');
  assert.equal(album.identifier, 'https://open.spotify.com/album/abc123');

  const track = classifyInput('spotify:track:def456');
  assert.equal(track.identifier, 'https://open.spotify.com/track/def456');
});

test('Source Spotify selain lagu, album, playlist ditolak', () => {
  assert.match(classifyInput('https://open.spotify.com/artist/abc').error, /bukan lagu/);
  assert.match(classifyInput('https://open.spotify.com/episode/abc').error, /bukan lagu/);
});

test('Teks biasa jadi pencarian YouTube', () => {
  const result = classifyInput('play lantas juicy luicy');
  assert.equal(result.identifier, 'ytsearch:play lantas juicy luicy');
});

test('extractTracks menangani hasil Lavalink', () => {
  const track = { info: { title: 'Satu' } };
  assert.equal(extractTracks({ loadType: 'track', data: track }).tracks[0], track);
  assert.equal(extractTracks({ loadType: 'playlist', data: { info: { name: 'List' }, tracks: [track] } }).name, 'List');
  assert.equal(extractTracks({ loadType: 'search', data: [track] }).tracks.length, 1);
  assert.equal(extractTracks({ loadType: 'empty', data: {} }).error, 'empty');
  assert.equal(extractTracks({ loadType: 'error', data: {} }).error, 'error');
});

test('limitTracks memotong sesuai sisa slot', () => {
  const tracks = Array.from({ length: 600 }, (_, index) => ({ title: String(index) }));
  const result = limitTracks(tracks, 0);
  assert.equal(result.accepted.length, 500);
  assert.equal(result.skipped, 100);
});
