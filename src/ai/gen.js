const { AttachmentBuilder } = require('discord.js');
const {
  PREFIX,
  GEN_MAX_PROMPT_CHARS,
  GEN_COOLDOWN_MS,
  GEN_TIMEOUT_MS,
  GEN_BUSY_TEXT,
  GEN_OFFLINE_TEXT,
} = require('../config');

// c!gen <prompt>: kirim prompt ke server Z-Image di Colab, balas PNG-nya.
// Alamat+token dari env (GEN_IMAGE_URL, GEN_IMAGE_TOKEN); tunnel Colab
// ephemeral, watchdog memperbarui env box tiap sesi berganti.
function createGenController(options = {}) {
  const fetchImpl = options.fetchImpl ?? fetch;
  const url = options.url ?? process.env.GEN_IMAGE_URL ?? '';
  const token = options.token ?? process.env.GEN_IMAGE_TOKEN ?? '';
  const now = options.now ?? Date.now;
  let busy = false;
  const lastByUser = new Map();

  async function handleMessage(message) {
    const content = message.content.trim();
    if (content !== `${PREFIX}gen` && !content.startsWith(`${PREFIX}gen `)) return false;
    const prompt = content.slice(`${PREFIX}gen`.length).trim();
    if (!prompt) {
      await message.reply(`formatnya \`c!gen <prompt>\`, contoh: \`c!gen kucing oren pakai kacamata hitam\``);
      return true;
    }
    if (!url || !token) {
      await message.reply(GEN_OFFLINE_TEXT);
      return true;
    }
    if (busy) {
      await message.reply(GEN_BUSY_TEXT);
      return true;
    }
    const last = lastByUser.get(message.author.id) ?? 0;
    if (now() - last < GEN_COOLDOWN_MS) {
      await message.reply('sabar, napas dulu bentar sebelum gen lagi');
      return true;
    }
    busy = true;
    lastByUser.set(message.author.id, now());
    const typing = setInterval(() => message.channel.sendTyping().catch(() => {}), 8000);
    message.channel.sendTyping().catch(() => {});
    try {
      const res = await fetchImpl(`${url.replace(/\/$/, '')}/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ prompt: prompt.slice(0, GEN_MAX_PROMPT_CHARS) }),
        signal: AbortSignal.timeout(GEN_TIMEOUT_MS),
      });
      if (res.status === 409) {
        await message.reply(GEN_BUSY_TEXT);
        return true;
      }
      if (!res.ok) throw new Error(`gen server ${res.status}`);
      const png = Buffer.from(await res.arrayBuffer());
      await message.reply({
        content: prompt.slice(0, 200),
        files: [new AttachmentBuilder(png, { name: 'chize-gen.png' })],
      });
    } catch {
      await message.reply(GEN_OFFLINE_TEXT);
    } finally {
      clearInterval(typing);
      busy = false;
    }
    return true;
  }

  return { handleMessage };
}

module.exports = { createGenController };
