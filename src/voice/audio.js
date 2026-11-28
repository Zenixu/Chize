const VOICE_INPUT_RATE = 16000;

/**
 * Bungkus PCM s16le menjadi WAV 16-bit.
 * @param {Buffer} pcm data PCM s16le
 * @param {number} sampleRate sample rate sumber
 * @param {number} channels jumlah kanal
 * @returns {Buffer} file WAV lengkap
 */
function pcmToWav(pcm, sampleRate, channels = 1) {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * channels * 2, 28);
  header.writeUInt16LE(channels * 2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

/**
 * Ambil data PCM dari WAV 16-bit.
 * @param {Buffer} wav data WAV
 * @returns {{pcm: Buffer, sampleRate: number, channels: number}} PCM dan metadata
 */
function parseWavPcm(wav) {
  let offset = 12;
  let sampleRate = 0;
  let channels = 0;
  let bitsPerSample = 0;
  let pcm = null;
  while (offset + 8 <= wav.length) {
    const id = wav.toString('ascii', offset, offset + 4);
    const size = wav.readUInt32LE(offset + 4);
    const start = offset + 8;
    if (id === 'fmt ' && start + 16 <= wav.length) {
      channels = wav.readUInt16LE(start + 2);
      sampleRate = wav.readUInt32LE(start + 4);
      bitsPerSample = wav.readUInt16LE(start + 14);
    }
    if (id === 'data' && start + size <= wav.length) {
      pcm = wav.subarray(start, start + size);
      break;
    }
    offset = start + size + (size % 2);
  }
  if (!pcm || !sampleRate || !channels || bitsPerSample !== 16) {
    throw new Error('WAV tidak didukung: harus PCM 16-bit');
  }
  return { pcm, sampleRate, channels };
}

/**
 * Resample PCM s16le dan ubah jumlah kanal.
 * @param {Buffer} pcm data s16le
 * @param {number} fromRate sample rate sumber
 * @param {number} fromChannels kanal sumber
 * @param {number} toRate sample rate tujuan
 * @param {number} toChannels kanal tujuan
 * @returns {Buffer} PCM hasil resample
 */
function resamplePcm(pcm, fromRate, fromChannels, toRate, toChannels) {
  const fromFrames = Math.floor(pcm.length / (fromChannels * 2));
  if (!fromFrames) return Buffer.alloc(0);
  const toFrames = Math.max(1, Math.floor((fromFrames * toRate) / fromRate));
  const result = Buffer.allocUnsafe(toFrames * toChannels * 2);

  const sampleAt = (frame, channel) => {
    const safeFrame = Math.min(fromFrames - 1, Math.max(0, frame));
    return pcm.readInt16LE((safeFrame * fromChannels + Math.min(channel, fromChannels - 1)) * 2);
  };

  for (let frame = 0; frame < toFrames; frame += 1) {
    const sourceFrame = (frame * fromRate) / toRate;
    const leftFrame = Math.floor(sourceFrame);
    const rightFrame = Math.min(fromFrames - 1, leftFrame + 1);
    const ratio = sourceFrame - leftFrame;
    let mono = 0;
    for (let channel = 0; channel < fromChannels; channel += 1) {
      const left = sampleAt(leftFrame, channel);
      const right = sampleAt(rightFrame, channel);
      mono += left + (right - left) * ratio;
    }
    mono /= fromChannels;
    const value = Math.max(-32768, Math.min(32767, Math.round(mono)));
    for (let channel = 0; channel < toChannels; channel += 1) {
      result.writeInt16LE(value, (frame * toChannels + channel) * 2);
    }
  }
  return result;
}

/**
 * Hitung durasi PCM dalam milidetik.
 * @param {Buffer} pcm data s16le
 * @param {number} sampleRate sample rate
 * @param {number} channels jumlah kanal
 * @returns {number} durasi milidetik
 */
function pcmDurationMs(pcm, sampleRate, channels = 1) {
  return Math.round((pcm.length / (sampleRate * channels * 2)) * 1000);
}

/**
 * Hitung RMS PCM s16le, dipakai sebagai gate energi suara.
 * @param {Buffer} pcm data s16le
 * @returns {number} RMS 0–1
 */
function pcmRms(pcm) {
  if (!pcm?.length) return 0;
  let sum = 0;
  let count = 0;
  for (let offset = 0; offset + 1 < pcm.length; offset += 2) {
    const value = pcm.readInt16LE(offset) / 32768;
    sum += value * value;
    count += 1;
  }
  return count ? Math.sqrt(sum / count) : 0;
}

/**
 * Buang hening di awal dan akhir PCM.
 * @param {Buffer} pcm data s16le mono
 * @param {number} threshold ambang RMS per frame
 * @param {number} sampleRate sample rate
 * @returns {Buffer} PCM sudah dipangkas
 */
function trimSilence(pcm, threshold = 0.01, sampleRate = VOICE_INPUT_RATE) {
  const frameSize = Math.max(1, Math.floor(sampleRate / 50)) * 2;
  const frames = [];
  for (let offset = 0; offset + frameSize <= pcm.length; offset += frameSize) {
    frames.push(pcm.subarray(offset, offset + frameSize));
  }
  if (!frames.length) return pcm;
  let first = 0;
  let last = frames.length - 1;
  while (first <= last && pcmRms(frames[first]) < threshold) first += 1;
  while (last >= first && pcmRms(frames[last]) < threshold) last -= 1;
  if (first > last) return Buffer.alloc(0);
  return Buffer.concat(frames.slice(first, last + 1));
}

/**
 * Kumpulkan PCM 48 kHz stereo dari Discord lalu jadi mono 16 kHz untuk STT.
 * @returns {{push: Function, take: Function, reset: Function, durationMs: Function}} collector
 */
function createPcmCollector(deps = {}) {
  const fromRate = deps.fromRate ?? 48000;
  const fromChannels = deps.fromChannels ?? 2;
  let chunks = [];
  let bytes = 0;

  return {
    push(chunk) {
      if (!Buffer.isBuffer(chunk) || !chunk.length) return;
      chunks.push(chunk);
      bytes += chunk.length;
    },
    take() {
      if (!bytes) return Buffer.alloc(0);
      const joined = Buffer.concat(chunks, bytes);
      chunks = [];
      bytes = 0;
      return resamplePcm(joined, fromRate, fromChannels, VOICE_INPUT_RATE, 1);
    },
    reset() {
      chunks = [];
      bytes = 0;
    },
    durationMs() {
      return Math.round((bytes / (fromRate * fromChannels * 2)) * 1000);
    },
  };
}

module.exports = {
  pcmToWav,
  parseWavPcm,
  resamplePcm,
  pcmDurationMs,
  pcmRms,
  trimSilence,
  createPcmCollector,
};
