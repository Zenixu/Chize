const { createVoiceSession } = require('./session');
const { createVoiceController, sendText } = require('./controller');
const { transcribePcm, cleanTranscript } = require('./stt');
const { synthesizePcm, synthesizeAudio, splitSentences } = require('./tts');
const { escapeSsml, synthesizeEdgeStream } = require('./tts-edge');
const { pcmToWav, parseWavPcm, resamplePcm, pcmDurationMs, createPcmCollector, pcmRms, trimSilence } = require('./audio');

module.exports = {
  createVoiceSession,
  createVoiceController,
  sendText,
  transcribePcm,
  cleanTranscript,
  synthesizePcm,
  synthesizeAudio,
  splitSentences,
  escapeSsml,
  synthesizeEdgeStream,
  pcmToWav,
  parseWavPcm,
  resamplePcm,
  pcmDurationMs,
  createPcmCollector,
  pcmRms,
  trimSilence,
};
