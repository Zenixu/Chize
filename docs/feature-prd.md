# PRD — Fitur Alita untuk Chize

Status: draft, disetujui untuk dibangun bertahap.  
Tanggal: 2026-11-24.

## 1. Tujuan

Menambahkan fitur khas Alita ke Chize tanpa mengganggu sambung kata, KBBI, dan music yang sudah berjalan:

1. Action command dengan GIF anime.
2. Trivia tebak kata bertahap.
3. TTS sebagai teka-teki silang, bukan text-to-speech.

## 2. Non-goal

- Economy, Battleground, inventory, shop, dan level.
- Giveaway, autoresponder, welcome/goodbye, dan setprefix.
- Voice `speak` atau text-to-speech sungguhan.
- GIF NSFW.
- API arbitrer dari input user.
- Slash command.

## 3. Istilah

- **Action**: command seperti `hug`, `pat`, atau `slap` yang mengirim embed GIF ke target.
- **Trivia**: tebak kata dari pola huruf yang terbuka bertahap; jawaban diketik di chat.
- **TTS**: teka-teki silang dengan grid huruf; jawaban lewat tombol huruf atau ketikan.

## 4. Command surface

| Command | Fungsi |
| --- | --- |
| `c!hug @user` | Kirim GIF anime `hug` |
| `c!pat @user` | Kirim GIF anime `pat` |
| `c!slap @user` | Kirim GIF anime `slap` |
| `c!baka`, `c!cuddle`, `c!feed`, `c!kiss`, `c!poke`, `c!tickle` | Pola yang sama |
| `c!trivia` | Menu kategori dan jumlah ronde |
| `c!tts` | Mulai teka-teki silang |
| `c!help trivia`, `c!help tts`, `c!help action` | Bantuan tiap fitur |

Nama command action dibatasi daftar putih. Tidak ada `c!action <nama bebas>`.

## 5. Sumber data

### 5.1 GIF

Prioritas: API publik yang sudah diuji.

Kandidat utama: `https://nekos.best/api/v2/<endpoint>`.

Bukti saat penulisan PRD:

- `GET /api/v2/hug` → HTTP 200, `results[].url` berisi GIF.
- `GET /api/v2/endpoints` → mencakup `baka`, `cuddle`, `feed`, `hug`, `kiss`, `pat`, `poke`, `slap`, `tickle`.

Aturan:

- Endpoint hanya berasal dari daftar putih.
- Timeout maksimal 5 detik.
- Gagal API → balasan singkat, bukan embed rusak.
- Tidak menyimpan cookie, token, atau URL sensitif.
- Tidak ada jalur NSFW.

`waifu.pics` tidak dipakai: domain docs tidak dapat diakses saat penulisan.

### 5.2 Trivia

- Urutan sumber:
  1. API publik yang stabil dan punya daftar kata sesuai kategori.
  2. File lokal di `data/trivia/` bila API tidak tersedia atau hasilnya tidak sesuai.

Implementasi saat ini memakai file lokal karena tidak ada API publik yang stabil untuk ketiga kategori. `random` mengambil dari salah satu kategori di atas secara acak.

Dataset lokal minimal:

```text
data/trivia/cities.json
data/trivia/fruits.json
data/trivia/objects.json
```

### 5.3 TTS

Belum diputuskan. Butuh sumber daftar kata dan format grid. Tidak boleh scrape HTML sembarangan.

## 6. Perilaku action

1. User mengirim `c!hug @user`.
2. Bot memetakan `hug` ke endpoint yang diizinkan.
3. Bot memanggil API dengan timeout.
4. Bot membalas dengan embed berisi GIF dan menyebut user target.
5. GIF berubah tiap pemakaian sesuai hasil API.

Validasi:

- Target wajib user lain; diri sendiri dan bot ditolak.
- Balasan error bersifat sementara dan tidak membocorkan URL internal.

## 7. Perilaku trivia

### 7.1 Menu awal

`c!trivia` menampilkan dua select menu:

- Kategori: Kota / Buah / Benda / Hewan / Random.
- Ronde: 3 / 5 / 7.

### 7.2 Soal

- Satu kata per soal.
- Jawaban diketik di chat oleh siapa pun yang ikut.
- Huruf awal yang terbuka dipilih secara acak, bukan selalu depan atau belakang.
- Jumlah huruf terbuka di awal:

| Panjang kata | Huruf terbuka |
| --- | --- |
| ≤5 | 1 |
| 6–7 | 2 |
| >7 | 3 |

- Tiap 15 detik, satu huruf tersembunyi lagi dibuka secara acak.
- Batas waktu total: 45 detik.
- Habis waktu → soal berikutnya.
- Kata yang sama tidak dipakai ulang dalam satu sesi.

### 7.3 Skor

| Waktu | Poin |
| --- | --- |
| 0–15 detik | 15 |
| >15–30 detik | 10 |
| >30–45 detik | 5 |

- Jawaban benar pertama yang masuk akan mengunci soal.
- Jawaban dibandingkan setelah normalisasi: huruf kecil, trim spasi, dan hilangkan aksen.
- Untuk kata berspasi, nama penuh atau salah satu bagian nama diterima.
- Skor akhir diumumkan bersama ranking.

## 8. Perilaku TTS

- `c!tts` memulai teka-teki silang.
- Pemain memilih huruf lewat tombol atau mengetik jawaban.
- Jawaban benar mengisi grid.
- Tiap ronde punya batas waktu.
- Jumlah ronde dan format grid akan ditetapkan setelah sumber data diputuskan.

## 9. Arsitektur folder (berlaku)

Struktur ini adalah aturan permanen proyek, bukan usulan. Ringkasan kanonik juga ada di `AGENTS.md` di root; bila keduanya berbeda, PRD ini yang dipakai sebagai kontrak.

```text
index.js                         routing Discord dan bootstrap saja
src/
  config.js                      konstanta aplikasi
  menu.js                        menu/help Discord
  kbbi.js                        lookup KBBI
  actions/                       handlers dan klien action
  games/                         satu modul per game
  music/                         queue, router, provider, embed, handler music
scripts/                         tugas maintenance manual
  refresh-kbbi.js
  refresh-tebak-karakter.js
data/
  trivia/                        katalog JSON per kategori
  tebak-karakter/                snapshot karakter dari AniList
  words.json                     kamus kata Indonesia
  words.en.json                  kamus kata Inggris
test/                            satu file test per modul/fitur
  <nama-modul>.test.js
docs/                            PRD, arsitektur, dan panduan fitur
lavalink/                        konfigurasi layanan Lavalink
lavalink-plugins/                plugin binary Lavalink lokal
```

Aturan folder:

- Pertahankan folder domain di `src/actions`, `src/games`, dan `src/music`; jangan pindahkan implementasi domain ke `index.js`.
- Fitur baru masuk folder domain terdekat. Subfolder baru hanya bila ada beberapa modul yang saling terkait.
- Data runtime dan snapshot hanya di `data/<domain>/`; jangan taruh JSON katalog di `src/`, `scripts/`, atau root.
- Script maintenance di `scripts/`. Script yang mengakses jaringan bersifat manual, punya timeout, validasi host dan schema, serta tidak dijalankan test.
- Unit test di `test/`, sejajar nama modul: `src/games/foo.js` → `test/foo.test.js`. Test tidak mengakses jaringan secara default.
- Dokumentasi fitur dan keputusan di `docs/`. PRD yang disetujui adalah kontrak perilaku dan wajib diperbarui bersama implementasi.
- File root hanya untuk bootstrap, konfigurasi package/tool, Docker, dan entrypoint. Tidak ada file kode domain baru di root.
- Tidak ada duplikat helper, konfigurasi, data, atau dokumentasi. Cari implementasi dan caller yang ada sebelum menambah file.
- File data hasil generate mencatat sumber, cara refresh, schema minimum, dan aturan fallback di PRD terkait.
- Jangan memindahkan file atau mengganti nama folder massal tanpa alasan fitur. Pertahankan import dan public interface, lalu perbarui semua caller dan test dalam perubahan yang sama.
- Tidak ada file sementara di root. Pakai `tmp/` untuk scratch.

## 10. Keamanan

- `.env`, token, cookie, dan kredensial tidak boleh masuk kode, log, embed, atau test.
- `.gitignore` mempertahankan `.env`, `node_modules/`, `lavalink-plugins/`, dan `lavalink/youtube-cookies.txt`.
- Semua URL API berasal dari konstanta atau daftar putih.
- Input user tidak disisipkan ke URL API bebas.
- Semua request eksternal punya timeout.
- Tidak ada `eval`, `exec`, atau shell dari input Discord.
- Tidak ada scraping HTML sebagai fallback tanpa keputusan terpisah.
- Log hanya mencatat nama command, status, dan durasi — bukan isi pesan privat.
- Interaksi lama ditolak dengan balasan singkat.
- Command yang tidak dikenal jangan dijawab terlalu panjang.

## 11. Testing

Unit test tanpa jaringan:

- Action: endpoint valid dan invalid, timeout, balasan error.
- Trivia: normalisasi jawaban, jumlah huruf awal, urutan pembukaan huruf, skor per tahap, timeout, ronde.
- TTS: normalisasi jawaban, validasi huruf,state grid, ronde.
- Routing: semua command baru tidak menimpa `checkWord`.

Integration test opsional:

- Satu request nyata ke nekos.best.
- Tidak boleh dijalankan otomatis di `pnpm test`.

## 12. Rollout

1. **Fase A — Action.** Buat `src/actions/`, uji endpoint nekos.best, tambah help.
2. **Fase B — Trivia.** Dataset dan state per guild, menu, timer, skor.
3. **Fase C — TTS.** Format grid dan state ronde.
4. **Fase D — Cleanup.** Router terpusat hanya bila `index.js` sudah sulit dibaca.

## 13. Keputusan terbuka

- Target action tanpa mention: pakai pengirim atau minta target?
- Format grid TTS dan sumber katanya.
- API kota/buah/benda/hewan yang benar-benar stabil.
- Lisensi penggunaan GIF dari nekos.best.
