# Chize

Bot Discord dengan prefix `c!`. Fase awal: sambung kata, kamus KBBI, dan music YouTube/Spotify.

## Struktur

- `index.js` — routing message dan button Discord.
- `src/config.js` — aturan global.
- `src/menu.js` — `c!menu`, `c!help`, `c!help sk`, `c!help music`.
- `src/kbbi.js` — command `c!kbbi`.
- `src/games/` — logika game; saat ini `sambungKata.js` dan `syllables.js`.
- `src/music/` — modul music: router, queue, embed, dan wiring Shoukaku.
- `scripts/refresh-kbbi.js` — regenerate kamus dari kbbi.web.id.
- `docs/music-prd.md` — PRD music bot.
- `lavalink/application.yml` + `docker-compose.yml` — audio node Lavalink.

## Menjalankan

```bash
pnpm install
pnpm test
docker compose up -d
pnpm start
```

Isi `DISCORD_BOT_TOKEN` di `.env` dengan **bot token** (format `MT...` tiga bagian).
Nilai 64-hex yang dikirim sebelumnya adalah OAuth2 client secret, bukan bot token.
Contoh variabel ada di `.env.example`. Untuk music, isi `LAVALINK_HOST`,
`LAVALINK_PORT`, dan `LAVALINK_PASSWORD`. Link Spotify diputar lewat embed publik lalu
dicari di YouTube, jadi tidak butuh akun Premium atau `SPOTIFY_CLIENT_ID` /
`SPOTIFY_CLIENT_SECRET`. Playlist harus public.

Aktifkan **Message Content Intent** dan **Server Voice Channel Membership Intent** di Discord Developer
Portal → application `1574021302308835328` → menu **Bot** → *Privileged Gateway Intents*.
Tanpa `Message Content Intent`, gateway menolak koneksi dengan `Used disallowed intents`.

## Command

- `c!menu` — daftar command.
- `c!help` — pilih topik bantuan.
- `c!help sk` / `c!sk help` — detail sambung kata.
- `c!help action` — daftar command action.
- `c!help trivia` — detail trivia.
- `c!help music` — detail music.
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

## Music

- `c!play <URL YouTube/Spotify atau teks>` / `c!p <...>` — satu command untuk semua source. Teks biasa dicari di YouTube, misal `c!p play lantas juicy luicy`.
`c!skip` melewati lagu aktif hanya jika dipakai user yang request lagu tersebut.
- Tombol now playing: Pause/Resume, Skip, Stop, Shuffle, Lirik, Autoplay, Volume ±, Queue, Close. Tombol queue: Prev/Next, Shuffle, Close. Lirik memakai LRCLIB, tanpa kredensial.
- Di `c!queue`, pilih lagu lewat select menu untuk langsung memutarnya. Nomor pada embed adalah nomor absolut antrean, dipakai `c!remove <nomor>`.
- `c!clear` mengosongkan antrean tanpa menghentikan lagu yang sedang diputar. `c!loop` menyalakan/mematikan loop lagu; `c!loop queue` mengulang seluruh antrean.
- Queue maksimal 500 lagu per guild. Playlist besar dipotong sesuai sisa slot.
- Hanya URL YouTube dan Spotify yang diterima; URL lain ditolak.
- Butuh Lavalink v4.2.2 + plugin `LavaSrc 4.8.3` dengan source `ytdlp`. Config ada di `lavalink/application.yml`; file config dan plugin dibakar ke image lokal supaya terbaca user `lavalink`. cookies YouTube tidak dipakai karena membuat format audio hilang.
- Playback sudah dicoba user di voice Discord. Masih bisa patah bila jaringan ke YouTube/Discord buruk.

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
