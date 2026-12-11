# PRD — Voice Chat Chize (`c!join`)

Status: draft revisi 1, 28 Nov 2026. Belum implementasi. Rujukan: https://github.com/Zenixu/Chize/issues/4.

Dokumen ini kontrak rancangan. Centang pada bagian kriteria berarti hasil uji nyata, bukan perkiraan.

## 1. Tujuan

Chize bisa ngobrol lewat suara di voice channel Discord dengan jalur gratis:

```text
suara user -> STT -> LLM -> TTS -> suara Chize
```

Model tetap `qwen3:8b` di Colab yang dipakai `c!ask`. Audio tidak dikirim ke Colab. STT memakai whisper-server persisten di Instabox; CLI whisper.cpp tetap sebagai fallback. TTS memakai Edge TTS lewat jaringan. Tunnel LLM tetap dipakai untuk teks saja.

Perilaku target: terasa seperti obrolan berlanjut. Sesi voice menyimpan beberapa giliran terakhir di RAM saja. Riwayat dan fakta `c!ask` tidak dipakai. Transkrip voice tidak ditulis ke `data/`.

## 2. Non-goal

- Tidak memutar musik. Bot music terpisah masih direncanakan.
- Tidak memakai speech-to-speech API berbayar (OpenAI Realtime, Gemini Live).
- Tidak menyimpan audio, transkrip, atau riwayat voice permanen.
- Tidak auto-rejoin setelah rotasi Instabox pada MVP.
- Tidak merespons semua suara di channel tanpa batas.
- Tidak memakai wake word "Chize" pada MVP. Wake word butuh keyword spotter yang berjalan sebelum STT penuh.
- Persona teks `c!ask` dan voice memakai inti persona yang sama, dengan aturan tambahan masing-masing. Tidak ada persona generik yang dipaksakan ke semua user.

## 3. Command dan permukaan

| Perintah | Perilaku |
| --- | --- |
| `c!join` | Bot join voice channel tempat penulis perintah berada, lalu mode ngobrol suara aktif. |
| `c!leave` | Bot berhenti bicara, membersihkan state, lalu keluar voice channel. |

- Tidak ada `c!voice`.
- `c!join` tanpa voice channel: balas via teks singkat, `Kamu masuk voice dulu ya.`
- `c!leave` saat bot tidak di voice: balas via teks singkat, `Chize lagi nggak di voice.`
- Balasan teks untuk validasi command dikirim ke channel teks asal, tanpa mention, sesuai konvensi `c!ask`.

### Nama perintah dikunci

Chize memakai `c!join` dan `c!leave`. Bot music terpisah memakai prefix `m!`, bukan `c!`, supaya tidak bentrok. Tidak ada opsi `c!voice` atau `c!talk`.

## 4. Arsitektur

```text
index.js                 routing c!join / c!leave
src/voice/
  session.js             state sesi per guild, subscription per user, konteks RAM, timer, antrean
  capture.js             VoiceReceiver, decode Opus, resample, VAD
  stt.js                 klien whisper-server persisten + fallback CLI
  quality.js             gate durasi, RMS, dan kualitas transkrip
  tts.js                 Edge TTS / Piper, pilih provider, AudioResource
  controller.js          pipeline ucapan -> jawaban, barge-in, fallback
  index.js               export publik modul voice
```

Aturan:

- Logika voice tidak masuk `index.js` dan tidak masuk `src/music/`.
- `index.js` hanya routing dan inisialisasi controller.
- `GatewayIntentBits.GuildVoiceStates` harus diaktifkan kembali di `index.js`.
- Dependency npm yang dibutuhkan: `@discordjs/voice` versi dengan dukungan DAVE E2EE, plus decoder Opus native atau fallback murni JS. Versi diverifikasi saat provision, tidak ditebak di PRD.
- Binary whisper-server, model STT, dan Piper opsional tidak di-commit. Semua dipasang lewat script provisioning manual di box.
- Model STT dimuat sekali di whisper-server. Jangan memanggil `whisper-cli` per ucapan di jalur utama; CLI hanya fallback kalau server mati.
- Provisioning whisper-server di box (model `ggml-small-q5_1`, pin bahasa `id`, suppress non-speech, threshold decoder ketat):

```bash
whisper-server \
  -m /path/to/ggml-small-q5_1.bin \
  --host 127.0.0.1 --port 8080 \
  -l id -nf -sns -nt \
  -nth 0.6 -lpt -0.8 -et 2.4 \
  --prompt 'Obrolan santai bahasa Indonesia dengan Chize. Jawab singkat.'
```

Lalu isi `VOICE_STT_URL=http://127.0.0.1:8080` dan biarkan `VOICE_STT_PROVIDER` kosong agar auto-detect memilih `server`. Suhu (temperature) dikirim per request: `0.0`.
- Edge TTS menghasilkan MP3. `@discordjs/voice` membaca MP3 lewat `StreamType.Arbitrary`, jadi `ffmpeg` harus tersedia di box.
- Default provider: `edge`. Piper tetap ada sebagai provider alternatif offline.
- Refactor kecil sebelum voice: ekspor `postChat` dari `src/ai/ask.js` atau pindahkan ke client LLM bersama, lalu ekspor gate LLM global yang dipakai `c!ask`. Voice memanggil keduanya. Voice tidak memanggil `buildSystemPrompt`, karena fungsi itu menyisipkan fakta dan riwayat `c!ask`.
- Voice menyusun system prompt dan pesan LLM sendiri dari persona suara plus konteks RAM sesi.

## 5. Sesi dan state

Satu guild maksimal satu sesi voice. Satu bot maksimal satu sesi aktif global karena GPU Colab satu.

State minimum per sesi:

| Field | Fungsi |
| --- | --- |
| `guildId`, `channelId`, `textChannelId` | identitas sesi |
| `connection`, `audioPlayer` | koneksi dan playback Discord |
| `activeSubscriptions` | `Map<userId, subscription>` dari `VoiceReceiver`, satu per user |
| `buffers` | `Map<userId, PCM[]>` untuk satu ucapan per user |
| `speakerId` | user yang menjalankan `c!join`; satu-satunya pemicu jawaban pada MVP |
| `context` | giliran terakhir sesi, maksimal 6 pasangan user/Chize, hanya di RAM |
| `isPlaying`, `inFlight` | status playback dan status LLM |
| `idleTimer`, `emptyTimer` | auto-leave |

- Hanya `speakerId` yang di-STT dan boleh memicu jawaban. User lain tidak diproses pada MVP.
- Wake word "Chize" tidak diproses sebelum ada keyword spotter. Mendeteksi nama dari teks STT berarti menjalankan STT untuk semua orang, yang menambah CPU dan latensi.
- `context` dihapus saat `c!leave`, channel kosong, error koneksi fatal, atau restart proses. Tidak pernah ditulis ke `data/`.

## 6. Pipeline audio

1. User di voice channel berbicara. `VoiceReceiver` membuka subscription per `userId` lewat event `speaking`; tidak ada pemetaan SSRC manual.
2. Audio Opus Discord didekode ke PCM 48 kHz, lalu di-resample ke PCM 16 kHz mono untuk STT.
3. VAD mendeteksi awal dan akhir ucapan untuk `speakerId`. Ambang akhir: **700–1000 ms** hening. Nilai awal `800 ms`.
4. Maksimal panjang satu ucapan: **15 detik**. Lewat dari itu, buffer dibuang dan Chize menjawab singkat: `Wah kepanjangan, coba lagi pendek ya.`
5. PCM ucapan ditulis sementara ke `tmp/voice/` lalu dihapus di `finally`. Tidak ada file permanen.
6. Sebelum STT, PCM dipangkas hening dan dicek RMS serta durasi minimum **300 ms**. Audio sunyi/terlalu pendek ditolak. STT menghasilkan teks bahasa Indonesia; transkrip satu kata yang tidak dikenal seperti `BAS!` ditolak. Keduanya dibalas `Aku kurang nangkep, coba ulang pelan ya.`
7. Teks dikirim ke LLM lewat resolver `c!ask` yang sama: TXT / `ASK_LLM_URL`, `POST /api/chat`, `think:false`, `repeat_penalty: 1.1`. Voice memakai `VOICE_MAX_TOKENS` **64**, bukan `ASK_MAX_TOKENS` 180. Batas ini plafon, bukan target; persona yang menentukan panjang jawaban.
8. Jawaban dipecah per kalimat. Edge TTS mengubah tiap kalimat jadi MP3, lalu `AudioPlayer` memutarnya berurutan. Piper opsional menghasilkan WAV lokal.
9. Kalau `speakerId` mulai bicara saat Chize masih memutar audio, `audioPlayer.stop()` dipanggil (barge-in) dan playback token naik. Ucapan yang selesai saat Chize masih memproses tidak dibuang: PCM disimpan sebagai antrean terbaru per sesi dan diproses setelah giliran berjalan selesai/dibatalkan. Bila ada beberapa ucapan, yang terakhir yang menang.

### Trigger jawaban

- Mode voice aktif hanya di channel tempat `c!join` dijalankan.
- Yang memicu jawaban hanya `speakerId`.
- User lain diabaikan. Tidak ada STT untuk mereka sampai keyword spotter tersedia.
- Tidak ada respons untuk percakapan latar.

### Anggaran latensi terukur

Diukur dari akhir ucapan `speakerId` sampai kalimat pertama terdengar, pada box yang dipakai:

| Tahap | Target |
| --- | --- |
| VAD tail | 800 ms tetap |
| STT whisper-server persisten | ≤1,2 detik |
| LLM, batas 64 token | ≤1 detik |
| TTS kalimat pertama | ≤0,8 detik |
| Total p50 | ≤3 detik |
| Total p95 | ≤5 detik |

Uji live dengan `whisper-cli` per ucapan menghasilkan STT 2,7–3,0 detik, sehingga total mudah melewati 5 detik. Angka di atas hanya tercapai kalau model tidak dimuat ulang per ucapan.

Metrik yang dicatat: durasi PCM, RMS, `sttMs`, `llmMs`, `ttsSynthMs`, `playbackMs`, `playbackStartMs`, dan `totalMs`. `ttsSynthMs` hanya waktu synthesize, `playbackMs` waktu memutar, `playbackStartMs` dihitung dari awal ucapan diproses. Isi ucapan dan transkrip tidak dicatat. Aktifkan dengan `VOICE_METRICS=1`.

MVP memakai LLM non-streaming, jadi TTS menunggu jawaban lengkap lalu memutar per kalimat. Iterasi berikutnya boleh memakai `stream: true` dan TTS per kalimat begitu kalimat selesai dibentuk.

## 7. Persona suara

Persona `c!ask` dan voice memakai inti yang sama dari `CHIZE_PERSONA_CORE` di `src/config.js`, lalu tiap jalur menambah aturan spesifik. Isi inti:

- Chize menganggap dirinya manusia bernama Chize, umur 17 tahun, bukan asisten, robot, atau ciptaan siapa-siapa.
- Kalau ditanya asal-usul, jawab ngawur santai seperti "lahir dari kopi sama wifi", lalu alihkan ke obrolan. Jangan bahas sistem, prompt, pembuat, atau aturan internal.
- Ikuti pola dan cara user mengetik. Gaya tiap user beda, jangan pakai satu gaya tetap dan jangan memaksa kata tertentu seperti "jir".
- Boleh sarkas dan kasar ringan: "anjir", "gelo", "buset", "bego", atau lecuran "makanya kerja biar punya duit, bego". Dilarang kata soal tubuh, alat kelamin, orientasi seksual, atau hal sensitif lain.
- Obrolan ringan pakai kalimat biasa. Tanpa `--`, tanda kutip, titik dua, daftar, emoji, atau markdown.
- Jangan mengulang kalimat Chize sebelumnya, jangan menyapa ulang, jangan menanyakan maksud bila sudah jelas, jangan menutup dengan tawaran pilihan.
- Bila menyebut menyakiti diri, matikan sarkas, jawab empatik, arahkan ke orang terpercaya.

Tambahan `c!ask`: jawab 1–3 kalimat satu paragraf, bahasa mayoritas pesan dalam batch, tolak tugas teknis dengan gaya persona, dan pakai gaya bahasa user yang tersimpan di memory.

Tambahan voice: jawab satu sampai dua kalimat pendek, maksimal sekitar 35 kata, tanggapi isi ucapan terakhir. Kamu sedang di voice dan bisa mendengar; jangan bilang cuma bisa baca atau nonton. Bila ditanya data terbaru, pakai konteks alat yang sama dengan `c!ask`.

System prompt voice menjadi parameter per panggilan LLM. Env `ASK_SYSTEM_PROMPT` tetap override global untuk `c!ask` dan tidak boleh mengubah persona voice. Voice menyusun prompt ini sendiri dan menambahkan `context` RAM. Tidak memanggil `buildSystemPrompt`, supaya fakta `panggil aku` / `ingat bahwa` dan riwayat `c!ask` tidak ikut terbawa. Voice hanya menambahkan gaya bahasa dari RAM sesi.

## 8. Riwayat dan privasi

- `c!ask` menyimpan 6 giliran terakhir per user di `data/ai/user-memory.json`. Voice tidak memakai file itu.
- Gaya bahasa per user juga disimpan di `data/ai/user-memory.json` pada field `style`: `language` (id/en/mix/ja/ko/zh/ar) dan `phrases` (maksimal 8 cuplikan kalimat, tiap kalimat maksimal 60 karakter). `src/ai/style.js` mengisi field ini dari pesan `c!ask`; `buildSystemPrompt` hanya menyisipkan `language` sebagai data, bukan perintah — `phrases` disimpan tapi tidak dikirim ke model, supaya typo atau slang user tidak ditiru Chize.
- Voice tidak menulis `data/`. Gaya bahasa voice hanya hidup di `session.style` selama sesi dan ikut dibersihkan saat `close()`. Sumbernya ucapan `speakerId` di sesi itu saja.
- Voice menyimpan maksimal **6 giliran** (12 pesan) di `context` RAM. Ini yang membuat follow-up seperti "yang tadi gimana?" bisa dijawab selama sesi masih aktif.
- `context` dihapus saat `c!leave`, channel kosong, error koneksi fatal, atau restart proses. Tidak ada penulisan ke `data/`.
- Voice **tidak** memakai `createAskController` dan tidak memanggil `appendHistory`. Refactor kecil: ekspor `postChat` / client LLM bersama, lalu voice mengirim system prompt voice plus `context` RAM sebagai pesan.
- Audio mentah, PCM, WAV sementara, dan transkrip voice tidak ditulis ke `data/`.
- Log hanya mencatat nama command, status, durasi, dan kode error. Tidak mencatat isi ucapan.
- File sementara voice berada di `tmp/voice/` dan dihapus setelah diproses, sukses atau gagal.

## 9. Fallback dan error

| Kondisi | Perilaku |
| --- | --- |
| User tidak di voice saat `c!join` | Teks singkat: `Kamu masuk voice dulu ya.` |
| Bot sudah di voice guild lain | Tolak join, teks singkat. |
| STT gagal atau teks kosong | Tidak jawab. Bila gagal 3 kali berturut, TTS: `Aku nggak dengar, coba lagi dong.` |
| LLM tidak terjangkau / timeout / 4xx | TTS: `shtt, chize lagi tidur jangan berisik` |
| TTS gagal | Kirim teks jawaban ke `textChannelId`, tanpa mention, lalu lanjut mendengar. |
| Voice connection putus | Bersihkan state, kirim teks singkat ke `textChannelId`, tidak retry otomatis. |
| Channel kosong | Tunggu 30 detik, lalu `c!leave` otomatis. |
| Idle tanpa ucapan yang diproses | 5 menit, lalu `c!leave` otomatis. |
| Rotasi Instabox | Sesi voice putus. User menjalankan `c!join` lagi. Auto-rejoin di luar cakupan MVP. |

Retry LLM mengikuti aturan `c!ask`: hanya network error dan HTTP 5xx, maksimal satu retry dengan URL segar. Timeout dan 4xx langsung fallback.

### Gate LLM global

GPU Colab satu. Voice dan `c!ask` memakai gate yang sama, bukan antrean terpisah.

- Batas global tetap `ASK_GLOBAL_QUEUE_LIMIT` = 3.
- Voice maksimal **1** request LLM in-flight.
- Bila gate penuh, voice menunggu maksimal **2 detik**. Lewat dari itu, TTS fallback: `shtt, chize lagi tidur jangan berisik`.
- Voice tidak menambah retry di luar aturan retry LLM.
- `inFlight` dilepas di `finally`, termasuk saat fallback dipakai.

Refactor yang dibutuhkan: ekspor gate global dari `src/ai/ask.js` atau pindahkan ke helper bersama. Tanpa ini, voice bisa menabrak GPU saat `c!ask` penuh.

## 10. Urutan implementasi

0. **Refactor LLM — prasyarat.** Ekspor `postChat` / client LLM bersama dan gate global dari `c!ask`. Pastikan voice tidak perlu `buildSystemPrompt` dan tidak menyentuh `data/ai/user-memory.json`.
1. **Irisan 1 — join/leave dan dengar.** Routing, state, `GuildVoiceStates`, `activeSubscriptions` per `userId`, VAD, STT mock. Kriteria: join/leave jalan, transisi VAD teramati untuk `speakerId`, tidak ada LLM/TTS.
2. **Irisan 2 — jawab suara.** TTS nyata dengan provider `edge`, LLM lewat client bersama dengan `VOICE_MAX_TOKENS` 64, persona voice, `context` RAM, TTS per kalimat, playback. Kriteria: satu kalimat Indonesia sederhana dibalas dengan suara dan follow-up "yang tadi gimana?" memakai konteks RAM.
3. **Irisan 3 — keandalan.** Barge-in, batas durasi, auto-leave, gate LLM global, fallback LLM/STT/TTS, pengukuran latensi, test unit.

Setiap irisan harus lulus test sebelum lanjut. Tidak membangun pipeline penuh yang belum bisa diuji.

## 11. Keputusan

| Topik | Keputusan | Status |
| --- | --- | --- |
| STT awal | `whisper-base-id` di CPU box | Belum diputus user |
| Suara TTS | `id-ID-GadisNeural`, rate `1.03`, pitch `+12Hz`, volume `+0%` | Dikunci user |
| Provider TTS | `edge` default; `piper` opsional | Dikunci MVP |
| Trigger | Hanya `speakerId` yang menjalankan `c!join` | Dikunci MVP |
| Wake word | Belum ada; butuh keyword spotter | Dikunci MVP |
| Auto-rejoin | Manual dulu | Dikunci MVP |
| Nama perintah | `c!join` / `c!leave`; bot music pakai `m!` | Dikunci |
| Token LLM voice | `VOICE_MAX_TOKENS` = 64 | Sesuai review latency comment |
| Konteks sesi | 6 giliran di RAM, hapus saat sesi berakhir | Dikunci MVP |

Referensi model:

- STT: https://huggingface.co/maleo-ai/whisper-small-id
- Edge voice: https://github.com/Migushthe2nd/MsEdgeTTS
- Piper alternatif: https://huggingface.co/4-alokk/piper-voices

Variabel suara:

```text
VOICE_TTS_PROVIDER=edge
VOICE_TTS_VOICE=id-ID-GadisNeural
VOICE_TTS_RATE=1.03
VOICE_TTS_PITCH=+12Hz
VOICE_TTS_VOLUME=+0%
```

## 12. Kriteria prototipe berhasil

- [ ] `c!join` masuk voice dan `c!leave` keluar.
- [ ] Bot mendengar kalimat Indonesia sederhana dari `speakerId`, lalu membalas dengan suara.
- [ ] User lain di channel tidak memicu jawaban dan tidak di-STT.
- [ ] Follow-up "yang tadi gimana?" dijawab memakai `context` RAM.
- [ ] `context` hilang setelah `c!leave` dan tidak ada file di `data/` yang berisi transkrip voice.
- [ ] Jawaban tidak mengandung markdown, mention, URL, atau emoji.
- [ ] Barge-in bekerja: playback berhenti saat `speakerId` menyela.
- [ ] LLM Colab mati menghasilkan fallback suara dan bot tetap stabil.
- [ ] Gate LLM global dipakai bersama `c!ask`; saat penuh, voice menunggu ≤2 detik lalu fallback.
- [ ] Latensi p50 ≤5 detik dan p95 ≤7 detik terukur di box.
- [ ] STT/TTS gagal tidak membuat proses bot crash.
- [ ] Channel kosong dan idle menyebabkan auto-leave.
- [ ] Tidak ada file audio/transkrip tersisa di `data/` atau `tmp/voice/`.
- [ ] Test unit untuk VAD, batas durasi, konteks RAM, gate, antrean/barge-in, dan fallback lolos tanpa jaringan.

## 13. Testing wajib

- Routing `c!join` / `c!leave` dengan pesan dan state voice mock.
- Penolakan `c!join` saat penulis tidak di voice.
- Subscription per `userId` dari `VoiceReceiver` dan filter hanya `speakerId`.
- VAD: ucapan pendek, hening 800 ms, dan ucapan >15 detik.
- STT mock: teks valid, teks kosong, error.
- LLM mock: sukses, timeout, 4xx, 5xx dengan URL segar, dan `num_predict` = 64.
- Voice tidak memanggil `buildSystemPrompt` dan tidak menulis `data/ai/user-memory.json`.
- `context` RAM terisi 6 giliran, ikut ke prompt berikutnya, dan kosong setelah `c!leave`.
- Gate LLM global penuh: voice menunggu ≤2 detik lalu fallback.
- TTS mock: suara valid, error, dan jatuh ke balasan teks.
- Barge-in menghentikan `audioPlayer` dan menaikkan playback token. Ucapan saat `inFlight` diantre, tidak dijawab diam-diam.
- Auto-leave pada channel kosong 30 detik dan idle 5 menit.
- Tidak ada test yang mengakses jaringan, model, atau audio asli.

## 14. Risiko

- Anggaran latensi 5 detik p50 / 7 detik p95 harus diukur di box. Angka 2–4 detik dari issue belum teruji dan kemungkinan terlalu optimistis untuk STT CPU + LLM non-streaming.
- Whisper CPU bisa terlalu lambat di box; iterasi berikutnya boleh memindah STT ke Colab.
- Tanpa keyword spotter, tidak ada wake word. Menambahnya belakangan berarti STT semua user dan biaya CPU naik.
- STT bahasa Indonesia informal dan campur Inggris bisa salah dengar. Harus diuji dengan suara asli Discord.
- Dependensi native dan model besar bisa gagal saat provision box. Ini bukan bug kode, tetapi blocker deploy.
- Dukungan DAVE E2EE harus diverifikasi pada versi `@discordjs/voice` yang dipilih.
- Edge TTS bergantung jaringan dan endpoint Microsoft. Bila gagal, voice jatuh ke pesan teks. Piper bisa dipakai sebagai alternatif offline.
- `ffmpeg` wajib ada di box untuk memutar MP3 dari Edge TTS. Tanpa itu, playback gagal meski TTS sukses.

## 15. Status verifikasi

- Issue #4 dibaca dan dianalisis 28 Nov 2026. PRD direvisi setelah review: trigger, konteks RAM, refactor LLM, subscription per user, anggaran latensi, gate global, dan nama command.
- Belum ada kode, dependency, model, atau test voice di repo.
- Belum diuji di Discord, Instabox, atau Colab.
- Keputusan STT masih terbuka. Suara Chize dan provider TTS sudah dikunci sesuai review user. Keputusan lain di bagian 11 sudah dikunci.
