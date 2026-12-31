const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PassThrough, Readable } = require('node:stream');
const { createLlmGate } = require('../src/ai/gate');
const { createVoiceSession } = require('../src/voice/session');
const { pcmToWav, parseWavPcm, resamplePcm, createPcmCollector } = require('../src/voice/audio');
const { cleanTranscript, transcribePcm } = require('../src/voice/stt');
const { splitSentences, synthesizePcm } = require('../src/voice/tts');
const { escapeSsml, synthesizeEdgeStream } = require('../src/voice/tts-edge');
const { createVoiceController } = require('../src/voice/controller');
const { VOICE_DEFAULT_SYSTEM_PROMPT } = require('../src/config');

/**
 * Buat player voice palsu yang langsung idle setelah play.
 * @returns {object} player dan catatan playback
 */
function makePlayer() {
  const emitter = new EventEmitter();
  const played = [];
  const player = {
    played,
    stopped: 0,
    state: { status: 'idle' },
    play(resource) {
      played.push(resource);
      this.state.status = 'playing';
      process.nextTick(() => {
        this.state.status = 'idle';
        emitter.emit('stateChange', { status: 'playing' }, { status: 'idle' });
      });
    },
    stop() {
      this.stopped += 1;
      this.state.status = 'idle';
    },
    on: emitter.on.bind(emitter),
    off: emitter.off.bind(emitter),
  };
  return player;
}

/** @returns {object} voice library palsu */
function makeVoice(connectionOverrides = {}) {
  const player = makePlayer();
  const connection = {
    subscribe: () => null,
    receiver: { subscribe: () => new PassThrough(), speaking: new EventEmitter() },
    destroy: () => null,
    ...connectionOverrides,
  };
  return {
    player,
    connection,
    joinVoiceChannel: () => connection,
    createAudioPlayer: () => player,
    createAudioResource: (stream, options) => ({ stream, options }),
    StreamType: { Raw: 'raw' },
    AudioPlayerStatus: { Idle: 'idle' },
    EndBehaviorType: { AfterSilence: 1 },
  };
}

/**
 * Buat PCM non-sunyi untuk test gate.
 * @param {number} ms durasi
 * @returns {Buffer} PCM mono 16 kHz
 */
function makeSpeechPcm(ms = 800) {
  const frames = Math.floor((16000 * ms) / 1000);
  const pcm = Buffer.alloc(frames * 2);
  for (let frame = 0; frame < frames; frame += 1) {
    pcm.writeInt16LE(frame % 2 ? -12000 : 12000, frame * 2);
  }
  return pcm;
}

/** @returns {object} pesan Discord palsu untuk voice command */
function makeMessage(content = 'c!join') {
  const sends = [];
  const members = new Map([['bot', { user: { bot: true } }], ['u1', { user: { bot: false } }]]);
  return {
    sends,
    content,
    guild: { id: 'g1' },
    author: { id: 'u1' },
    member: { voice: { channel: { id: 'v1', guild: { voiceAdapterCreator: () => () => null }, members } } },
    channel: {
      id: 'c1',
      send: async (payload) => { sends.push(payload); return payload; },
    },
  };
}

test('persona voice menyatakan Chize bisa mendengar dan bukan mesin', () => {
  assert.match(VOICE_DEFAULT_SYSTEM_PROMPT, /sedang mendengar/);
  assert.match(VOICE_DEFAULT_SYSTEM_PROMPT, /cuma bisa baca/);
  assert.match(VOICE_DEFAULT_SYSTEM_PROMPT, /umur 17 tahun/);
  assert.match(VOICE_DEFAULT_SYSTEM_PROMPT, /bukan asisten formal/);
  assert.doesNotMatch(VOICE_DEFAULT_SYSTEM_PROMPT, /Jangan mengaku manusia/);
});

test('persona voice tidak memaksa kata jir dan mengizinkan lecuran kasar ringan', () => {
  assert.match(VOICE_DEFAULT_SYSTEM_PROMPT, /Jangan pakai perumpamaan/);
  assert.match(VOICE_DEFAULT_SYSTEM_PROMPT, /Sarkas itu gaya defaultmu/);
  assert.match(VOICE_DEFAULT_SYSTEM_PROMPT, /Dilarang kata soal tubuh/);
  assert.doesNotMatch(VOICE_DEFAULT_SYSTEM_PROMPT, /Pakai bahasa gaul Discord yang santai: "jir"/);
});

test('gate LLM membatasi request aktif', () => {
  const gate = createLlmGate(1);
  assert.equal(gate.tryAcquire(), true);
  assert.equal(gate.tryAcquire(), false);
  gate.release();
  assert.equal(gate.tryAcquire(), true);
});

test('WAV dan resample PCM berputar dengan benar', () => {
  const pcm = Buffer.alloc(16000 * 2);
  const wav = pcmToWav(pcm, 16000, 1);
  const parsed = parseWavPcm(wav);
  assert.equal(parsed.sampleRate, 16000);
  assert.equal(parsed.channels, 1);
  assert.equal(parsed.pcm.length, pcm.length);
  const stereo = resamplePcm(pcm, 16000, 1, 48000, 2);
  assert.equal(stereo.length, 48000 * 2 * 2);
});

test('collector mengubah 48 kHz stereo jadi mono 16 kHz', () => {
  const collector = createPcmCollector();
  collector.push(Buffer.alloc(48000 * 2 * 2));
  assert.equal(collector.durationMs(), 1000);
  const pcm = collector.take();
  assert.ok(pcm.length > 31000 && pcm.length < 33000);
  assert.equal(collector.durationMs(), 0);
});

test('transcribePcm memanggil whisper dan membersihkan file sementara', async () => {
  const removed = [];
  const transcript = await transcribePcm(Buffer.alloc(3200), {
    bin: '/bin/whisper',
    model: '/model/ggml.bin',
    id: 'test-id',
    tmpDir: '/tmp/voice-test',
    run: async (bin, args) => {
      assert.equal(bin, '/bin/whisper');
      assert.ok(args.includes('/model/ggml.bin'));
      return { stdout: '  halo   dunia  ' };
    },
    writeFile: async () => null,
    readFile: async () => { throw new Error('tidak dipakai'); },
    unlink: async (file) => { removed.push(file); },
  });
  assert.equal(transcript, 'halo dunia');
  assert.deepEqual(removed.sort(), ['/tmp/voice-test/test-id.txt', '/tmp/voice-test/test-id.wav']);
});

test('transcribePcm menolak konfigurasi kosong', async () => {
  await assert.rejects(() => transcribePcm(Buffer.alloc(10), { bin: '', model: '' }), /STT tidak tersedia/);
  assert.equal(cleanTranscript('  a  b  '), 'a b');
});

test('synthesizePcm mengubah WAV Piper jadi PCM Discord', async () => {
  const wav = pcmToWav(Buffer.alloc(22050 * 2), 22050, 1);
  const pcm = await synthesizePcm('halo', {
    bin: '/bin/piper',
    model: '/model/voice.onnx',
    run: async (bin, args, text) => {
      assert.equal(bin, '/bin/piper');
      assert.equal(text, 'halo');
      return wav;
    },
  });
  assert.equal(pcm.length, 48000 * 2 * 2);
  assert.deepEqual(splitSentences('Halo. Apa kabar? Baik.'), ['Halo.', 'Apa kabar?', 'Baik.']);
});

test('escapeSsml mengamankan teks sebelum masuk SSML', () => {
  assert.equal(escapeSsml('Halo & <duniaku> "Chize"'), 'Halo &amp; &lt;duniaku&gt; &quot;Chize&quot;');
});

test('synthesizeEdgeStream memakai GadisNeural dengan rate dan pitch', async () => {
  const calls = [];
  const client = {
    setMetadata: async (voice, format) => { calls.push({ voice, format }); },
    toStream: async (text, options) => {
      calls.push({ text, options });
      return { audioStream: new PassThrough() };
    },
  };
  const result = await synthesizeEdgeStream('Halo, aku Chize.', {
    client,
    voice: 'id-ID-GadisNeural',
    rate: 1.03,
    pitch: '+12Hz',
    volume: '+0%',
  });
  assert.equal(result.inputType, 'arbitrary');
  assert.equal(calls[0].voice, 'id-ID-GadisNeural');
  assert.deepEqual(calls[1].options, { rate: 1.03, pitch: '+12Hz', volume: '+0%' });
});

test('sesi voice membatasi konteks RAM dan dibersihkan saat close', () => {
  const session = createVoiceSession({
    guildId: 'g1',
    channelId: 'v1',
    textChannelId: 'c1',
    speakerId: 'u1',
    contextTurns: 2,
  });
  for (let index = 0; index < 5; index += 1) session.appendTurn(`tanya ${index}`, `jawab ${index}`);
  assert.equal(session.context.length, 4);
  assert.equal(session.contextLines().length, 4);
  assert.equal(session.context.at(-1).text, 'jawab 4');
  session.close();
  assert.equal(session.context.length, 0);
  assert.equal(session.closed, true);
});

test('handleCommand join dan leave mengelola sesi', async () => {
  const voice = makeVoice();
  const controller = createVoiceController({ voice, synthesize: async () => ({ stream: Readable.from([Buffer.alloc(16)]), inputType: 'raw' }) });
  const joinMessage = makeMessage('c!join');
  assert.equal(await controller.handleCommand(joinMessage), true);
  assert.equal(controller.sessions.has('g1'), true);
  assert.match(joinMessage.sends[0].content, /Chize masuk/);

  const leaveMessage = makeMessage('c!leave');
  assert.equal(await controller.handleCommand(leaveMessage), true);
  assert.equal(controller.sessions.has('g1'), false);
  assert.match(leaveMessage.sends[0].content, /Chize keluar/);
});

test('join ditolak bila penulis tidak di voice', async () => {
  const controller = createVoiceController({ voice: makeVoice() });
  const message = makeMessage('c!join');
  message.member.voice.channel = null;
  await controller.handleCommand(message);
  assert.match(message.sends[0].content, /masuk voice dulu/);
  assert.equal(controller.sessions.size, 0);
});

test('join mode hibernasi memberi info tanpa masuk voice', async () => {
  const controller = createVoiceController({ voice: makeVoice(), hibernating: true });
  const message = makeMessage('c!join');
  assert.equal(await controller.handleCommand(message), true);
  assert.match(message.sends[0].content, /c!join sedang mati dulu ya/);
  assert.equal(controller.sessions.size, 0);
});

test('proses ucapan provider brain langsung ke otak HF tanpa resolver', async () => {
  const voice = makeVoice();
  const urls = [];
  process.env.BRAIN_SECRET = 'test-secret';
  try {
    const controller = createVoiceController({
      voice,
      provider: 'brain',
      resolver: async () => { throw new Error('resolver tidak boleh dipanggil'); },
      transcribe: async () => 'halo chize',
      synthesize: async () => ({ stream: Readable.from([Buffer.alloc(32)]), inputType: 'raw' }),
      contextBuilder: async () => ({ lines: [] }),
      fetch: async (url, init) => {
        urls.push(url);
        const body = JSON.parse(init.body);
        assert.equal(body.message, 'halo chize');
        return { ok: true, json: async () => ({ reply: 'Halo juga, santai aja.' }) };
      },
    });
    const session = createVoiceSession({
      guildId: 'g1', channelId: 'v1', textChannelId: 'c1', speakerId: 'u1',
      textChannel: makeMessage().channel, player: voice.player,
    });
    await controller.processUtterance(session, makeSpeechPcm());
    assert.equal(urls.length, 1);
    assert.match(urls[0], /\/chat$/);
    assert.ok(voice.player.played.length >= 1);
  } finally {
    delete process.env.BRAIN_SECRET;
  }
});

test('proses ucapan memakai postChat dengan batas token voice', async () => {
  const voice = makeVoice();
  const calls = [];
  const controller = createVoiceController({
    voice,
    resolver: async () => 'https://llm.example',
    transcribe: async () => 'aku lagi sedih',
    synthesize: async () => ({ stream: Readable.from([Buffer.alloc(32)]), inputType: 'raw' }),
    contextBuilder: async () => ({ lines: ['Waktu sekarang (WIB): hari ini.'] }),
    fetch: async (_url, init) => {
      calls.push(JSON.parse(init.body));
      return { ok: true, json: async () => ({ message: { content: 'Aku denger, cerita dong.' } }) };
    },
  });
  const session = createVoiceSession({
    guildId: 'g1',
    channelId: 'v1',
    textChannelId: 'c1',
    speakerId: 'u1',
    textChannel: makeMessage().channel,
    player: voice.player,
  });
  await controller.processUtterance(session, makeSpeechPcm());
  assert.equal(calls.length, 1);
  assert.equal(calls[0].options.num_predict, 64);
  assert.match(calls[0].messages[0].content, /Waktu sekarang/);
  assert.match(calls[0].messages[1].content, /aku lagi sedih/);
  assert.doesNotMatch(calls[0].messages[1].content, /^1\. u1:/);
  assert.equal(session.context.length, 2);
  assert.equal(voice.player.played.length, 1);
});

test('gate penuh memicu fallback suara tanpa memanggil LLM', async () => {
  const voice = makeVoice();
  const gate = createLlmGate(1);
  gate.tryAcquire();
  let fetchCalls = 0;
  const spoken = [];
  const controller = createVoiceController({
    voice,
    gate,
    wait: async () => null,
    transcribe: async () => 'halo',
    synthesize: async (text) => {
      spoken.push(text);
      return { stream: Readable.from([Buffer.alloc(32)]), inputType: 'raw' };
    },
    fetch: async () => { fetchCalls += 1; throw new Error('tidak boleh dipanggil'); },
  });
  const session = createVoiceSession({
    guildId: 'g1', channelId: 'v1', textChannelId: 'c1', speakerId: 'u1',
    textChannel: makeMessage().channel, player: voice.player,
  });
  await controller.processUtterance(session, makeSpeechPcm());
  assert.equal(fetchCalls, 0);
  assert.match(spoken.join(' '), /lagi nggak nyambung/);
});

test('audio sunyi dan transkrip satu kata tidak dikirim ke LLM', async () => {
  const voice = makeVoice();
  let fetchCalls = 0;
  const spoken = [];
  const controller = createVoiceController({
    voice,
    metrics: () => null,
    resolver: async () => 'https://llm.example',
    transcribe: async () => 'BAS!',
    synthesize: async (text) => {
      spoken.push(text);
      return { stream: Readable.from([Buffer.alloc(16)]), inputType: 'raw' };
    },
    fetch: async () => { fetchCalls += 1; throw new Error('tidak boleh dipanggil'); },
  });
  const session = createVoiceSession({
    guildId: 'g1', channelId: 'v1', textChannelId: 'c1', speakerId: 'u1',
    player: voice.player,
  });
  await controller.processUtterance(session, Buffer.alloc(16000));
  assert.equal(fetchCalls, 0);
  assert.match(spoken.join(' '), /kurang nangkep/);
});

test('jawaban yang sama dengan giliran sebelumnya diganti', async () => {
  const voice = makeVoice();
  const spoken = [];
  const controller = createVoiceController({
    voice,
    metrics: () => null,
    resolver: async () => 'https://llm.example',
    transcribe: async () => 'halo Chize apa kabar',
    synthesize: async (text) => {
      spoken.push(text);
      return { stream: Readable.from([Buffer.alloc(16)]), inputType: 'raw' };
    },
    fetch: async () => ({ ok: true, json: async () => ({ message: { content: 'Aku baik.' } }) }),
  });
  const session = createVoiceSession({
    guildId: 'g1', channelId: 'v1', textChannelId: 'c1', speakerId: 'u1',
    player: voice.player,
  });
  session.appendTurn('halo', 'Aku baik.');
  await controller.processUtterance(session, makeSpeechPcm());
  assert.match(spoken.join(' '), /ngulang ya/);
  assert.notEqual(session.context.at(-1).text, 'Aku baik.');
});

test('metrik voice tercatat tanpa transkrip', async () => {
  const voice = makeVoice();
  const records = [];
  const controller = createVoiceController({
    voice,
    metrics: (entry) => records.push(entry),
    resolver: async () => 'https://llm.example',
    transcribe: async () => 'halo Chize kamu dengar aku',
    synthesize: async () => ({ stream: Readable.from([Buffer.alloc(16)]), inputType: 'raw' }),
    contextBuilder: async () => ({ lines: [] }),
    fetch: async () => ({ ok: true, json: async () => ({ message: { content: 'Iya, aku dengar.' } }) }),
  });
  const session = createVoiceSession({
    guildId: 'g1', channelId: 'v1', textChannelId: 'c1', speakerId: 'u1',
    player: voice.player,
  });
  await controller.processUtterance(session, makeSpeechPcm());
  const turn = records.find((entry) => entry.stage === 'turn');
  assert.ok(turn);
  assert.match(JSON.stringify(turn), /pcmMs/);
  assert.ok(Number.isFinite(turn.playbackStartMs));
  assert.ok(Number.isFinite(turn.ttsSynthMs));
  assert.ok(Number.isFinite(turn.playbackMs));
  assert.equal(turn.ttsMs, undefined);
  assert.doesNotMatch(JSON.stringify(turn), /halo Chize/i);
});

test('STT server persisten mengirim WAV dan menerima teks', async () => {
  const calls = [];
  const result = await transcribePcm(makeSpeechPcm(400), {
    provider: 'server',
    url: 'http://127.0.0.1:8080',
    fetch: async (url, init) => {
      calls.push({ url, init });
      return { ok: true, json: async () => ({ text: 'halo Chize' }) };
    },
  });
  assert.equal(result, 'halo Chize');
  assert.equal(calls[0].url, 'http://127.0.0.1:8080/inference');
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.body.get('language'), 'id');
  const audioCtx = Number(calls[0].init.body.get('audio_ctx'));
  assert.ok(audioCtx >= 256 && audioCtx < 1500, `audio_ctx ${audioCtx} harus diskalakan ke durasi`);
});

test('barge-in menghentikan playback dan menaikkan token', async () => {
  const voice = makeVoice();
  const controller = createVoiceController({ voice, synthesize: async () => ({ stream: Readable.from([Buffer.alloc(16)]), inputType: 'raw' }) });
  await controller.handleCommand(makeMessage('c!join'));
  const session = controller.sessions.get('g1');
  session.setPlaying(true);
  voice.connection.receiver.speaking.emit('start', 'u1');
  assert.equal(voice.player.stopped, 1);
  assert.equal(session.playbackToken, 1);
  session.close();
});

test('gaya bahasa user dari voice dipakai di prompt dan dibersihkan saat close', async () => {
  const voice = makeVoice();
  const prompts = [];
  const controller = createVoiceController({
    voice,
    metrics: () => null,
    resolver: async () => 'https://llm.example',
    transcribe: async () => 'aku bosen banget ze lau ngomong apa',
    synthesize: async () => ({ stream: Readable.from([Buffer.alloc(16)]), inputType: 'raw' }),
    contextBuilder: async () => ({ lines: [] }),
    fetch: async (_url, init) => {
      prompts.push(JSON.parse(init.body).messages[0].content);
      return { ok: true, json: async () => ({ message: { content: 'Sabar ze, aku juga bingung.' } }) };
    },
  });
  const session = createVoiceSession({
    guildId: 'g1', channelId: 'v1', textChannelId: 'c1', speakerId: 'u1',
    player: voice.player,
  });
  await controller.processUtterance(session, makeSpeechPcm());
  assert.match(prompts[0], /Gaya bicara user/);
  assert.ok(session.style.phrases.some((phrase) => /bosen banget ze/.test(phrase)));
  session.close();
  assert.equal(session.style.language, '');
  assert.equal(session.style.phrases.length, 0);
});

test('ucapan saat inFlight diantre dan diproses setelah giliran pertama', async () => {
  const voice = makeVoice();
  const records = [];
  let transcribeCalls = 0;
  let releaseFirst;
  let signalSecond;
  const secondStarted = new Promise((resolve) => { signalSecond = resolve; });
  const controller = createVoiceController({
    voice,
    metrics: (entry) => records.push(entry),
    resolver: async () => 'https://llm.example',
    transcribe: async () => {
      transcribeCalls += 1;
      if (transcribeCalls === 1) await new Promise((resolve) => { releaseFirst = resolve; });
      else signalSecond();
      return 'halo Chize';
    },
    synthesize: async () => ({ stream: Readable.from([Buffer.alloc(16)]), inputType: 'raw' }),
    contextBuilder: async () => ({ lines: [] }),
    fetch: async () => ({ ok: true, json: async () => ({ message: { content: 'Iya, aku denger.' } }) }),
  });
  const session = createVoiceSession({
    guildId: 'g1', channelId: 'v1', textChannelId: 'c1', speakerId: 'u1',
    player: voice.player,
  });
  const first = controller.processUtterance(session, makeSpeechPcm());
  await new Promise((resolve) => setImmediate(resolve));
  const second = controller.processUtterance(session, makeSpeechPcm());
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(transcribeCalls, 1);
  assert.ok(records.some((entry) => entry.stage === 'queued'));
  releaseFirst();
  await Promise.all([first, second, secondStarted]);
  assert.equal(transcribeCalls, 2);
  session.close();
});

test('metrik memisahkan STT, LLM, dan TTS saat tiap tahap lambat', async () => {
  const voice = makeVoice();
  const records = [];
  let clock = 0;
  const controller = createVoiceController({
    voice,
    now: () => clock,
    metrics: (entry) => records.push(entry),
    resolver: async () => 'https://llm.example',
    transcribe: async () => { clock += 2500; return 'halo Chize'; },
    synthesize: async () => { clock += 1200; return { stream: Readable.from([Buffer.alloc(16)]), inputType: 'raw' }; },
    contextBuilder: async () => ({ lines: [] }),
    fetch: async () => {
      clock += 1800;
      return { ok: true, json: async () => ({ message: { content: 'Halo, aku denger.' } }) };
    },
  });
  const session = createVoiceSession({
    guildId: 'g1', channelId: 'v1', textChannelId: 'c1', speakerId: 'u1',
    player: voice.player,
  });
  await controller.processUtterance(session, makeSpeechPcm());
  const turn = records.find((entry) => entry.stage === 'turn');
  assert.equal(turn.sttMs, 2500);
  assert.equal(turn.llmMs, 1800);
  assert.equal(turn.ttsSynthMs, 1200);
  assert.equal(turn.playbackMs, 0);
  session.close();
});

test('barge-in saat sintesis membatalkan playback', async () => {
  const voice = makeVoice();
  let synthesized = 0;
  const controller = createVoiceController({
    voice,
    metrics: () => null,
    resolver: async () => 'https://llm.example',
    transcribe: async () => 'halo Chize',
    synthesize: async () => {
      synthesized += 1;
      session.playbackToken += 1;
      return { stream: Readable.from([Buffer.alloc(16)]), inputType: 'raw' };
    },
    contextBuilder: async () => ({ lines: [] }),
    fetch: async () => ({ ok: true, json: async () => ({ message: { content: 'Halo.' } }) }),
  });
  const session = createVoiceSession({
    guildId: 'g1', channelId: 'v1', textChannelId: 'c1', speakerId: 'u1',
    player: voice.player,
  });
  await controller.processUtterance(session, makeSpeechPcm());
  assert.equal(synthesized, 1);
  assert.equal(voice.player.played.length, 0);
  session.close();
});

const { elevenLabsConfig, synthesizeElevenLabsStream, _cache } = require('../src/voice/tts-elevenlabs');
const { synthesizeAudio } = require('../src/voice/tts');

test('ElevenLabs nonaktif tanpa API key atau voice ID', () => {
  assert.equal(elevenLabsConfig({ apiKey: '', voiceId: 'voice12345' }), null);
  assert.equal(elevenLabsConfig({ apiKey: 'k', voiceId: '' }), null);
  assert.equal(elevenLabsConfig({ apiKey: 'k', voiceId: '../jahat' }), null);
  assert.ok(elevenLabsConfig({ apiKey: 'k', voiceId: 'voice12345' }));
});

test('ElevenLabs sukses dan cache hit tidak memanggil API lagi', async () => {
  _cache.clear();
  let calls = 0;
  const fetchStub = async (url, options) => {
    calls += 1;
    assert.match(url, /api\.elevenlabs\.io\/v1\/text-to-speech\/voice12345/);
    assert.equal(options.headers['xi-api-key'], 'kunci-rahasia');
    return { ok: true, status: 200, arrayBuffer: async () => Buffer.from('mp3data') };
  };
  const deps = { apiKey: 'kunci-rahasia', voiceId: 'voice12345', fetch: fetchStub };
  const first = await synthesizeElevenLabsStream('halo chize', deps);
  assert.equal(first.inputType, 'arbitrary');
  const second = await synthesizeElevenLabsStream('halo chize', deps);
  assert.equal(second.inputType, 'arbitrary');
  assert.equal(calls, 1);
});

test('ElevenLabs gagal tidak membocorkan API key di error', async () => {
  _cache.clear();
  const deps = {
    apiKey: 'kunci-rahasia', voiceId: 'voice12345',
    fetch: async () => ({ ok: false, status: 401, arrayBuffer: async () => Buffer.alloc(0) }),
  };
  await assert.rejects(() => synthesizeElevenLabsStream('halo', deps), (error) => {
    assert.match(error.message, /HTTP 401/);
    assert.doesNotMatch(error.message, /kunci-rahasia/);
    return true;
  });
});

test('synthesizeAudio fallback ke Edge saat ElevenLabs gagal', async () => {
  _cache.clear();
  const warnings = [];
  const result = await synthesizeAudio('halo', {
    provider: 'edge',
    log: { warn: (msg) => warnings.push(msg) },
    elevenLabsDeps: {
      apiKey: 'kunci-rahasia', voiceId: 'voice12345',
      fetch: async () => ({ ok: false, status: 429, arrayBuffer: async () => Buffer.alloc(0) }),
    },
    edgeDeps: {
      client: {
        setMetadata: async () => {},
        toStream: async () => ({ audioStream: require('node:stream').Readable.from([Buffer.from('edge')]) }),
      },
    },
  });
  assert.equal(result.inputType, 'arbitrary');
  assert.equal(warnings.length, 1);
  assert.doesNotMatch(warnings[0], /kunci-rahasia/);
});

const { chatterboxConfig, synthesizeChatterboxStream, _cache: _chatterboxCache } = require('../src/voice/tts-chatterbox');

test('TTS Chize Colab nonaktif tanpa URL atau token', () => {
  assert.equal(chatterboxConfig({ url: '', token: 't' }), null);
  assert.equal(chatterboxConfig({ url: 'https://x.trycloudflare.com', token: '' }), null);
  assert.equal(chatterboxConfig({ url: 'bukan-url', token: 't' }), null);
  assert.equal(chatterboxConfig({ url: 'ftp://x', token: 't' }), null);
  assert.ok(chatterboxConfig({ url: 'https://x.trycloudflare.com/', token: 't' }));
});

test('TTS Chize Colab sukses dan cache hit tidak memanggil server lagi', async () => {
  _chatterboxCache.clear();
  let calls = 0;
  const fetchStub = async (url, options) => {
    calls += 1;
    assert.equal(url, 'https://x.trycloudflare.com/tts');
    assert.equal(options.headers.Authorization, 'Bearer token-rahasia');
    assert.deepEqual(JSON.parse(options.body), { text: 'halo chize' });
    return { ok: true, status: 200, arrayBuffer: async () => Buffer.from('wavdata') };
  };
  const deps = { url: 'https://x.trycloudflare.com', token: 'token-rahasia', fetch: fetchStub };
  const first = await synthesizeChatterboxStream('halo chize', deps);
  assert.equal(first.inputType, 'arbitrary');
  await synthesizeChatterboxStream('halo chize', deps);
  assert.equal(calls, 1);
});

test('TTS Chize Colab gagal tidak membocorkan token di error', async () => {
  _chatterboxCache.clear();
  const deps = {
    url: 'https://x.trycloudflare.com', token: 'token-rahasia',
    fetch: async () => ({ ok: false, status: 409, arrayBuffer: async () => Buffer.alloc(0) }),
  };
  await assert.rejects(() => synthesizeChatterboxStream('halo', deps), (error) => {
    assert.match(error.message, /HTTP 409/);
    assert.doesNotMatch(error.message, /token-rahasia/);
    return true;
  });
});

test('synthesizeAudio pakai TTS Chize Colab dulu, fallback Edge saat Colab mati', async () => {
  _chatterboxCache.clear();
  const warnings = [];
  const result = await synthesizeAudio('halo', {
    provider: 'chatterbox',
    log: { warn: (msg) => warnings.push(msg) },
    chatterboxDeps: {
      url: 'https://x.trycloudflare.com', token: 'token-rahasia',
      fetch: async () => { throw new Error('connect ECONNREFUSED token-rahasia'); },
    },
    elevenLabsDeps: { apiKey: '', voiceId: '' },
    edgeDeps: {
      client: {
        setMetadata: async () => {},
        toStream: async () => ({ audioStream: require('node:stream').Readable.from([Buffer.from('edge')]) }),
      },
    },
  });
  assert.equal(result.inputType, 'arbitrary');
  assert.equal(warnings.length, 1);
  assert.doesNotMatch(warnings[0], /token-rahasia/);
});


test('barge-in membatalkan LLM in-flight tanpa fallback teks', async () => {
  const voice = makeVoice();
  const spoken = [];
  const records = [];
  const controller = createVoiceController({
    voice,
    metrics: (entry) => records.push(entry),
    resolver: async () => 'https://llm.example',
    transcribe: async () => 'halo Chize apa kabar',
    synthesize: async (text) => {
      spoken.push(text);
      return { stream: Readable.from([Buffer.alloc(16)]), inputType: 'raw' };
    },
    contextBuilder: async () => ({ lines: [] }),
    fetch: (_url, init) => new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    }),
  });
  const session = createVoiceSession({
    guildId: 'g1', channelId: 'v1', textChannelId: 'c1', speakerId: 'u1',
    player: voice.player,
  });
  const turn = controller.processUtterance(session, makeSpeechPcm());
  await new Promise((resolve) => setTimeout(resolve, 20));
  session.abortController?.abort();
  await turn;
  assert.equal(spoken.length, 0);
  assert.ok(records.some((entry) => entry.stage === 'barge-in-cancel'));
});
