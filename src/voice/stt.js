const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { VOICE_INPUT_RATE, VOICE_STT_TIMEOUT_MS } = require('../config');
const { pcmToWav } = require('./audio');

const runExecFile = promisify(execFile);

/**
 * Bersihkan transkrip sebelum dipakai sebagai teks LLM.
 * @param {string} text transkrip mentah
 * @returns {string} transkrip bersih atau string kosong
 */
function cleanTranscript(text) {
  return String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300);
}

/**
 * Validasi URL whisper-server.
 * @param {object} deps dependency
 * @returns {string} URL tanpa trailing slash
 */
function getSttUrl(deps) {
  const raw = deps.url ?? process.env.VOICE_STT_URL ?? '';
  if (!raw) throw new Error('STT server tidak dikonfigurasi: VOICE_STT_URL kosong');
  const url = new URL(raw);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('URL STT server harus HTTP/S tanpa kredensial');
  }
  return url.href.replace(/\/$/, '');
}

/**
 * Kirim PCM ke whisper-server persisten.
 * @param {Buffer} pcm PCM mono 16 kHz
 * @param {object} deps dependency fetch dan prompt
 * @returns {Promise<string>} transkrip
 */
async function transcribeServer(pcm, deps = {}) {
  const base = getSttUrl(deps);
  const endpoint = deps.path ?? process.env.VOICE_STT_PATH ?? '/inference';
  const url = `${base}${endpoint.startsWith('/') ? endpoint : `/${endpoint}`}`;
  const fetchFn = deps.fetch ?? fetch;
  const form = new FormData();
  form.append('file', new Blob([pcmToWav(pcm, VOICE_INPUT_RATE, 1)], { type: 'audio/wav' }), 'utterance.wav');
  form.append('temperature', '0.0');
  form.append('temperature_inc', '0.0');
  form.append('prompt', deps.prompt ?? process.env.VOICE_STT_PROMPT ?? 'Obrolan santai bahasa Indonesia dengan Chize. Jawab singkat.');
  form.append('carry_initial_prompt', 'false');
  form.append('response_format', 'json');
  form.append('language', deps.language ?? 'id');
  // Encoder whisper memproses konteks penuh 30 detik secara default; untuk
  // ucapan pendek itu buang waktu. audio_ctx diskalakan ke durasi audio
  // (~50 token/detik + margin), terbukti memangkas STT dari ~2,2s ke ~1s
  // di box tanpa mengubah transkrip pada tes 31 Des 2026.
  const seconds = pcm.length / 2 / VOICE_INPUT_RATE;
  const audioCtx = deps.audioCtx ?? Math.min(1500, Math.max(256, Math.ceil(seconds * 50) + 128));
  form.append('audio_ctx', String(audioCtx));

  const response = await fetchFn(url, {
    method: 'POST',
    body: form,
    signal: AbortSignal.timeout(deps.timeoutMs ?? VOICE_STT_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`STT server HTTP ${response.status}`);
  const data = await response.json();
  return cleanTranscript(data?.text ?? data?.transcription ?? data?.output?.text ?? '');
}

/**
 * Ubah PCM 16 kHz ke teks memakai whisper.cpp lokal.
 * @param {Buffer} pcm PCM mono 16 kHz
 * @param {object} [deps] dependency yang bisa diganti saat test
 * @returns {Promise<string>} transkrip bahasa Indonesia
 */
async function transcribePcm(pcm, deps = {}) {
  const provider = deps.provider || process.env.VOICE_STT_PROVIDER
    || (process.env.VOICE_STT_URL ? 'server' : 'cli');
  if (provider === 'server') return transcribeServer(pcm, deps);
  if (provider !== 'cli') throw new Error(`Provider STT tidak dikenal: ${provider}`);

  const bin = deps.bin ?? process.env.VOICE_WHISPER_BIN ?? '';
  const model = deps.model ?? process.env.VOICE_WHISPER_MODEL ?? '';
  if (!bin || !model) throw new Error('STT tidak tersedia: VOICE_WHISPER_BIN / VOICE_WHISPER_MODEL kosong');

  const dir = deps.tmpDir ?? path.join(__dirname, '..', '..', 'tmp', 'voice');
  const id = deps.id ?? randomUUID();
  const wavPath = path.join(dir, `${id}.wav`);
  const outPrefix = path.join(dir, id);
  const mkdir = deps.mkdir ?? fs.mkdir;
  const writeFile = deps.writeFile ?? fs.writeFile;
  const readFile = deps.readFile ?? fs.readFile;
  const unlink = deps.unlink ?? fs.unlink;
  const run = deps.run ?? runExecFile;

  await mkdir(dir, { recursive: true });
  await writeFile(wavPath, pcmToWav(pcm, VOICE_INPUT_RATE, 1));
  try {
    const args = [
      '-m', model,
      '-f', wavPath,
      '-l', deps.language ?? 'id',
      '-tp', '0',
      '-tpi', '0',
      '-nf',
      '-nth', String(deps.noSpeechThreshold ?? 0.6),
      '-lpt', String(deps.logprobThreshold ?? -0.8),
      '-et', String(deps.entropyThreshold ?? 2.4),
      '-sns',
      '-np',
      '-nt',
      '--prompt', deps.prompt ?? process.env.VOICE_STT_PROMPT ?? 'Obrolan santai bahasa Indonesia dengan Chize. Jawab singkat.',
      '-otxt',
      '-of', outPrefix,
    ];
    const result = await run(bin, args, {
      timeout: deps.timeoutMs ?? VOICE_STT_TIMEOUT_MS,
      maxBuffer: 1024 * 1024,
    });
    let transcript = cleanTranscript(result?.stdout);
    if (!transcript) {
      try {
        transcript = cleanTranscript(await readFile(`${outPrefix}.txt`, 'utf8'));
      } catch (error) {
        if (error?.code !== 'ENOENT') throw error;
      }
    }
    if (!transcript) throw new Error('Transkrip kosong');
    return transcript;
  } finally {
    await Promise.allSettled([unlink(wavPath), unlink(`${outPrefix}.txt`)]);
  }
}

module.exports = { cleanTranscript, transcribePcm, transcribeServer };
