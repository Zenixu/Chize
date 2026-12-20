const { MUSIC_PAGE_SIZE, MUSIC_QUEUE_LIMIT } = require('../config');

/**
 * Buat antrean kosong untuk satu guild.
 * @returns {object} state antrean
 */
function createQueue() {
  return { current: null, tracks: [], history: [] };
}

/**
 * Tambah lagu ke antrean sampai batas queue.
 * @param {object} queue state antrean
 * @param {Array<object>} tracks lagu yang akan ditambahkan
 * @param {string|null} requesterId ID peminta lagu
 * @returns {{accepted: number, skipped: number}} jumlah lagu masuk dan tertolak
 */
function addTracks(queue, tracks, requesterId = null) {
  const accepted = tracks.slice(0, Math.max(0, MUSIC_QUEUE_LIMIT - queue.tracks.length));
  for (const track of accepted) {
    track.info ??= {};
    if (requesterId && !track.info.requester) track.info.requester = requesterId;
  }
  queue.tracks.push(...accepted);
  return { accepted: accepted.length, skipped: Math.max(0, tracks.length - accepted.length) };
}

/**
 * Pindahkan lagu ke urutan pertama antrean tanpa menukar.
 * @param {object} queue state antrean
 * @param {number} index indeks lagu pada antrean masa depan
 * @returns {?object} lagu yang dipindahkan, atau null bila index invalid
 */
function promoteTrack(queue, index) {
  if (!Number.isInteger(index) || index < 0 || index >= queue.tracks.length) return null;
  const [track] = queue.tracks.splice(index, 1);
  queue.tracks.unshift(track);
  return track;
}

/**
 * Lanjut ke lagu berikutnya dan simpan lagu sebelumnya di history.
 * @param {object} queue state antrean
 * @returns {?object} lagu berikutnya, atau null bila antrean habis
 */
function advance(queue) {
  if (queue.current) queue.history.push(queue.current);
  queue.current = queue.tracks.shift() ?? null;
  return queue.current;
}

/**
 * Kosongkan antrean dan history, hentikan lagu saat ini.
 * @param {object} queue state antrean
 * @returns {void}
 */
function clearQueue(queue) {
  queue.current = null;
  queue.tracks = [];
  queue.history = [];
}

/**
 * Buang satu lagu dari antrean masa depan.
 * @param {object} queue state antrean
 * @param {number} index indeks absolut pada antrean
 * @returns {?object} lagu yang dibuang, atau null bila index invalid
 */
function removeTrack(queue, index) {
  if (!Number.isInteger(index) || index < 0 || index >= queue.tracks.length) return null;
  const [removed] = queue.tracks.splice(index, 1);
  return removed;
}

/**
 * Kosongkan antrean masa depan tanpa menghentikan lagu saat ini.
 * @param {object} queue state antrean
 * @returns {number} jumlah lagu yang dibuang
 */
function clearUpcomingTracks(queue) {
  const count = queue.tracks.length;
  queue.tracks = [];
  return count;
}

/**
 * Lanjut ke lagu berikutnya dengan dukungan loop antrean.
 * @param {object} queue state antrean
 * @param {string} loopMode mode loop: off, track, atau queue
 * @returns {?object} lagu berikutnya, atau null bila antrean habis
 */
function nextTrack(queue, loopMode = 'off') {
  const current = queue.current;
  const next = advance(queue);
  if (loopMode === 'queue' && current) queue.tracks.push(current);
  return next;
}

/**
 * Acak urutan lagu yang akan datang.
 * @param {object} queue state antrean
 * @returns {void}
 */
function shuffleQueue(queue) {
  for (let i = queue.tracks.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [queue.tracks[i], queue.tracks[j]] = [queue.tracks[j], queue.tracks[i]];
  }
}

/**
 * Ambil halaman antrean dengan nomor absolut.
 * @param {object} queue state antrean
 * @param {number} page nomor halaman mulai dari 0
 * @returns {{page: number, totalPages: number, items: Array<object>}} isi halaman
 */
function paginateQueue(queue, page) {
  const totalPages = Math.max(1, Math.ceil(queue.tracks.length / MUSIC_PAGE_SIZE));
  const safePage = Math.min(Math.max(0, page), totalPages - 1);
  const start = safePage * MUSIC_PAGE_SIZE;
  return {
    page: safePage,
    totalPages,
    items: queue.tracks.slice(start, start + MUSIC_PAGE_SIZE).map((track, offset) => ({
      index: start + offset,
      track,
    })),
  };
}

/**
 * Ambil history terbaru dulu, dibatasi jumlahnya.
 * @param {object} queue state antrean
 * @param {number} limit jumlah maksimum
 * @returns {Array<object>} lagu history terbaru dulu
 */
function recentHistory(queue, limit = 10) {
  return queue.history.slice(-limit).reverse();
}

module.exports = {
  createQueue,
  addTracks,
  promoteTrack,
  removeTrack,
  clearUpcomingTracks,
  advance,
  nextTrack,
  clearQueue,
  shuffleQueue,
  paginateQueue,
  recentHistory,
};
