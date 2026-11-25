const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', 'data');
const WORDS_FILE = path.join(DATA_DIR, 'words.json');
const DEFINITIONS_FILE = path.join(DATA_DIR, 'kbbi.json');
const BASE_URL = 'https://kbbi.web.id';

const DELAY_MS = 200;
const RETRY_DELAY_MS = 3000;
const MAX_ATTEMPTS = 3;
const MIN_WORD_LENGTH = 3;
const MAX_DEFINITION_LENGTH = 500;
const MIN_WORDS = 50000;
const MIN_DEFINITIONS = 50000;
const PROGRESS_FILE = '/tmp/opencode/kbbi-direct-progress.json';
const SAVE_EVERY = 10;
const REQUIRED_WORDS = ['makan', 'nasi', 'kucing', 'rumah', 'pergi', 'komputer'];
const REJECTED_WORDS = ['krab', 'kutuhujoxu'];

/**
 * Ubah HTML KBBI jadi teks polos.
 * @param {string} html teks dari field w atau d
 * @returns {string} teks bersih
 */
function cleanHtml(html) {
  return String(html ?? '')
    .replace(/&#183;/g, '')
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Normalisasi lema menjadi kata yang dipakai game.
 * @param {string} value lema mentah dari KBBI
 * @returns {?string} kata huruf kecil, atau null bila bukan kata tunggal
 */
function normalizeWord(value) {
  const word = cleanHtml(value)
    .toLowerCase()
    .replace(/-\d+$/, '');
  return /^[a-z]+$/.test(word) && word.length >= MIN_WORD_LENGTH ? word : null;
}

/**
 * Ambil satu halaman ajax_test dengan retry.
 * @param {string} prefix awalan dua huruf
 * @returns {Promise<Array<object>>} entri KBBI
 */
async function fetchPrefix(prefix) {
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    try {
      const response = await fetch(`${BASE_URL}/${prefix}/ajax_test`, {
        signal: AbortSignal.timeout(30000),
        headers: { 'User-Agent': 'Chize-KBBI-refresh/1.0' },
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await response.json();
    } catch (error) {
      if (attempt === MAX_ATTEMPTS) throw new Error(`${prefix}: ${error.message}`);
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS * attempt));
    }
  }
  return [];
}

/**
 * Muat progres scrape supaya bisa lanjut setelah situs down.
 * @returns {object} progres sebelumnya
 */
function loadProgress() {
  if (!fs.existsSync(PROGRESS_FILE)) {
    return { completed: [], words: [], definitions: {}, defined: [] };
  }
  const saved = JSON.parse(fs.readFileSync(PROGRESS_FILE, 'utf8'));
  return { ...saved, defined: saved.defined ?? [] };
}

/**
 * Simpan progres scrape.
 * @param {object} progress progres terkini
 * @returns {void}
 */
function saveProgress(progress) {
  fs.writeFileSync(PROGRESS_FILE, JSON.stringify(progress));
}

/**
 * Ambil arti untuk satu lema dari hasil ajax_test kata itu sendiri.
 * @param {Array<object>} entries entri hasil pencarian
 * @param {string} word kata yang dicari
 * @returns {?string} arti pertama yang tidak kosong
 */
function findDefinition(entries, word) {
  for (const entry of entries) {
    if (normalizeWord(entry.w) !== word) continue;
    const definition = cleanHtml(entry.d);
    if (definition && !/^arti tidak ditemukan\.?$/i.test(definition)) return definition;
  }
  return null;
}

/**
 * Kumpulkan kata dari prefix, lalu arti dari endpoint kata itu sendiri.
 * @returns {Promise<{words: string[], definitions: object}>} snapshot KBBI
 */
async function collectSnapshot() {
  const progress = loadProgress();
  const words = new Set(progress.words);
  const definitions = progress.definitions;
  const completed = new Set(progress.completed);
  const defined = new Set(progress.defined);
  const prefixes = [];
  for (const first of 'abcdefghijklmnopqrstuvwxyz') {
    for (const second of 'abcdefghijklmnopqrstuvwxyz') {
      if (!completed.has(first + second)) prefixes.push(first + second);
    }
  }

  let processed = 0;
  try {
    for (const prefix of prefixes) {
      const entries = await fetchPrefix(prefix);
      for (const entry of entries) {
        const word = normalizeWord(entry.w);
        if (!word) continue;
        words.add(word);
      }
      completed.add(prefix);
      processed += 1;
      if (processed % SAVE_EVERY === 0) {
        saveProgress({ completed: [...completed], words: [...words], definitions, defined: [...defined] });
      }
      await new Promise((resolve) => setTimeout(resolve, DELAY_MS));
    }

    for (const word of [...words].sort()) {
      if (defined.has(word)) continue;
      const definition = findDefinition(await fetchPrefix(word), word);
      if (definition) definitions[word] = definition.slice(0, MAX_DEFINITION_LENGTH);
      defined.add(word);
      processed += 1;
      if (processed % SAVE_EVERY === 0) {
        saveProgress({ completed: [...completed], words: [...words], definitions, defined: [...defined] });
      }
      await new Promise((resolve) => setTimeout(resolve, DELAY_MS));
    }
  } finally {
    saveProgress({ completed: [...completed], words: [...words], definitions, defined: [...defined] });
  }

  return { words: [...words].sort(), definitions };
}

/**
 * Tolak snapshot yang jelas-jelas tidak lengkap sebelum menimpa data.
 * @param {{words: string[], definitions: object}} snapshot data hasil scrape
 * @returns {void}
 */
function validateSnapshot(snapshot) {
  const wordSet = new Set(snapshot.words);
  const definitionCount = Object.keys(snapshot.definitions).length;

  if (snapshot.words.length < MIN_WORDS || definitionCount < MIN_DEFINITIONS) {
    throw new Error(`Snapshot terlalu kecil: ${snapshot.words.length} kata, ${definitionCount} arti`);
  }
  for (const word of REQUIRED_WORDS) {
    if (!wordSet.has(word)) throw new Error(`Kata wajib tidak ada: ${word}`);
  }
  for (const word of REJECTED_WORDS) {
    if (wordSet.has(word)) throw new Error(`Kata invalid ikut terambil: ${word}`);
  }
}

/**
 * Tulis file lewat file sementara supaya data lama tetap utuh bila gagal.
 * @param {string} target path file tujuan
 * @param {unknown} value nilai yang ditulis
 * @returns {void}
 */
function writeAtomic(target, value) {
  const temporary = `${target}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(value));
  fs.renameSync(temporary, target);
}

/**
 * Jalankan refresh data KBBI dari kbbi.web.id.
 * @returns {Promise<void>} selesai setelah data ditulis
 */
async function main() {
  const snapshot = await collectSnapshot();
  validateSnapshot(snapshot);
  writeAtomic(WORDS_FILE, snapshot.words);
  writeAtomic(DEFINITIONS_FILE, snapshot.definitions);
  console.log(`KBBI refresh: ${snapshot.words.length} kata, ${Object.keys(snapshot.definitions).length} arti`);
}

if (require.main === module) {
  main().catch((error) => {
    console.error('KBBI refresh gagal:', error.message);
    process.exitCode = 1;
  });
}

module.exports = { cleanHtml, normalizeWord, findDefinition, validateSnapshot, collectSnapshot };
