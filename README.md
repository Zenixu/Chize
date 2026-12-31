# Chize

Bot Discord serbaguna buatan **Zennrch (Aruthtales)** dengan prefix `c!` dan
slash command. Chize menemani server dengan musik, mini games, obrolan AI,
dan leaderboard.

## Fitur

### Musik (slash + prefix, UI bahasa Inggris)
- `/play` / `c!play` — putar lagu dari judul, link YouTube, atau link
  Spotify (track, album, playlist publik).
- Antrean persisten antar server restart, autoplay, loop, shuffle, volume,
  history dengan replay, playlist favorit per user, vote skip, dan aturan
  pemilik sesi (yang membawa Chize ke voice yang memegang kendali).
- `/queue`, `/nowplaying`, `/lyrics`, `/sleep`, `/help topic:music` dengan
  halaman bantuan bergaya Jockie Music.
- Leaderboard musik `c!top music` — siapa paling lama mendengarkan bersama
  Chize di voice.

### Games & sosial
- Sambung kata, trivia, tebak karakter, tebak angka, ship, truth or dare.
- Menu game canvas (`/games` / `c!games`, `/game play|lobby|top`) untuk Board, Kartu, dan Tebak-tebakan (segera hadir).
- Leaderboard XP/coin (`c!top`, `c!profile`) tersimpan di Firebase/Firestore.
- Action, KBBI (`c!kbbi`), dan menu bantuan per kategori (`c!menu`, `c!help`).

### AI
- `c!ask` — obrolan AI dengan ingatan per user, lewat otak Python
  (FastAPI + Gemini Flash-Lite) di Hugging Face Space; cooldown 10 detik
  dan maks 50 kali/hari per user. Butuh `BRAIN_SECRET` di `.env` box.
- `c!join` / `c!leave` — ngobrol suara di voice channel: STT whisper lokal,
  jawaban dari otak HF yang sama seperti `c!ask`, dibacakan TTS (Edge
  `id-ID-GadisNeural` sebagai provider aktif; Chatterbox Colab dan ElevenLabs
  opsional bila env-nya diisi). `VOICE_HIBERNATING=true` di env mematikan
  lagi tanpa ubah kode. Latensi dijaga rendah: VAD 450 ms, `audio_ctx`
  whisper diskalakan ke durasi ucapan, TTS kalimat berikutnya di-prefetch
  selagi kalimat ini diputar, barge-in membatalkan LLM yang sedang jalan,
  dan sapaan saat join memanaskan koneksi TTS.

## Struktur

- `index.js` — routing message, button, dan slash command Discord.
- `src/config.js` — aturan global dan teks persona.
- `src/menu.js` — `c!menu`, `c!help`, catatan update `c!update`.
- `src/music/` — modul musik (Lavalink 4 + Shoukaku); lihat
  `src/music/README.md` untuk peta file.
- `src/games/` — logika mini games.
- `src/leaderboard/` — XP, coin, profil, dan leaderboard musik (Firestore).
- `src/ai/` — obrolan dan konteks.
- `src/voice/` — pipeline suara.
- `test/` — unit test per modul, tanpa jaringan.

## Menjalankan

```bash
pnpm install
pnpm test
pnpm start
```

Salin `.env.example` menjadi `.env` lalu isi token bot Discord dan variabel
lain yang dibutuhkan. Aktifkan **Message Content Intent** di Discord
Developer Portal. Musik membutuhkan server Lavalink 4 yang berjalan lokal.
Jangan pernah commit `.env` atau token apa pun.

## Lisensi

MIT © 2026 Zennrch (Aruthtales). Lihat [LICENSE](LICENSE).
