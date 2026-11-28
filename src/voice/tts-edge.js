const { MsEdgeTTS, OUTPUT_FORMAT } = require('msedge-tts');
const {
  VOICE_TTS_VOICE,
  VOICE_TTS_RATE,
  VOICE_TTS_PITCH,
  VOICE_TTS_VOLUME,
  VOICE_TTS_TIMEOUT_MS,
} = require('../config');

/**
 * Escape teks sebelum masuk SSML.
 * @param {string} text teks mentah
 * @returns {string} teks aman untuk SSML
 */
function escapeSsml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

let sharedClient = null;

/**
 * Buat atau ambil klien Edge TTS yang dipakai ulang.
 * @param {object} deps opsi timeout
 * @returns {object} klien MsEdgeTTS
 */
function getClient(deps) {
  if (deps.client) return deps.client;
  if (!sharedClient) {
    sharedClient = new MsEdgeTTS({
      connectionTimeoutMs: deps.connectionTimeoutMs ?? 10000,
      synthesisTimeoutMs: deps.timeoutMs ?? VOICE_TTS_TIMEOUT_MS,
    });
  }
  return sharedClient;
}

/**
 * Synthesize suara Chize lewat Edge TTS.
 * @param {string} text kalimat yang dibacakan
 * @param {object} [deps] dependency yang bisa diganti saat test
 * @returns {Promise<{stream: object, inputType: string}>} stream MP3
 */
async function synthesizeEdgeStream(text, deps = {}) {
  const voice = deps.voice ?? process.env.VOICE_TTS_VOICE ?? VOICE_TTS_VOICE;
  const rate = Number(deps.rate ?? process.env.VOICE_TTS_RATE ?? VOICE_TTS_RATE);
  const pitch = deps.pitch ?? process.env.VOICE_TTS_PITCH ?? VOICE_TTS_PITCH;
  const volume = deps.volume ?? process.env.VOICE_TTS_VOLUME ?? VOICE_TTS_VOLUME;
  const client = getClient(deps);
  try {
    await client.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
    const { audioStream } = await client.toStream(escapeSsml(text), { rate, pitch, volume });
    if (!audioStream) throw new Error('Edge TTS tidak mengembalikan audio');
    return { stream: audioStream, inputType: 'arbitrary' };
  } catch (error) {
    if (!deps.client) sharedClient = null;
    throw error;
  }
}

module.exports = { escapeSsml, synthesizeEdgeStream };
