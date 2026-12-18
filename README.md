# Chize

Bot Discord dengan prefix `c!`. Fitur: obrolan `c!ask`, gambar `c!gen`, mini games, action, dan KBBI.

## Struktur

- `index.js` — routing message dan button Discord.
- `src/config.js` — aturan global.
- `src/menu.js` — `c!menu`, `c!help`, `c!help sk`, `c!help ask`.
- `src/kbbi.js` — command `c!kbbi`.
- `src/games/` — logika game; `sambungKata.js`, `trivia.js`, `tebakKarakter.js`, `tebakAngka.js`, `ship.js`, dan `truthOrDare.js`.
- `src/ai/` — `ask.js` (resolver LLM, batch, ingatan) dan `context.js` (waktu, cuaca, pencarian, RSS).
- `scripts/refresh-kbbi.js` — regenerate kamus dari kbbi.web.id.

## Menjalankan

```bash
pnpm install
pnpm test
pnpm start
```

Isi `DISCORD_BOT_TOKEN` di `.env` dengan **bot token** (format `MT...` tiga bagian).
Nilai 64-hex yang dikirim sebelumnya adalah OAuth2 client secret, bukan bot token.
Contoh variabel ada di `.env.example`. Aktifkan **Message Content Intent** di Discord Developer
Portal → application `1574021302308835328` → menu **Bot** → *Privileged Gateway Intents*.
Tanpa `Message Content Intent`, gateway menolak koneksi dengan `Used disallowed intents`.
`ENABLE_GUILD_MEMBERS=1` dipakai `c!ship random`. Untuk `c!ask`, isi alamat LLM lewat TXT
`_llm.chiize.my.id` atau override sementara `ASK_LLM_URL`.

Voice chat butuh `Gateway Voice State Intent`, `ffmpeg`, whisper-server plus model Indonesia, dan
Edge TTS. Default suara Chize: `id-ID-GadisNeural`, rate `1.03`, pitch `+12Hz`, volume `+0%`.
Isi `VOICE_STT_URL=http://127.0.0.1:8080` dan biarkan `VOICE_STT_PROVIDER` kosong supaya Chize
memakai whisper-server persisten. Jalur CLI lewat `VOICE_STT_PROVIDER=cli` + `VOICE_WHISPER_BIN` dan
`VOICE_WHISPER_MODEL` hanya untuk fallback; jalur ini memuat model ulang per ucapan dan lambat.
Variabel TTS sudah ada default di `.env.example`. Piper bisa dipakai lewat `VOICE_TTS_PROVIDER=piper`.
Cara start whisper-server ada di `docs/voice-chat-prd.md`.

`c!ask` menyimpan bahasa dan cuplikan gaya bicara tiap user di `data/ai/user-memory.json`
(field `style`) supaya Chize menyesuaikan cara mengetik per orang. Voice memakai gaya yang sama
hanya di RAM sesi dan tidak pernah menulis file.

## Command

- `c!menu` — daftar command.
- `c!help` — pilih topik bantuan.
- `c!help sk` / `c!sk help` — detail sambung kata.
- `c!help action` — daftar command action.
- `c!help trivia` — detail trivia.
- `c!help ask` — detail obrolan Chize.
- `c!gen <prompt>` — buat gambar dari prompt (butuh `GEN_IMAGE_URL` dan `GEN_IMAGE_TOKEN`).
- `c!top` — papan skor XP total per server; `c!top sk|trivia|tk|ta` untuk per game. Menang game memberi XP permanen dan coin (butuh kredensial Firebase di `.env`, lihat `.env.example`).
- `c!profile` / `c!profile @user` — profil pemain: level, XP, coin, peringkat server, dan statistik menang/main per game.
- `c!join` — masuk voice channel dan aktifkan ngobrol suara.
- `c!leave` — keluar voice channel.
- `c!kbbi <kata>` — tanya arti kata; balasan `tidak ada dalam KBBI` bila kata tidak dikenal.
- `c!hug @user`, `c!pat @user`, `c!slap @user`, dan action lain — GIF anime dari nekos.best.
- `c!trivia` — menu kategori dan ronde trivia; jawab dengan mengetik kata di chat.
- `c!trivia stop` — hentikan trivia (host saja).
- `c!tk` — lobby tebak karakter anime; katalog AniList perlu diisi lewat `pnpm tk:refresh`.
- `c!tk stop` — host menghentikan game.
- Tombol skip ronde mengumpulkan vote dari pemain aktif; semua pemain aktif harus setuju.
- Tebakan menerima satu typo edit pada satu token nama (minimal 4 huruf).
- `c!sambungkata` / `c!sk` — buat lobby.
- Di lobby klik **Tambah Chize 🤖** sebelum **Start 🚀** untuk lawan bot.
- Di lobby klik **Bahasa** untuk ganti mode Indonesia / Inggris (host saja).
- `c!sk stop` — hentikan game (host; lobby basi ≥2 menit boleh dihentikan siapa pun, game berjalan tetap host saja).

Tombol lobby: Join, Leave, Tambah Chize, Bahasa, Start. Tombol game: Roll (maks 3, hanya mengganti kata, waktu tidak di-reset), Exit.

Aturan: kata harus diawali suku kata terakhir kata sebelumnya dan ada di kamus sesuai bahasa:
- Indonesia: `data/words.json`, 71.011 kata berhuruf a–z dari daftar lema KBBI, tanpa kata hasil konkatenasi.
- Inggris: `data/words.en.json`, 25.233 kata umum dari `dolph/dictionary` (`popular.txt`), difilter a–z dan panjang minimal 3.

Kata tidak boleh diulang. 3 nyawa, 30 detik per giliran, giliran pertama diacak, menang di 150 poin atau jadi pemain terakhir.
Balasan validasi kata salah otomatis terhapus setelah 2,5 detik supaya chat tetap bersih.
Chize memakai aturan roll yang sama: bila tidak ada kandidat kata, ia memakai 1 tiket roll; bila habis, Chize kehilangan satu nyawa dan bisa tereliminasi. Bila suatu awalan tidak punya kata tersisa, rantai baru dibuat otomatis hanya setelah semua pemain kehabisan tiket roll; sebelum itu pemain bisa memakai roll.

State game sambung kata disimpan di memory, jadi hilang saat bot restart.

Arti `c!kbbi` berasal dari `data/kbbi.json`. Kata dan arti bisa di-regenerate langsung dari
kbbi.web.id dengan:

```bash
pnpm kbbi:refresh
```

Script mengambil 676 awalan dua huruf untuk mengumpulkan kata, lalu mengambil arti satu per satu
dari endpoint kata tersebut (`/<kata>/ajax_test`). Hasil ditulis ke `data/words.json` dan
`data/kbbi.json` setelah lolos validasi. Bila gagal, data lama tidak ditimpa.
Progres scrape disimpan di `/tmp/opencode/kbbi-direct-progress.json` supaya bisa dilanjutkan saat situs down.
Tidak ada API publik; endpoint ini milik situs dan bisa berubah.
Sebelum refresh pertama berhasil, snapshot masih memakai dump KBBI Kemdikbud lokal.
