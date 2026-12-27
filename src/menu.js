const { EmbedBuilder, MessageFlags } = require('discord.js');
const { PREFIX } = require('./config');
const { musicHelpPayload } = require('./music/help');

// Daftar action dipakai di help utama dan halaman detail action.
const ACTION_COMMAND_LIST = [
  `\`${PREFIX}baka\`, \`${PREFIX}cuddle\`, \`${PREFIX}feed\``,
  `\`${PREFIX}hug\`, \`${PREFIX}kiss\`, \`${PREFIX}pat\``,
  `\`${PREFIX}poke\`, \`${PREFIX}slap\`, \`${PREFIX}tickle\``,
  `Contoh: \`${PREFIX}hug @user\``,
].join('\n');

/**
 * Kirim menu command ke channel tempat perintah diketik.
 * @param {import('discord.js').Message} message pesan pemicu
 * @returns {Promise<import('discord.js').Message>} balasan embed
 */
function sendMenu(message) {
  const embed = new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle(`${PREFIX}menu — Chize`)
    .setDescription('Bot mini games, action, musik, obrolan teks, dan obrolan suara. Pilih topik bantuan di bawah.')
    .addFields(
      {
        name: '🎭 Action',
        value: [
          `\`${PREFIX}hug @user\`, \`${PREFIX}pat @user\`, \`${PREFIX}slap @user\``,
          `\`${PREFIX}help action\` — daftar action`,
        ].join('\n'),
      },
      {
        name: '🎮 Minigame',
        value: [
          `\`/games\` / \`${PREFIX}games\` — menu game canvas (Board, Kartu, Tebak-tebakan)`,
          `\`${PREFIX}sambungkata\` / \`${PREFIX}sk\` — sambung kata`,
          `\`${PREFIX}trivia\` — tebak kata`,
          `\`${PREFIX}tk\` — tebak karakter anime`,
          `\`${PREFIX}ta\` — tebak angka`,
          `\`${PREFIX}ship @userA @userB\` — skor cocok`,
          `\`${PREFIX}tod\` — truth or dare`,
        ].join('\n'),
      },
      {
        name: '🎵 Music',
        value: [
          `\`${PREFIX}play <title/link>\` — play a song from YouTube`,
          `\`${PREFIX}queue\` — queue, \`${PREFIX}skip\` — skip/vote skip, \`${PREFIX}stop\` — stop`,
          `\`${PREFIX}favorite\` — save current track, \`${PREFIX}favorites\` — your favorites`,
          `\`${PREFIX}top music\` — music leaderboard (listening time)`,
          `\`${PREFIX}help music\` — all music commands`,
        ].join('\n'),
      },
      {
        name: '🎙️ Voice',
        value: [
          `\`${PREFIX}join\` — masuk voice dan ngobrol suara sama Chize`,
          `\`${PREFIX}leave\` — keluar voice`,
        ].join('\n'),
      },
      {
        name: '❓ Help',
        value: [
          `\`${PREFIX}help <topik>\` — bantuan topik`,
        ].join('\n'),
      },
      {
        name: '📚 Lainnya',
        value: [
          `\`${PREFIX}kbbi <kata>\` — arti kata`,
          `\`${PREFIX}ask <pertanyaan>\` — ngobrol sama Chize`,
          `\`${PREFIX}top\` — papan skor XP dan coin`,
          `\`${PREFIX}profile\` — profil simple: level, XP, coin, peringkat`,
          `\`${PREFIX}information\` — tentang Chize dan pembuat`,
          `\`${PREFIX}update\` — daftar pembaruan`,
        ].join('\n'),
      },
    )
    .setFooter({ text: `Ketik ${PREFIX}help untuk daftar topik.` });

  return message.reply({ embeds: [embed] });
}

/**
 * Kirim indeks topik help atau arahkan ke topik tertentu.
 * @param {import('discord.js').Message} message pesan pemicu
 * @param {string} topic topik help
 * @returns {Promise<import('discord.js').Message>} balasan bot
 */
function ephemeralIfSlash(message, payload) {
  return message.isChatInputCommand?.()
    ? { ...payload, flags: MessageFlags.Ephemeral }
    : payload;
}

function sendHelp(message, topic) {
  if (topic === 'sk') return sendSkHelp(message);
  if (topic === 'trivia') return sendTriviaHelp(message);
  if (topic === 'tk') return sendCharacterHelp(message);
  if (topic === 'action') return sendActionHelp(message);
  if (topic === 'ta') return sendTebakAngkaHelp(message);
  if (topic === 'ship') return sendShipHelp(message);
  if (topic === 'tod') return sendTodHelp(message);
  if (topic === 'ask') return sendAskHelp(message);
  if (topic === 'voice') return sendVoiceHelp(message);
  if (topic === 'music') return sendMusicHelp(message);

  const embed = new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle(`${PREFIX}help — Chize`)
    .setDescription(
      topic
        ? `Topik \`${topic}\` tidak dikenal. Pilih salah satu:`
        : 'Pilih topik:',
    )
    .addFields(
      { name: 'Action', value: ACTION_COMMAND_LIST },
      { name: 'Minigame', value: [
        `\`/games\` / \`${PREFIX}games\` — menu game canvas (segera hadir)`,
        `\`${PREFIX}help sk\`, \`${PREFIX}help trivia\`, \`${PREFIX}help tk\``,
        `\`${PREFIX}help ta\`, \`${PREFIX}help ship\`, \`${PREFIX}help tod\``,
        `\`${PREFIX}help ask\` — ngobrol sama Chize`,
        `\`${PREFIX}help voice\` — ngobrol suara sama Chize`,
      ].join('\n') },
    );

  return message.reply(ephemeralIfSlash(message, { embeds: [embed] }));
}

/**
 * Kirim detail command sambung kata.
 * @param {import('discord.js').Message} message pesan pemicu
 * @returns {Promise<import('discord.js').Message>} balasan embed
 */
function sendSkHelp(message) {
  const embed = new EmbedBuilder()
    .setColor(0x00ff99)
    .setTitle(`${PREFIX}help sk — Sambung Kata`)
    .addFields({
      name: '📌 Command',
      value: [
        `\`${PREFIX}sambungkata\` / \`${PREFIX}sk\` — buat lobby`,
        'di lobby klik **Tambah Chize** untuk lawan bot',
        'di lobby klik **Bahasa** untuk ganti Indonesia / Inggris',
        `\`${PREFIX}sk stop\` — hentikan game (host; lobby basi ≥2 menit boleh siapa pun)`,
        '🎁 Hadiah: pemenang +50 XP & +30 coin (lawan bot separuh), peserta lain XP dari poin akhir ÷10. Hadiahnya tampil di akhir game.',
      ].join('\n'),
    })
    .setFooter({ text: 'Awalan berikutnya = suku kata terakhir kata sebelumnya (KBBI atau English).' });

  return message.reply({ embeds: [embed] });
}

/**
 * Kirim detail command action.
 * @param {import('discord.js').Message} message pesan pemicu
 * @returns {Promise<import('discord.js').Message>} balasan embed
 */
function sendActionHelp(message) {
  const embed = new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle(`${PREFIX}help action — Chize`)
    .addFields({
      name: '🎭 Action',
      value: ACTION_COMMAND_LIST,
    })
    .setFooter({ text: 'GIF diambil dari nekos.best. Tag user lain, bukan diri sendiri atau bot.' });
  return message.reply({ embeds: [embed] });
}

/**
 * Kirim detail command trivia.
 * @param {import('discord.js').Message} message pesan pemicu
 * @returns {Promise<import('discord.js').Message>} balasan embed
 */
function sendTriviaHelp(message) {
  const embed = new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle(`${PREFIX}help trivia — Tebak Kata`)
    .addFields(
      {
        name: '📌 Mulai',
        value: [
          `\`${PREFIX}trivia\` — pilih kategori dan jumlah ronde`,
          `\`${PREFIX}trivia stop\` — hentikan game (host only)`,
        ].join('\n'),
      },
      {
        name: '🧠 Aturan',
        value: [
          'Kategori: kota, buah, benda, hewan, random.',
          'Ronde: 3, 5, atau 7.',
          'Huruf acak terbuka di awal, lalu bertambah tiap 15 detik.',
          'Skor: 15 → 10 → 5 → 0. Maksimal 45 detik per soal.',
          'Jawab dengan mengetik kata di chat.',
          'Kata berspasi boleh dijawab penuh atau salah satu bagian nama.',
          '🎁 Hadiah: jawaban benar +3–10 XP tergantung kecepatan, juara sesi bonus +20 XP & +20 coin. Hadiahnya tampil di akhir game.',
        ].join('\n'),
      },
    );
  return message.reply({ embeds: [embed] });
}

/**
 * Kirim detail game tebak karakter anime.
 * @param {import('discord.js').Message} message pesan pemicu
 * @returns {Promise<import('discord.js').Message>} balasan embed
 */
function sendCharacterHelp(message) {
  const embed = new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle(`${PREFIX}help tk — Tebak Karakter Anime`)
    .addFields({
      name: '📌 Command dan aturan',
      value: [
        `\`${PREFIX}tk\` — buat lobby; pilih easy/normal/hard dan 5/7/9 ronde`,
        `\`${PREFIX}tk skip\` — lewati ronde (host saja)`,
        `\`${PREFIX}tk stop\` — hentikan game (host saja)`,
        'Clue anime muncul setelah 10 detik; pola nama muncul setelah 20 detik.',
        'Skip ronde pakai tombol; semua pemain aktif harus setuju.',
        'Typos satu huruf pada satu token nama diterima.',
        'Jawaban benar pertama dapat 1 poin. Sumber data: AniList.',
        '🎁 Hadiah: +10 XP per jawaban benar, juara sesi bonus +20 XP & +20 coin. Hadiahnya tampil di akhir game.',
      ].join('\n'),
    });
  return message.reply({ embeds: [embed] });
}

/**
 * Kirim detail command tebak angka.
 * @param {import('discord.js').Message} message pesan pemicu
 * @returns {Promise<import('discord.js').Message>} balasan embed
 */
function sendTebakAngkaHelp(message) {
  const embed = new EmbedBuilder()
    .setColor(0x00ff99)
    .setTitle(`${PREFIX}help ta — Tebak Angka`)
    .addFields({
      name: '📌 Command dan aturan',
      value: [
        `\`${PREFIX}ta\` — buat lobby; pilih mode normal (1–100) atau hard (1–200)`,
        'Maksimal 2 pemain. Host masuk otomatis, pemain kedua klik Join.',
        'Tebak angka di chat bergiliran. Tebakan salah menyempitkan rentang.',
        'Tidak ada batas waktu.',
        `\`${PREFIX}ta stop\` — hentikan game (host; lobby basi ≥2 menit boleh siapa pun)`,
        '🎁 Hadiah: pemenang +30–50 XP & +20–30 coin, makin sedikit tebakan makin besar. Hadiahnya tampil di akhir game.',
      ].join('\n'),
    });
  return message.reply({ embeds: [embed] });
}

/**
 * Kirim detail command ship.
 * @param {import('discord.js').Message} message pesan pemicu
 * @returns {Promise<import('discord.js').Message>} balasan embed
 */
function sendShipHelp(message) {
  const embed = new EmbedBuilder()
    .setColor(0xff5e8a)
    .setTitle(`${PREFIX}help ship — Skor Cocok`)
    .addFields({
      name: '📌 Command',
      value: [
        `\`${PREFIX}ship @user\` — pasangkan akun kamu dengan user itu`,
        `\`${PREFIX}ship @userA @userB\` — pasangkan dua user`,
        `\`${PREFIX}ship random\` — pasangkan kamu dengan user acak di server`,
      ].join('\n'),
    }, {
      name: '💞 Hasil',
      value: [
        'Skor 0–100 dihitung dari hash ID, stabil untuk pasangan sama.',
        'Label: strangers, acquaintances, friends, best friends, as lovers, meant to be.',
        'Bot mengirim kartu PNG; bila gagal, kirim embed biasa.',
      ].join('\n'),
    });
  return message.reply({ embeds: [embed] });
}

/**
 * Kirim detail command truth or dare.
 * @param {import('discord.js').Message} message pesan pemicu
 * @returns {Promise<import('discord.js').Message>} balasan embed
 */
function sendTodHelp(message) {
  const embed = new EmbedBuilder()
    .setColor(0x9b59b6)
    .setTitle(`${PREFIX}help tod — Truth or Dare`)
    .addFields({
      name: '📌 Command dan tombol',
      value: [
        `\`${PREFIX}tod\` — buat sesi; klik **Truth** atau **Dare** untuk pertanyaan`,
        'Tombol **18+** mengaktifkan pertanyaan berflag; default mati.',
        'Tombol **18+** dan **Stop** hanya untuk host.',
        `\`${PREFIX}tod stop\` — hentikan sesi dan hapus embed`,
        'Pertanyaan Bahasa Indonesia dari dataset MIT yang diterjemahkan.',
      ].join('\n'),
    });
  return message.reply({ embeds: [embed] });
}

/**
 * Kirim detail command obrolan Chize.
 * @param {import('discord.js').Message} message pesan pemicu
 * @returns {Promise<import('discord.js').Message>} balasan embed
 */
function sendAskHelp(message) {
  const embed = new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle(`${PREFIX}help ask — Ngobrol dengan Chize`)
    .addFields({
      name: '📌 Cara pakai',
      value: [
        `\`${PREFIX}ask <pertanyaan>\` — tanya langsung`,
        'Tag Chize di pesan, atau reply pesan Chize untuk lanjut ngobrol.',
        'Beberapa orang bisa mengetik berdekatan; Chize jawab sekaligus.',
        'Cooldown 10 detik per orang, maks 50 kali ngobrol per hari. Jawaban sengaja singkat.',
      ].join('\n'),
    });
  return message.reply({ embeds: [embed] });
}

// Catatan update sengaja statis dan ikut source: tidak ada API atau file data baru.
const UPDATE_NOTES = [
  `\`${PREFIX}gen\` dimatikan dan dihapus dari menu. Mesin gambarnya di Colab terlalu sering ditolak GPU, jadi fitur ini berhenti dulu sampai ada rumah yang lebih stabil.`,
  `\`${PREFIX}ask\` hidup lagi! Chize sekarang ngobrol lewat otak Python di Hugging Face (Gemini Flash-Lite), tetap ingat konteks per orang, lebih sarkas dan enak diajak debat, membalas sebagai quote-reply biar jelas menjawab siapa, cooldown 10 detik dan maks 50 kali per hari per orang biar hemat. \`${PREFIX}join\` suara masih mati dulu ya.`,
  `Menu game canvas: \`/games\` dan \`${PREFIX}games\` menampilkan katalog Board, Kartu, Tebak-tebakan, dan Leaderboard (status Segera), plus \`/game play\`, \`/game lobby\`, dan \`/game top\` sebagai fondasi awal.`,
  `Playlist favorit per orang: \`/favorite\` atau \`${PREFIX}favorite\` (atau tombol ⭐ Favorite) menyimpan lagu yang sedang diputar, \`/favorites\` menampilkan dan memutar lagi kapan saja, \`/unfavorite <nomor>\` menghapus. Favorit tersimpan online, ikut pindah box.`,
  `Vote skip: kalau pemilik sesi AFK, yang lain di voice bisa \`/voteskip\` atau \`${PREFIX}skip\` buat voting — cukup separuh manusia di voice. Pemilik sesi dan requester lagu tetap bisa skip langsung.`,
  `Leaderboard musik: \`${PREFIX}top music\` atau \`/top category:music\` menampilkan peringkat waktu dengar di server ini (dihitung sejak fitur ini hidup, hanya saat lagu benar-benar diputar dan kamu di voice bareng Chize).`,
  `Di belakang layar: ingatan Chize per orang sekarang tersimpan online jadi tidak beda tiap box, antrean musik dipulihkan otomatis begitu bot nyala lagi, dan penjaga anti-double memastikan bot cuma hidup di satu box — tidak ada lagi balasan dobel pas rotasi.`,
  `Antrean musik sekarang persisten: tersimpan otomatis dan dipulihkan setelah bot restart atau pindah box, jadi antrean tidak hilang lagi di tengah sesi.`,
  `\`${PREFIX}help music\` dan \`/help topic:music\` sekarang berhalaman seperti bot musik besar: kategori Playback, Queue, Modes, Info, tombol << < > >>, dan dropdown buat detail tiap command.`,
  `Tampilan \`/history\` sekarang embed seperti queue, lengkap dengan dropdown buat memutar ulang lagu dan hilang sendiri setelah 1 menit.`,
  `Aturan musik: semua orang bisa menambahkan lagu, tapi skip/ganti lagu hanya bisa pemilik sesi (yang memasukkan Chize ke voice) atau requester lagu itu sendiri.`,
  `Embed queue dan hasil pencarian sekarang hilang sendiri setelah 1 menit tanpa interaksi, dan hasil pencarian langsung hilang setelah lagu dipilih.`,
  `Music UI is now fully in English: Now Playing, Queue, Search results, Lyrics, and every music reply. The music code was also reorganized into tidy modules (player, queue, embeds, handlers) so it can move to its own bot someday.`,
  `Tombol musik dirapikan: baris pertama Previous, Pause/Resume, Skip; lalu Loop, Shuffle, Autoplay; terakhir Volume, Queue, End Session. Tombol Lirik diganti Previous — lirik tetap bisa lewat \`/lyrics\` atau \`${PREFIX}lyrics\`.`,
  `Musik sekarang punya slash command: \`/play\`, \`/skip\`, \`/queue\`, \`/stop\`, \`/pause\`, \`/resume\`, \`/autoplay\` (enable/disable), \`/playnext\`, \`/history\`, \`/sleep\` (maks 24 jam), \`/previous\`, \`/nowplaying\`, \`/volume\`, \`/loop\`, \`/shuffle\`, \`/lyrics\`, \`/remove\`, \`/clearqueue\`. Prefix \`${PREFIX}\` tetap bisa dipakai.`,
  `Autoplay sekarang langsung mengisi antrean pas dinyalakan, dan skip lagu juga memicu autoplay — tidak perlu menunggu lagu habis dulu.`,
  `Pilih lagu dari hasil pencarian \`${PREFIX}play\` sudah diperbaiki — dropdown dan tombol musik tidak bikin Chize crash lagi.`,
  `\`${PREFIX}play <judul/link>\` — musik balik lagi! Chize bisa memutar lagu YouTube di voice channel, lengkap dengan antrean, loop, autoplay, dan lirik. Live stream mungkin gagal diputar. Ketik \`${PREFIX}help music\` buat daftarnya.`,
  `\`${PREFIX}top\` — papan skor XP dan coin per server; \`${PREFIX}top sk\`, \`${PREFIX}top trivia\`, \`${PREFIX}top tk\`, \`${PREFIX}top ta\` buat peringkat per game.`,
  `\`${PREFIX}profile\` — kartu profil simple: level, XP, coin, peringkat, total main.`,
  `\`${PREFIX}top\` — selesai main minigame sekarang langsung kelihatan hadiah XP & coin yang kamu dapat, lengkap dengan total dan penanda naik level. Lobby tiap game juga menampilkan ringkasan hadiahnya sebelum main.`,
];


/**
 * Kirim detail ngobrol suara.
 * @param {import('discord.js').Message} message pesan pemicu
 * @returns {Promise<import('discord.js').Message>} balasan embed
 */
function sendVoiceHelp(message) {
  const embed = new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle(`${PREFIX}help voice — Ngobrol Suara`)
    .setDescription([
      `\`${PREFIX}join\` — Chize masuk voice channel dan ngobrol suara sama kamu.`,
      `\`${PREFIX}leave\` — Chize keluar dari voice channel.`,
      'Suara Chize lagi dibuat sendiri biar halus dan androgini, bahasa Indonesia natural. Ngomong aja santai, Chize dengar dan jawab lewat suara.',
    ].join('\n'));
  return message.reply({ embeds: [embed] });
}

/**
 * Kirim detail perintah musik.
 * @param {import('discord.js').Message} message pesan pemicu
 * @returns {Promise<import('discord.js').Message>} balasan embed
 */
function sendMusicHelp(message) {
  return message.reply(ephemeralIfSlash(message, musicHelpPayload(0)));
}

/**
 * Kirim informasi bot dan kontak pembuat.
 * @param {import('discord.js').Message} message pesan pemicu
 * @returns {Promise<import('discord.js').Message>} balasan embed
 */
function sendInformation(message) {
  const embed = new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle(`${PREFIX}information — Chize`)
    .setDescription('Chize adalah bot Discord untuk obrolan dan mini games: tebak kata, sambung kata, tebak karakter, tebak angka, skor cocok, dan truth or dare.')
    .addFields({
      name: '👤 Pembuat',
      value: [
        'Instagram: https://instagram.com/aruthtale',
        'Discord: @zennrch',
        'TikTok: https://www.tiktok.com/@aruthtale',
      ].join('\n'),
    })
    .setFooter({ text: `Ketik ${PREFIX}menu untuk daftar command.` });

  return message.reply({ embeds: [embed] });
}

/**
 * Kirim daftar pembaruan terbaru Chize.
 * @param {import('discord.js').Message} message pesan pemicu
 * @returns {Promise<import('discord.js').Message>} balasan embed
 */
function sendUpdateInfo(message) {
  const embed = new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle(`${PREFIX}update — Pembaruan Chize`)
    .setDescription(UPDATE_NOTES.map((note) => `• ${note}`).join('\n'))
    .setFooter({ text: 'Diperbarui 27 Des 2026.' });

  return message.reply({ embeds: [embed] });
}

module.exports = {
  sendMenu,
  sendHelp,
  sendSkHelp,
  sendActionHelp,
  sendTriviaHelp,
  sendCharacterHelp,
  sendTebakAngkaHelp,
  sendShipHelp,
  sendTodHelp,
  sendAskHelp,
  sendInformation,
  sendVoiceHelp,
  sendMusicHelp,
  sendUpdateInfo,
};
