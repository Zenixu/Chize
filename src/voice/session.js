const { VOICE_CONTEXT_TURNS } = require('../config');

/**
 * Buat state sesi voice di RAM. Tidak ada state yang ditulis ke disk.
 * @param {object} options identitas sesi dan objek voice
 * @returns {object} sesi voice
 */
function createVoiceSession(options) {
  const {
    guildId,
    channelId,
    textChannelId,
    textChannel = null,
    speakerId,
    voiceChannel = null,
    connection = null,
    player = null,
    contextTurns = VOICE_CONTEXT_TURNS,
  } = options;
  const context = [];
  const style = { language: '', phrases: [] };
  const subscriptions = new Map();
  const buffers = new Map();
  const timers = new Set();
  let isPlaying = false;
  let inFlight = false;
  let closed = false;

  const session = {
    guildId,
    channelId,
    textChannelId,
    textChannel,
    speakerId,
    voiceChannel,
    connection,
    player,
    context,
    style,
    subscriptions,
    buffers,
    timers,
    playbackToken: 0,
    get isPlaying() { return isPlaying; },
    setPlaying(value) { isPlaying = Boolean(value); },
    get inFlight() { return inFlight; },
    setInFlight(value) { inFlight = Boolean(value); },
    get closed() { return closed; },

    trackTimer(timer) {
      timers.add(timer);
      timer?.unref?.();
      return timer;
    },

    clearTimers() {
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
    },

    appendTurn(question, answer) {
      context.push({ role: 'user', text: String(question ?? '').slice(0, 300) });
      context.push({ role: 'chize', text: String(answer ?? '').slice(0, 300) });
      const limit = contextTurns * 2;
      if (context.length > limit) context.splice(0, context.length - limit);
    },

    contextLines() {
      return context.map((turn) => `${turn.role === 'user' ? 'Kamu' : 'Chize'}: ${JSON.stringify(turn.text)}`);
    },

    close() {
      if (closed) return;
      closed = true;
      session.clearTimers();
      for (const subscription of subscriptions.values()) subscription.destroy?.();
      subscriptions.clear();
      buffers.clear();
      context.length = 0;
      style.language = '';
      style.phrases.length = 0;
      try {
        player?.stop?.();
      } catch {
        // Player sudah berhenti; tidak perlu tindakan lanjutan.
      }
      try {
        connection?.destroy?.();
      } catch {
        // Koneksi sudah putus; Close tetap dianggap berhasil.
      }
    },
  };
  return session;
}

module.exports = { createVoiceSession };
