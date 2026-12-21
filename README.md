# Chize

Bot Discord dengan prefix `c!`. Fitur: obrolan `c!ask`, gambar `c!gen`, musik `c!play`, mini games, action, dan KBBI.

## Struktur

- `index.js` — routing message dan button Discord.
- `src/config.js` — aturan global.
- `src/menu.js` — `c!menu`, `c!help`, `c!help sk`, `c!help ask`.
- `src/kbbi.js` — command `c!kbbi`.
- `src/games/` — logika game; `sambungKata.js`, `trivia.js`, `tebakKarakter.js`, `tebakAngka.js`, `ship.js`, dan `truthOrDare.js`.
- `src/ai/` — `ask.js` (resolver LLM, batch, ingatan) dan `context.js` (waktu, cuaca, pencarian, RSS).
- `src/music/` — musik via Lavalink 4 + Shoukaku (`c!play`, slash command musik di `slash.js`, dan kawan-kawan).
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
TTS. Suara utama Chize buatan sendiri: Chatterbox bahasa Indonesia (checkpoint `grandhigh/Chatterbox-TTS-Indonesian`, Apache-2.0; model dasar Chatterbox Resemble AI, MIT) jalan di Google Colab GPU seperti `c!gen`, referensi suaranya sampel buatan sendiri. Aktif bila `CHIZE_TTS_URL` dan `CHIZE_TTS_TOKEN` terisi di `.env` box (dari notebook `chize-tts-colab`); tanpa itu atau bila Colab mati/lambat, fallback berurutan ke ElevenLabs opsional (`ELEVENLABS_API_KEY` + `ELEVENLABS_VOICE_ID`, model default `eleven_flash_v2_5`), Edge TTS `id-ID-GadisNeural` (rate `1.03`, pitch `+12Hz`), lalu Piper bila terpasang. Frasa yang sama di-cache di memori (maks 50) supaya tidak generate ulang. Kualitas dan latensi jalur Colab belum terverifikasi sampai notebook-nya benar-benar dijalankan.
Isi `VOICE_STT_URL=http://127.0.0.1:8080` dan biarkan `VOICE_STT_PROVIDER` kosong supaya Chize
memakai whisper-server persisten. Jalur CLI lewat `VOICE_STT_PROVIDER=cli` + `VOICE_WHISPER_BIN` dan
`VOICE_WHISPER_MODEL` hanya untuk fallback; jalur ini memuat model ulang per ucapan dan lambat.
Variabel TTS sudah ada default di `.env.example`. Piper bisa dipakai lewat `VOICE_TTS_PROVIDER=piper`.
Cara start whisper-server ada di `docs/voice-chat-prd.md`.

`c!ask` dan `c!join` sedang mati dulu (hibernasi di `src/config.js`, atas kata
pemilik) sampai dinyalakan lagi; musik dan game tetap jalan. Ingatan per user
(nama panggilan, fakta, riwayat, gaya bicara) disimpan utama di Firestore
`userMemory/{userId}` supaya sama di semua box Instabox; file
`data/ai/user-memory.json` jadi cache/fallback dan sumber migrasi
(`node scripts/migrate-user-memory.js` per box, digabung bukan ditimpa).
Bot juga memegang lease tunggal Firestore `botLease/current`
(`CHIZE_BOX_ID` per box di `.env`): box standby yang menyala sendiri tidak
login Discord selama box aktif masih memegang lease, jadi tidak ada balasan
dobel saat rotasi.

## Command

- `c!menu` — daftar command.
- `c!help` — pilih topik bantuan.
- `c!help sk` / `c!sk help` — detail sambung kata.
- `c!help action` — daftar command action.
- `c!help trivia` — detail trivia.
- `c!help ask` — detail obrolan Chize.
- `c!help voice` — detail ngobrol suara.
- `c!help music` — detail perintah musik (UI musik berbahasa Inggris).
- `c!play <title/link>` — putar lagu YouTube di voice channel; `c!pause`, `c!resume`, `c!skip`, `c!stop`, `c!queue`, `c!np`, `c!lyrics`, `c!remove`, `c!clear`, `c!loop`, `c!autoplay enable|disable`, `c!shuffle`, `c!volume`, `c!playnext <id>`, `c!history [number]`, `c!sleep <minutes|off>` (maksimal 1440 menit), `c!seek <1:30|90>`, `c!previous`, `c!voteskip` (vote skip bila pemilik sesi AFK; `c!skip` dari bukan pemilik/requester juga jadi vote), `c!favorite`/`c!fav` (simpan lagu yang sedang diputar), `c!favorites [number]` (daftar/putar favorit), `c!unfavorite <number>` — kontrol musik. Butuh Lavalink dengan env `LAVALINK_HOST`/`LAVALINK_PORT`/`LAVALINK_PASSWORD`; live stream YouTube mungkin gagal diputar.
- Slash command musik — `/play query:<title/link>`, `/skip`, `/queue`, `/stop`, `/pause`, `/resume`, `/autoplay mode:enable|disable`, `/playnext id:<queue id>`, `/history [number]`, `/sleep duration:<minutes|off>`, `/previous`, `/nowplaying`, `/volume level:<0-100>`, `/loop mode:off|track|queue`, `/shuffle`, `/lyrics [title]`, `/remove id:<queue id>`, `/clearqueue`, `/favorite`, `/favorites [number]`, `/unfavorite number:<n>`, `/voteskip`. Didaftarkan sebagai global application commands saat bot ready; prefix `c!` tetap jalan. Struktur modul musik ada di `src/music/README.md`.
- `c!gen <prompt>` — buat gambar dari prompt (butuh `GEN_IMAGE_URL` dan `GEN_IMAGE_TOKEN`).
- `c!top` — papan skor XP total per server; `c!top sk|trivia|tk|ta` untuk per game; `c!top music` (atau `/top category:music`) — leaderboard waktu dengar musik per server (embed; dihitung sejak fitur hidup, hanya saat lagu diputar dan user di voice bareng Chize, tanpa XP/coin). Data per server/teman/track ikut dicatat di Firestore untuk profil nanti.
- `c!profile` / `c!profile @user` — profil pemain ringkas: level dan kemajuan XP, coin, peringkat server, dan total main.
- `c!join` — masuk voice channel dan ngobrol suara sama Chize (suara buatan sendiri lewat Chatterbox Colab bila terkonfigurasi).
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

## Hadiah XP dan coin

Main minigame kompetitif memberi **XP permanen** (dasar peringkat `c!top` dan level di
`c!profile`) dan **coin** (buat shop nanti). Lobby tiap game menampilkan ringkasan
hadiahnya sebelum main, dan di akhir game yang selesai normal Chize mengumumkan hadiah
yang benar-benar didapat tiap pemain beserta total XP/coin terbarunya, termasuk penanda
bila naik level. Game yang dibatalkan, dihentikan paksa, atau katalognya habis di tengah
sesi tidak memberi hadiah dan tidak ada pengumuman hadiah.

| Game | Hadiah |
| --- | --- |
| Sambung kata | Pemenang +50 XP & +30 coin (lawan bot separuh: +25 XP & +15 coin); peserta lain XP dari poin akhir ÷10 |
| Trivia | Jawaban benar +3–10 XP tergantung kecepatan; juara sesi bonus +20 XP & +20 coin |
| Tebak karakter | +10 XP per jawaban benar; juara sesi bonus +20 XP & +20 coin |
| Tebak angka | Pemenang +30–50 XP & +20–30 coin; makin sedikit tebakan makin besar |

Butuh kredensial Firebase di `.env` (`FIREBASE_SERVICE_ACCOUNT_JSON` atau
`FIREBASE_SERVICE_ACCOUNT_PATH`, lihat `.env.example`); tanpa itu papan skor nonaktif
dengan anggun dan game tetap jalan normal.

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
