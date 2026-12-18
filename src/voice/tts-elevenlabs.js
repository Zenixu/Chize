const crypto = require('node:crypto');
const { Readable } = require('node:stream');
const {
  ELEVENLABS_MODEL_ID,
  ELEVENLABS_TIMEOUT_MS,
  ELEVENLABS_MAX_CHARS,
  ELEVENLABS_CACHE_MAX,
} = require('../config');

const VOICE_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;
const MODEL_ID_PATTERN = /^[A-Za-z0-9_.-]{3,64}$/;
// Cache hanya di memori proses: frasa umum tidak membakar kuota berulang,
// dan teks percakapan tidak pernah ditulis ke disk.
const cache = new Map();

/**
 * Ambil konfigurasi ElevenLabs dari deps/env.
 * @param {object} deps dependency test
 * @returns {{apiKey: string, voiceId: string, modelId: string}|null} konfigurasi atau null bila nonaktif
 */
function elevenLabsConfig(deps = {}) {
  const apiKey = String(deps.apiKey ?? process.env.ELEVENLABS_API_KEY ?? '').trim();
  const voiceId = String(deps.voiceId ?? process.env.ELEVENLABS_VOICE_ID ?? '').trim();
  const modelId = String(deps.modelId ?? process.env.ELEVENLABS_MODEL_ID ?? ELEVENLABS_MODEL_ID).trim();
  if (!apiKey || !voiceId) return null;
  if (!VOICE_ID_PATTERN.test(voiceId)) return null;
  if (!MODEL_ID_PATTERN.test(modelId)) return null;
  return { apiKey, voiceId, modelId };
}

/**
 * Synthesize suara Chize lewat ElevenLabs, hasil MP3 siap diputar jalur voice.
 * @param {string} text kalimat yang dibacakan
 * @param {object} [deps] dependency yang bisa diganti saat test
 * @returns {Promise<{stream: object, inputType: string}>} stream MP3
 */
async function synthesizeElevenLabsStream(text, deps = {}) {
  const config = elevenLabsConfig(deps);
  if (!config) throw new Error('ElevenLabs tidak terkonfigurasi');
  const clean = String(text ?? '').trim();
  if (!clean) throw new Error('Teks TTS kosong');
  if (clean.length > (deps.maxChars ?? ELEVENLABS_MAX_CHARS)) {
    throw new Error('Teks terlalu panjang untuk ElevenLabs');
  }
  const key = crypto.createHash('sha256')
    .update(`${config.voiceId}\n${config.modelId}\n${clean}`)
    .digest('hex');
  const cached = cache.get(key);
  if (cached) {
    cache.delete(key);
    cache.set(key, cached);
    return { stream: Readable.from([Buffer.from(cached)]), inputType: 'arbitrary' };
  }
  const fetchImpl = deps.fetch ?? globalThis.fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), deps.timeoutMs ?? ELEVENLABS_TIMEOUT_MS);
  let response;
  try {
    response = await fetchImpl(
      `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(config.voiceId)}?output_format=mp3_44100_128`,
      {
        method: 'POST',
        headers: { 'xi-api-key': config.apiKey, 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
        body: JSON.stringify({ text: clean, model_id: config.modelId }),
        signal: controller.signal,
      },
    );
  } catch (error) {
    // Jangan teruskan pesan asli: bisa memuat detail request. Cukup nama error.
    throw new Error(`ElevenLabs gagal dihubungi (${error?.name || 'Error'})`);
  } finally {
    clearTimeout(timer);
  }
  if (!response.ok) throw new Error(`ElevenLabs menolak permintaan (HTTP ${response.status})`);
  const audio = Buffer.from(await response.arrayBuffer());
  if (!audio.length) throw new Error('ElevenLabs tidak mengembalikan audio');
  cache.set(key, audio);
  while (cache.size > (deps.cacheMax ?? ELEVENLABS_CACHE_MAX)) {
    cache.delete(cache.keys().next().value);
  }
  return { stream: Readable.from([Buffer.from(audio)]), inputType: 'arbitrary' };
}

module.exports = { elevenLabsConfig, synthesizeElevenLabsStream, _cache: cache };
