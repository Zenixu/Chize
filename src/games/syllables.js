const { MIN_WORD_LENGTH, WORD_PATTERN } = require('../config');

const VOWELS = new Set(['a', 'i', 'u', 'e', 'o']);
const DIPHTHONGS = ['ai', 'au', 'oi'];
const DIGRAPHS = ['ng', 'ny', 'kh', 'sy'];

// Gugus konsonan yang sah sebagai onset suku kata bahasa Indonesia.
const VALID_ONSETS = new Set([
  'pr', 'tr', 'kr', 'br', 'dr', 'gr', 'fr', 'sr',
  'pl', 'kl', 'bl', 'gl', 'fl', 'sl',
  'sp', 'st', 'sk', 'sm', 'sn', 'sw',
  'str', 'spr', 'skr', 'spl',
]);

const ENGLISH_VOWELS = new Set(['a', 'e', 'i', 'o', 'u', 'y']);
const ENGLISH_VOWEL_DIGRAPHS = new Set(['ai', 'au', 'oi', 'oa', 'ee', 'oo', 'ea', 'ou', 'ie', 'ue']);
const ENGLISH_ONSETS = new Set([
  'b', 'c', 'd', 'f', 'g', 'h', 'j', 'k', 'l', 'm', 'n', 'p', 'r', 's', 't', 'v', 'w', 'y', 'z',
  'ch', 'sh', 'th', 'ph', 'wh', 'ck', 'qu',
  'br', 'cr', 'dr', 'fr', 'gr', 'pr', 'tr', 'bl', 'cl', 'fl', 'gl', 'pl', 'sl',
  'sc', 'sk', 'sm', 'sn', 'sp', 'st', 'sw', 'tw', 'ti', 'ci', 'si',
  'scr', 'spl', 'spr', 'str', 'shr', 'thr',
]);
const MAX_ENGLISH_ONSET_LENGTH = 3;

/**
 * Ambil suku kata terakhir versi Inggris untuk sambung kata.
 * Heuristik: suku vokal terakhir + konsonan akhir + onset yang sah.
 * @param {string} word kata sudah huruf kecil
 * @returns {string} suku kata terakhir
 */
function getLastEnglishSyllable(word) {
  const text = word.toLowerCase();
  const length = text.length;
  if (length === 0) return text;

  // Silent final e: "make"/"house" dibaca satu suku kata, bukan "ke"/"se".
  const silentFinalE = length > 3 && text[length - 1] === 'e'
    && !ENGLISH_VOWELS.has(text[length - 2]) && ENGLISH_VOWELS.has(text[length - 3]);

  let vowelIndex = -1;
  const scanFrom = silentFinalE ? length - 3 : length - 1;
  for (let i = scanFrom; i >= 0; i -= 1) {
    if (ENGLISH_VOWELS.has(text[i])) {
      vowelIndex = i;
      break;
    }
  }
  if (vowelIndex < 0) return text;

  if (vowelIndex > 0
    && ENGLISH_VOWEL_DIGRAPHS.has(text.slice(vowelIndex - 1, vowelIndex + 1))) {
    vowelIndex -= 1;
  }

  let start = vowelIndex;
  for (let size = MAX_ENGLISH_ONSET_LENGTH; size >= 1; size -= 1) {
    const from = vowelIndex - size;
    if (from < 0) continue;
    if (ENGLISH_ONSETS.has(text.slice(from, vowelIndex))) {
      start = from;
      break;
    }
  }
  return text.slice(start);
}

/**
 * Ambil suku kata terakhir. Dipakai sebagai awalan kata berikutnya.
 * Diftong, digraf, dan gugus onset diperlakukan sebagai satu kesatuan agar
 * hasilnya cocok dengan pembagian suku kata KBBI, bukan sekadar suku akhir.
 * @param {string} word kata sudah dalam huruf kecil
 * @returns {string} suku kata terakhir
 */
function getLastSyllable(word) {
  const text = word.toLowerCase();
  const length = text.length;
  let vowelIndex = -1;

  if (length >= 2 && DIPHTHONGS.includes(text.slice(-2))) {
    vowelIndex = length - 2;
  } else {
    for (let i = length - 1; i >= 0; i -= 1) {
      if (VOWELS.has(text[i])) {
        vowelIndex = i;
        break;
      }
    }
  }

  if (vowelIndex < 0) return text;

  let syllableStart = vowelIndex;
  if (vowelIndex === 0) return text.slice(syllableStart);

  const beforeVowel = vowelIndex - 1;
  if (VOWELS.has(text[beforeVowel])) return text.slice(syllableStart);

  const beforeDigraph = text.slice(beforeVowel - 1, beforeVowel + 1);
  if (beforeVowel >= 1 && DIGRAPHS.includes(beforeDigraph)) {
    return text.slice(beforeVowel - 1);
  }

  const twoConsonants = beforeVowel - 1;
  if (twoConsonants < 0 || VOWELS.has(text[twoConsonants])) {
    return text.slice(beforeVowel);
  }

  const digraphBeforePair = text.slice(twoConsonants - 1, twoConsonants + 1);
  if (twoConsonants >= 1 && DIGRAPHS.includes(digraphBeforePair)) {
    return text.slice(beforeVowel);
  }

  const threeConsonants = twoConsonants >= 1 ? text.slice(twoConsonants - 1, beforeVowel + 1) : '';
  const pair = text.slice(twoConsonants, beforeVowel + 1);
  if (VALID_ONSETS.has(threeConsonants)) {
    syllableStart = twoConsonants - 1;
  } else if (VALID_ONSETS.has(pair)) {
    syllableStart = twoConsonants;
  } else {
    syllableStart = beforeVowel;
  }

  return text.slice(syllableStart);
}

/**
 * Cek kata terhadap daftar KBBI lokal.
 * @param {string} word kata dari chat
 * @param {Set<string>} wordSet kamus yang sudah dimuat
 * @returns {boolean} true bila kata boleh dipakai
 */
function isValidWord(word, wordSet) {
  const normalized = word.toLowerCase().trim();
  return WORD_PATTERN.test(normalized) && normalized.length >= MIN_WORD_LENGTH && wordSet.has(normalized);
}

module.exports = { getLastSyllable, getLastEnglishSyllable, isValidWord };
