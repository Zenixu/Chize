const {
  VOICE_MIN_UTTERANCE_MS,
  VOICE_MIN_RMS,
  VOICE_MIN_TRANSCRIPT_CHARS,
} = require('../config');

const SHORT_VALID_WORDS = new Set(['halo', 'hai', 'chize', 'oke', 'sip', 'gapapa', 'nggak', 'iya']);

/**
 * Cek apakah transkrip pendek masih layak jadi pertanyaan.
 * @param {string} transcript teks hasil STT
 * @returns {boolean} true bila layak
 */
function isTranscriptUsable(transcript) {
  const text = String(transcript ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (text.length < VOICE_MIN_TRANSCRIPT_CHARS) return false;
  if (/^(.)\1+$/.test(text)) return false;
  const words = text.split(' ').filter(Boolean);
  if (words.length === 1 && !SHORT_VALID_WORDS.has(words[0])) return false;
  return true;
}

/**
 * Gate ucapan sebelum dikirim ke STT/LLM.
 * @param {object} options durasi ucapan
 * @returns {{ok: boolean, reason: ?string}} hasil gate
 */
function validateUtterance(options = {}) {
  const {
    durationMs = 0,
    rms = 0,
    trimmedDurationMs = 0,
    transcript = '',
  } = options;
  if (durationMs < VOICE_MIN_UTTERANCE_MS) return { ok: false, reason: 'terlalu-pendek' };
  if (rms < VOICE_MIN_RMS) return { ok: false, reason: 'sunyi' };
  if (trimmedDurationMs < VOICE_MIN_UTTERANCE_MS) return { ok: false, reason: 'hening' };
  if (transcript && !isTranscriptUsable(transcript)) return { ok: false, reason: 'transkrip-lemah' };
  return { ok: true, reason: null };
}

module.exports = { isTranscriptUsable, validateUtterance };
