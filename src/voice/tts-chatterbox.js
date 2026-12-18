const crypto = require('node:crypto');
const { Readable } = require('node:stream');
const {
  CHIZE_TTS_TIMEOUT_MS,
  CHIZE_TTS_MAX_CHARS,
  CHIZE_TTS_CACHE_MAX,
} = require('../config');

// Cache hanya di memori proses: frasa umum tidak generate ulang di Colab,
// dan teks percakapan tidak pernah ditulis ke disk.
const cache = new Map();

/**
 * Ambil konfigurasi server TTS Chatterbox (Colab) dari deps/env.
 * @param {object} deps dependency test
 * @returns {{url: string, token: string}|null} konfigurasi atau null bila nonaktif
 */
function chatterboxConfig(deps = {}) {
  const rawUrl = String(deps.url ?? process.env.CHIZE_TTS_URL ?? '').trim();
  const token = String(deps.token ?? process.env.CHIZE_TTS_TOKEN ?? '').trim();
  if (!rawUrl || !token) return null;
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  return { url: rawUrl.replace(/\/+$/, ''), token };
}

/**
 * Synthesize suara Chize lewat server Chatterbox Indonesia di Colab.
 * Hasil WAV siap diputar jalur voice yang ada.
 * @param {string} text kalimat yang dibacakan
 * @param {object} [deps] dependency yang bisa diganti saat test
 * @returns {Promise<{stream: object, inputType: string}>} stream WAV
 */
async function synthesizeChatterboxStream(text, deps = {}) {
  const config = chatterboxConfig(deps);
  if (!config) throw new Error('TTS Chatterbox tidak terkonfigurasi');
  const clean = String(text ?? '').trim();
  if (!clean) throw new Error('Teks TTS kosong');
  if (clean.length > (deps.maxChars ?? CHIZE_TTS_MAX_CHARS)) {
    throw new Error('Teks terlalu panjang untuk TTS Chatterbox');
  }
  const key = crypto.createHash('sha256').update(clean).digest('hex');
  const cached = cache.get(key);
  if (cached) {
    cache.delete(key);
    cache.set(key, cached);
    return { stream: Readable.from([Buffer.from(cached)]), inputType: 'arbitrary' };
  }
  const fetchImpl = deps.fetch ?? globalThis.fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), deps.timeoutMs ?? CHIZE_TTS_TIMEOUT_MS);
  let response;
  try {
    response = await fetchImpl(`${config.url}/tts`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.token}`, 'Content-Type': 'application/json', Accept: 'audio/wav' },
      body: JSON.stringify({ text: clean }),
      signal: controller.signal,
    });
  } catch (error) {
    // Jangan teruskan pesan asli: bisa memuat URL/token. Cukup nama error.
    throw new Error(`Server TTS Chize gagal dihubungi (${error?.name || 'Error'})`);
  } finally {
    clearTimeout(timer);
  }
  if (!response.ok) throw new Error(`Server TTS Chize menolak permintaan (HTTP ${response.status})`);
  const audio = Buffer.from(await response.arrayBuffer());
  if (!audio.length) throw new Error('Server TTS Chize tidak mengembalikan audio');
  cache.set(key, audio);
  while (cache.size > (deps.cacheMax ?? CHIZE_TTS_CACHE_MAX)) {
    cache.delete(cache.keys().next().value);
  }
  return { stream: Readable.from([Buffer.from(audio)]), inputType: 'arbitrary' };
}

module.exports = { chatterboxConfig, synthesizeChatterboxStream, _cache: cache };
