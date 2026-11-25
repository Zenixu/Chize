# PRD — Music Bot Chize

Status: Draft revisi 1  
Tanggal: 2026-11-23  
Penanggung jawab: Ibnu

## 1. Ringkasan

Tambahkan kemampuan music ke Chize. Sumber yang didukung:

- YouTube: satu lagu, playlist, dan pencarian teks.
- Spotify: satu lagu, album, playlist, dan pencarian teks.

Rekomendasi: **Lavalink v4** sebagai audio node. Bot tetap Node.js 22 + discord.js v14 + CommonJS. Proses bot tidak melakukan decoding atau streaming audio.

## 2. Mengapa Lavalink

Lavalink memindahkan decoding/streaming ke service Java. Bot hanya mengirim perintah lewat REST/WebSocket dan mengelola queue.

Perbandingan:

| Opsi | Penilaian |
| --- | --- |
| Lavalink v4 + plugin | Dipilih. Beban audio di luar bot, plugin source matang, bisa di-scale terpisah. |
| discord-player | Tidak dipilih. v7 menghapus `YoutubeExtractor`; Spotify extractor hanya metadata dan butuh bridging. Perlu dicatat bahwa LavaSrc juga melakukan bridging: track Spotify di-resolve lewat provider yang dikonfigurasi, bukan diputar langsung dari Spotify. Jadi alasan utama memilih Lavalink bukan "tanpa bridging", melainkan pemisahan beban audio dan kematangan plugin. |
| Scraping manual | Tidak dipilih. Rapuh, kena rate limit, dan harus menangani stream sendiri. |

## 3. Tujuan

1. `c!play <URL YouTube/Spotify atau teks>` memutar audio di voice channel.
2. URL YouTube single/playlist dan Spotify track/album/playlist dikenali otomatis.
3. Satu command `c!play` untuk semua source; tidak ada command terpisah per platform.
4. Antrean per guild, maksimal 500 lagu.
5. Kontrol dasar: pause, resume, skip, stop, queue, now playing, shuffle, volume.
6. Error jelas, tidak membocorkan kredensial, termasuk log Lavalink.
7. Implementasi masuk `src/music/`.

## 4. Non-goal v1

- Lirik tersedia lewat `c!lyrics` dan tombol Lirik, memakai LRCLIB tanpa kredensial. Lirik sinkron dan terjemahan tidak masuk scope.
- Apple Music, Deezer, SoundCloud, dan source lain.
- Login OAuth user Spotify. Cukup client credentials untuk katalog.
- Queue persist setelah restart.
- Multiple Lavalink node.
- Slash command. V1 pakai prefix `c!`.
- Source selain URL YouTube/Spotify yang dikenali.

## 5. Arsitektur

```
Discord user
   |
discord.js + GuildVoiceStates / MessageContent
   |
Shoukaku >= 4.3.0
   |
Lavalink 4.2.2 (Docker, bind localhost)
   |
+-- youtube-source 1.18.2 -> YouTube track/playlist/search
+-- LavaSrc 4.5.0         -> Spotify metadata + mirror ke YouTube
```

### 5.1 Intents

Selain `Guilds` dan `GuildMessages`, bot perlu:

- `GatewayIntentBits.GuildVoiceStates`
- `GatewayIntentBits.MessageContent`

Tanpa `GuildVoiceStates`, bot tidak bisa tahu keadaan voice channel user.

### 5.2 Node client

Shoukaku dipilih karena dokumentasinya mendukung CommonJS dan versi 4.3.0+ kompatibel dengan Lavalink 4.2.0+.

Queue sengaja dibangun sendiri supaya bisa di-unit-test tanpa jaringan. Kazagumo tidak dipakai karena queue bawannya justru menyulitkan test mandiri.

## 6. Konfigurasi

### 6.1 Environment bot

`.env` sudah di-gitignore:

```dotenv
LAVALINK_HOST=127.0.0.1
LAVALINK_PORT=2333
LAVALINK_PASSWORD=...
SPOTIFY_ENABLED=true
```

`SPOTIFY_ENABLED` hanya dipakai untuk perilaku UX: bila false, URL Spotify ditolak dengan pesan jelas. Bot **tidak menyimpan** Spotify client ID/secret.

### 6.2 Environment container Lavalink

Kredensial Spotify hanya di container Lavalink:

```dotenv
LAVALINK_SERVER_PASSWORD=...
SPOTIFY_CLIENT_ID=...
SPOTIFY_CLIENT_SECRET=...
```

Jangan taruh kredensial ini di `.env` bot, kode, log, embed, atau pesan error.

### 6.3 `lavalink/application.yml`

```yaml
lavalink:
  server:
    password: ${LAVALINK_SERVER_PASSWORD}
    sources:
      youtube: false
      bandcamp: false
      soundcloud: false
      twitch: false
      vimeo: false
      http: false
      nico: false
      local: false
  plugins:
    - dependency: "dev.lavalink.youtube:youtube-plugin:1.18.2"
      repository: "https://maven.lavalink.dev/releases"
    - dependency: "com.github.topi314.lavasrc:lavasrc-plugin:4.5.0"
      repository: "https://maven.lavalink.dev/releases"

plugins:
  youtube:
    enabled: true
    allowSearch: true
    allowDirectVideoIds: false
    allowDirectPlaylistIds: false
    clients:
      - MUSIC
      - ANDROID_VR
      - WEB
      - WEBEMBEDDED
  lavasrc:
    providers:
      - "ytsearch:\"%ISRC%\""
      - "ytmsearch:%QUERY%"
      - "ytsearch:%QUERY%"
    sources:
      spotify: true
      applemusic: false
      deezer: false
      yandexmusic: false
      flowerytts: false
      youtube: false
      vkmusic: false
      tidal: false
    spotify:
      clientId: ${SPOTIFY_CLIENT_ID}
      clientSecret: ${SPOTIFY_CLIENT_SECRET}
      countryCode: "ID"
      playlistLoadLimit: 6
      albumLoadLimit: 6
      localFiles: false
```

Catatan:

- `lavalink.server.sources.youtube: false` wajib saat memakai `youtube-source`, kalau tidak plugin dan source bawaan bentrok.
- `allowDirectVideoIds: false` dan `allowDirectPlaylistIds: false` mencegah kata 11 huruf salah dikenali sebagai ID video.
- Source selain YouTube dan Spotify dimatikan. Bot hanya meneruskan URL yang lolos allowlist.

### 6.4 Docker

Package: `ghcr.io/lavalink-devs/lavalink:4.2.2-alpine`. Verifikasi tag saat deploy; docs lama memakai tag mengambang `4-alpine`.

V1: satu mesin dengan port `2333` terikat ke `127.0.0.1`. Beri batas heap JVM, misalnya `-Xmx1G`, disesuaikan jumlah guild aktif.

Shoukaku options awal:

```js
{
  resume: true,
  resumeTimeout: 30,
  reconnectTries: 3,
  reconnectInterval: 5,
  restTimeout: 60,
  moveOnDisconnect: false,
  voiceConnectionTimeout: 15,
}
```

`moveOnDisconnect: false` karena v1 hanya satu node.

## 7. Command surface

| Command | Fungsi |
| --- | --- |
| `c!play <URL YouTube/Spotify atau teks>` / `c!p <...>` | Deteksi source, tambah ke queue, play bila idle |
| `c!join` | Masuk ke voice channel user |
| `c!pause` | Jeda lagu |
| `c!resume` | Lanjut lagu |
| `c!skip` | Skip lagu aktif (hanya peminta lagu; metadata legacy tanpa requester boleh di-skip) |
| `c!stop` | Hentikan dan kosongkan queue |
| `c!queue` | Lihat antrean, 10 lagu per halaman, pilih lagu lewat select menu untuk langsung diputar |
| `c!np` | Lagu sedang diputar; tampilkan requester |
| `c!shuffle` | Acak antrean |
| `c!volume <0-100>` | Volume player |
| `c!remove <nomor>` | Buang satu lagu dari antrean |
| `c!clear` | Kosongkan antrean tanpa menghentikan lagu saat ini |
| `c!loop [track\|queue\|off]` | Ulang lagu, seluruh antrean, atau matikan |
| `c!autoplay [on\|off]` | Tambah lagu serupa dari mix YouTube saat antrean habis |

Tidak ada `c!playsp`, `c!play yt:...`, atau `c!play sp:...`. Satu `c!play` menerima URL YouTube/Spotify langsung. Teks biasa tetap dicari di YouTube. Pencarian Spotify lewat teks masuk backlog v1.1.

Backlog v1.1: `seek`. `loop track`, `loop queue`, `remove`, dan `clear` sudah diterapkan.

## 8. Routing sumber

| Input | Identifier ke Lavalink |
| --- | --- |
| URL `youtube.com/watch`, `youtu.be`, `shorts`, `embed` | URL asli, satu lagu |
| URL `youtube.com/playlist` | URL asli, playlist |
| URL `music.youtube.com/watch` | URL asli, satu lagu |
| `watch?v=...&list=...` | Satu lagu dari parameter `v`; parameter `list` diabaikan, kecuali `list=RD...` (mix) |
| `watch?v=...&list=RD...` | Playlist mix; identifier `watch?v=...&list=RD...` karena `playlist?list=RD...` gagal di yt-dlp |
| Teks biasa | `ytsearch:teks`, pencarian YouTube |
| URL `open.spotify.com/track` | URL asli, satu lagu |
| URL `open.spotify.com/album` | URL asli, album |
| URL `open.spotify.com/playlist` | URL asli, playlist |
| URI `spotify:track:...` | Ubah ke URL `open.spotify.com/track/...` |
| URL `open.spotify.com/intl-id/...` | Normalisasi ke `open.spotify.com/...` |
| URL `/artist`, `/episode`, `/show` Spotify | Ditolak, source tidak didukung |
| Livestream YouTube | Satu lagu; `seek` tidak tersedia |

Aturan URL:

- Parameter `?si=`, `?t=`, dan tracking lain dibuang sebelum diteruskan ke Lavalink.
- Hanya URL dengan host `youtube.com`, `www.youtube.com`, `m.youtube.com`, `music.youtube.com`, `youtu.be`, dan `open.spotify.com` yang diteruskan.
- URL lain ditolak sebelum masuk Lavalink.

## 9. Perilaku antrean dan voice

- Satu queue per guild, disimpan di memory.
- Batas queue: 500 lagu.
- Playlist/album yang lebih besar dipotong sesuai sisa slot. Pesan: `Ditambahkan 100 dari 500 lagu (queue penuh)`.
- Lagu valid tetap masuk walau sebagian gagal; jumlah gagal dilaporkan.
- Bot bergabung ke voice channel user saat `c!play` pertama.
- Kalau bot sudah di voice channel lain, `c!play` ditolak: `❌ Chize sedang di voice channel lain.`
- Kalau semua user manusia keluar, bot keluar setelah 30 detik.
- Kalau queue habis, bot keluar setelah idle 60 detik. Dua timer ini terpisah.
- `c!queue` menampilkan 10 lagu per halaman dengan tombol Prev/Next. Tombol kedaluwarsa setelah 2,5 menit.
- Race condition: `c!play` beruntun untuk guild yang sama diproses lewat antrean operasi per guild. Playlist yang masih dimuat tidak boleh tertimpa perintah berikutnya.

## 9.1 Tampilan embed dan kontrol

Embed now playing diedit di tempat, tidak kirim embed baru tiap detik.

Layout:

- Thumbnail artwork lagu.
- Judul: `🎵 Sedang Diputar`.
- Baris besar: `<judul lagu>` — `<artist>`.
- Tiga field inline: `Sumber`, `Diminta oleh`, `Durasi` (berjalan / total).
- Footer: `Posisi queue: 1/12 • Volume: 80% • Loop: off`.

Pola tiga inline field mengikuti papan skor sambung kata supaya embed memakai lebar penuh, bukan satu baris padat.

Tombol now playing:

| Baris | Tombol |
| --- | --- |
| 1 | Pause/Resume (label dinamis), Skip, Stop, Shuffle, Volume − |
| 2 | Volume +, Queue, Prev, Next, Close |

`Close` hanya menghapus pesan kontrol, bukan menghentikan audio.

Embed queue:

- Judul: `🎼 Antrean — <nama guild>`.
- 10 lagu per halaman: `1. ▶ <judul> — <artist> • <durasi> • <requester>`.
- Tombol: Prev, Next, Close.
- Select menu `music_promote` berisi 10 lagu pada halaman aktif.

Perilaku select menu queue (`music_promote`):

- Memilih lagu nomor N langsung memutarnya. Lagu sedang diputar masuk history, bukan diulang.
- Lagu pilihan dihapus dari posisi semula, jadi antrean tetap stabil tanpa duplikat.
- Embed now playing lama dihapus, embed baru dikirim. Embed queue dirender ulang dari halaman 1.
- Memilih nomor yang tidak ada di antrean ditolak.
- Operasi memakai antrean operasi per guild yang sama dengan `c!play`, supaya tidak tabrakan dengan load playlist.

## 10. Event dan error

| Kondisi | Perilaku |
| --- | --- |
| User tidak di voice channel | Prompt masuk voice, auto-hapus 2,5 detik |
| Bot di voice channel berbeda | Tolak dengan pesan jelas |
| `NO_MATCHES` | `❌ Tidak ditemukan lagu untuk <query>.`, auto-hapus 5 detik |
| `LOAD_FAILED` | `❌ Gagal memuat sumber. Coba source lain.`, auto-hapus 10 detik |
| Lavalink mati | `Music belum siap. Coba lagi sebentar.`, auto-hapus 10 detik |
| `TrackStuck` / `TrackException` | Skip otomatis + pesan singkat, auto-hapus 10 detik |
| Lavalink restart | Shoukaku resume aktif; player dipulihkan bila memungkinkan |
| Spotify credential kosong | URL Spotify ditolak jelas; YouTube tetap jalan |
| Playlist privat/Spotify editorial gagal | Pesan spesifik: `❌ Playlist Spotify ini tidak bisa dimuat dengan kredensial saat ini.` |

Pesan validasi ringan tetap 2,5 detik. Untuk `LOAD_FAILED`, Lavalink mati, dan event track error, pakai 10 detik.

## 11. Risiko dan mitigasi

### 11.1 YouTube

YouTube sumber paling rapuh. Spotify juga ikut terpengaruh karena mirror lewat YouTube.

Mitigasi dari README `youtube-source`:

- OAuth: pakai akun **burner**, bukan akun utama. Ada risiko terminasi akun.
- `poToken`: hanya berlaku untuk client `WEB` dan `WEBEMBEDDED`.
- Remote cipher via `yt-cipher`: diperlukan karena perubahan cipher makin sering.

Kebijakan update plugin:

- Versi plugin di-pin, tidak pakai tag floating.
- Update hanya setelah test 10-20 lagu Indonesia lolos.
- Simpan catatan versi yang diketahui bagus/berapa di `docs/music-ops.md` saat implementasi.

Jika OAuth dipakai, refresh token tercetak ke terminal saat alur selesai. Kriteria "tidak ada kredensial di log" harus mencakup log Docker/Lavalink, bukan hanya log bot.

### 11.2 Spotify

- Client credentials tidak bisa memuat playlist privat.
- Playlist editorial/algoritmik Spotify sering gagal sejak pembatasan API 2024. Harus diverifikasi dengan test nyata.
- `playlistLoadLimit: 6` berarti 6 halaman × 100 lagu = 600, bukan 500. `albumLoadLimit: 6` = 6 × 50 = 300. Bot tetap memaksa batas 500.
- Tambahkan `ytmsearch:` sebelum `ytsearch:` di provider; client `MUSIC` dipakai lewat prefix itu.
- Uji 10-20 lagu Indonesia sebelum memutuskan konfigurasi mirror final.

### 11.3 Keamanan input

- Allowlist host, tolak URL lain.
- Source Lavalink yang tidak dipakai dimatikan: `http`, `local`, `soundcloud`, `bandcamp`, `twitch`, `vimeo`, `nico`.
- Source plugin LavaSrc selain Spotify dimatikan.
- Jangan pernah mengirim kredensial ke Lavalink lewat identifier/query; hanya lewat environment container.

## 12. Testing

Unit test tanpa jaringan:

- Klasifikasi semua kasus URL di §8, termasuk `watch?v&list`, `mix`, `music.youtube.com`, `?si=`, `?t=`, URI Spotify, `/artist`, `/episode`, livestream.
- Klasifikasi URL langsung: YouTube dan Spotify dikenali dari URL aslinya.
- Deteksi teks biasa sebagai `ytsearch`.
- Queue: push, skip, shuffle, clear, batas 500, dan pemotongan playlist.
- Promosi lagu: memilih `C` dari `[A, B, C, D]` langsung memutar `C`, lagu `A` masuk history, sisa `[A, B, D]`; promosi dari halaman 2.
- Rendering embed now playing dan queue, termasuk label tombol dinamis dan select menu 10 opsi.
- Mapping `loadType` ke pesan user.
- Validasi konfigurasi bot dan env Lavalink.
- Perilaku antrean operasi per guild.

Integration test opsional, tidak masuk `pnpm test` default:

- Satu Lavalink node lokal.
- YouTube single + playlist.
- Spotify track + album + playlist.
- 10-20 lagu Indonesia untuk akurasi mirror.
- Verifikasi log bot dan log Lavalink tidak mengandung secret.

Kriteria terima:

- `c!play <YouTube single>` masuk voice dan audio terdengar.
- `c!play <YouTube playlist>` menambah lebih dari satu lagu.
- `c!play <Spotify album>` menambah lebih dari satu lagu.
- Playlist 600 lagu dipotong jadi 500 dengan pesan jelas.
- Di `c!queue`, memilih lagu ke-3 dari halaman 1 membuatnya menjadi lagu berikutnya; lagu lama di urutan pertama bergeser ke urutan kedua.
- Tombol Pause/Resume, Skip, Stop, Shuffle, Volume, Prev/Next, dan Close merespons sesuai label.
- Query invalid dan URL di luar allowlist ditolak.
- Tidak ada kredensial di chat atau log mana pun.

## 13. Metrik sukses

- Waktu dari `c!play` sampai audio pertama terdengar: target < 10 detik di jaringan normal.
- Rasio `loadType` sukses dari 20 sampel harian: target > 80%.
- Rasio `TrackStuck`/`TrackException`: target < 5% dari lagu yang diputar.
- Nol kredensial di log bot dan Lavalink.

## 14. Rollout

1. Uji di satu server internal sampai metrik §13 stabil.
2. Tambah server kedua untuk uji queue concurrency.
3. Baru aktifkan command di semua server.

## 15. Versi yang di-pin

| Komponen | Versi | Status |
| --- | --- | --- |
| Lavalink | 4.2.2 | Changelog menunjukkan 4.2.0 rilis pertama dengan DAVE; 4.2.2 patch terbaru |
| Docker image | 4.2.2-alpine | Verifikasi tag saat deploy |
| Shoukaku | 4.3.0 | `npm view shoukaku version` → 4.3.0; docs menyebut 4.3.0+ untuk Lavalink 4.2.0+ |
| youtube-plugin | 1.18.2 | Release page github.com/lavalink-devs/youtube-source |
| LavaSrc | 4.5.0 | Release page github.com/topi314/LavaSrc |

GitHub API kena rate limit saat pengecekan, jadi nomor LavaSrc diambil dari halaman Releases, bukan API.

## 16. Keputusan review

- Command disetujui. `c!playsp` tidak dibuat; `c!play <URL YouTube/Spotify>` langsung dipakai. Teks biasa tetap YouTube search.
- Batas queue 500 lagu. Playlist dipotong sesuai sisa slot.
- Idle disconnect 60 detik; channel kosong 30 detik.
- Docker satu mesin, port localhost, heap JVM dibatasi.
- Lirik dikeluarkan dari v1.

## 17. Fase 6 — Lirik (di luar v1)

- Pakai `LavaLyrics`, modul terpisah; butuh Lavalink 4.0.5+.
- Lirik untuk lagu yang sedang diputar, bukan pencarian bebas `c!lyrics <judul>`.
- Lirik Spotify butuh cookie `sp_dc`, kredensial sensitif baru.
- Lirik YouTube tidak butuh cookie itu.
- Perlu plugin dan testing terpisah.

## 18. Referensi

- https://github.com/lavalink-devs/lavalink/blob/master/docs/api/plugins.md
- https://github.com/lavalink-devs/lavalink/blob/master/docs/getting-started/docker.md
- https://github.com/Lavalink-Devs/Lavalink/blob/master/CHANGELOG.md
- https://github.com/lavalink-devs/youtube-source
- https://github.com/topi314/LavaSrc
- https://github.com/topi314/LavaLyrics
- https://github.com/shipgirlproject/shoukaku/blob/master/docsrc/getting-started.md
- https://github.com/shipgirlproject/shoukaku/blob/master/README.md
- https://discord-player.js.org/docs/migrating/migrating_to_v7
