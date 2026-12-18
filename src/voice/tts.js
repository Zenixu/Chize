const { spawn } = require('node:child_process');
const { Readable } = require('node:stream');
const {
  VOICE_DISCORD_RATE,
  VOICE_TTS_TIMEOUT_MS,
  VOICE_TTS_PROVIDER,
} = require('../config');
const { parseWavPcm, resamplePcm } = require('./audio');
const { synthesizeEdgeStream } = require('./tts-edge');
const { elevenLabsConfig, synthesizeElevenLabsStream } = require('./tts-elevenlabs');
const { chatterboxConfig, synthesizeChatterboxStream } = require('./tts-chatterbox');

/**
 * Jalankan proses Piper dengan teks di stdin dan WAV di stdout.
 * @param {string} bin path binary Piper
 * @param {Array<string>} args argumen Piper
 * @param {string} text teks yang dibacakan
 * @param {number} timeoutMs batas waktu proses
 * @returns {Promise<Buffer>} data WAV
 */
function spawnPiper(bin, args, text, timeoutMs) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args);
    const chunks = [];
    let errorText = '';
    let settled = false;
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('TTS timeout'));
      settled = true;
    }, timeoutMs);

    child.stdout.on('data', (chunk) => chunks.push(chunk));
    child.stderr.on('data', (chunk) => { errorText += chunk.toString(); });
    child.on('error', (error) => {
      clearTimeout(timer);
      if (!settled) reject(error);
      settled = true;
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (settled) return;
      if (code !== 0) reject(new Error(`TTS gagal (${code}): ${errorText.slice(0, 200)}`));
      else resolve(Buffer.concat(chunks));
    });
    child.stdin.on('error', () => null);
    child.stdin.end(String(text ?? ''));
  });
}

/**
 * Pecah jawaban menjadi kalimat untuk playback bertahap.
 * @param {string} text jawaban LLM
 * @returns {Array<string>} daftar kalimat
 */
function splitSentences(text) {
  return String(text ?? '')
    .split(/(?<=[.!?…])\s+/)
    .map((part) => part.trim())
    .filter(Boolean);
}

/**
 * Ubah teks menjadi PCM 48 kHz stereo untuk Discord.
 * @param {string} text teks yang dibacakan
 * @param {object} [deps] dependency yang bisa diganti saat test
 * @returns {Promise<Buffer>} PCM s16le 48 kHz stereo
 */
async function synthesizePcm(text, deps = {}) {
  const bin = deps.bin ?? process.env.VOICE_PIPER_BIN ?? '';
  const model = deps.model ?? process.env.VOICE_PIPER_MODEL ?? '';
  if (!bin || !model) throw new Error('TTS tidak tersedia: VOICE_PIPER_BIN / VOICE_PIPER_MODEL kosong');
  const run = deps.run ?? spawnPiper;
  const wav = await run(bin, ['--model', model, '--output_file', '-'], text, deps.timeoutMs ?? VOICE_TTS_TIMEOUT_MS);
  const parsed = parseWavPcm(wav);
  return resamplePcm(parsed.pcm, parsed.sampleRate, parsed.channels, VOICE_DISCORD_RATE, 2);
}

/**
 * Pilih provider TTS dan kembalikan stream siap diputar Discord.
 * @param {string} text teks yang dibacakan
 * @param {object} [deps] dependency yang bisa diganti saat test
 * @returns {Promise<{stream: object, inputType: string}>} stream audio
 */
async function synthesizeAudio(text, deps = {}) {
  const provider = deps.provider || process.env.VOICE_TTS_PROVIDER || VOICE_TTS_PROVIDER;
  if (provider === 'piper') {
    const pcm = await synthesizePcm(text, deps.piperDeps ?? {});
    return { stream: Readable.from([pcm]), inputType: 'raw' };
  }
  if (provider !== 'edge' && provider !== 'elevenlabs' && provider !== 'chatterbox') {
    throw new Error(`Provider TTS tidak dikenal: ${provider}`);
  }
  // Urutan: TTS buatan sendiri (Chatterbox Colab) dulu bila terkonfigurasi,
  // lalu ElevenLabs opsional, Edge, dan Piper bila terpasang. Colab mati,
  // lambat, atau kuota habis tidak menggagalkan voice.
  const log = deps.log ?? console;
  if (chatterboxConfig(deps.chatterboxDeps ?? {})) {
    try {
      return await synthesizeChatterboxStream(text, deps.chatterboxDeps ?? {});
    } catch (error) {
      log.warn?.(`[voice] TTS Chize (Colab) gagal, fallback provider berikutnya: ${error.message}`);
    }
  } else if (provider === 'chatterbox') {
    log.warn?.('[voice] TTS Chize (Colab) belum terkonfigurasi, fallback provider berikutnya');
  }
  if (elevenLabsConfig(deps.elevenLabsDeps ?? {})) {
    try {
      return await synthesizeElevenLabsStream(text, deps.elevenLabsDeps ?? {});
    } catch (error) {
      log.warn?.(`[voice] ElevenLabs gagal, fallback Edge: ${error.message}`);
    }
  } else if (provider === 'elevenlabs') {
    log.warn?.('[voice] ElevenLabs belum terkonfigurasi, fallback Edge');
  }
  try {
    return await synthesizeEdgeStream(text, deps.edgeDeps ?? {});
  } catch (edgeError) {
    const piperDeps = deps.piperDeps ?? {};
    if (!(piperDeps.bin ?? process.env.VOICE_PIPER_BIN) || !(piperDeps.model ?? process.env.VOICE_PIPER_MODEL)) {
      throw edgeError;
    }
    log.warn?.(`[voice] Edge gagal, fallback Piper: ${edgeError.message}`);
    const pcm = await synthesizePcm(text, piperDeps);
    return { stream: Readable.from([pcm]), inputType: 'raw' };
  }
}

module.exports = { spawnPiper, splitSentences, synthesizePcm, synthesizeAudio };
