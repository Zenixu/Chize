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
 * Ubah PCM 16 kHz ke teks memakai whisper.cpp lokal.
 * @param {Buffer} pcm PCM mono 16 kHz
 * @param {object} [deps] dependency yang bisa diganti saat test
 * @returns {Promise<string>} transkrip bahasa Indonesia
 */
async function transcribePcm(pcm, deps = {}) {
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

module.exports = { cleanTranscript, transcribePcm };
