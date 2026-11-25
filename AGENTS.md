# Chize — aturan struktur dan perubahan

Aturan permanen untuk perubahan selanjutnya di repo ini. Ikuti struktur yang sudah ada; jangan membuat lapisan baru tanpa kebutuhan fitur.

## Struktur kanonis

```text
index.js                         routing Discord dan bootstrap saja
src/
  config.js                      konstanta aplikasi
  menu.js                        menu/help Discord
  kbbi.js                        lookup KBBI
  actions/                       handlers dan klien action
  games/                         satu modul per game
  music/                         queue, router, provider, embed, handler music
scripts/                         tugas maintenance yang dijalankan manual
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

## Aturan folder dan file

- Pertahankan folder domain di `src/actions`, `src/games`, dan `src/music`; jangan campur implementasi domain ke `index.js`.
- Setiap fitur baru masuk ke folder domain terdekat. Buat subfolder hanya bila domain memiliki beberapa modul yang memang saling terkait.
- Letakkan data runtime dan snapshot hanya di `data/<domain>/`; jangan taruh JSON katalog di `src/`, `scripts/`, atau root.
- Letakkan script maintenance di `scripts/`. Script yang mengakses jaringan harus eksplisit/manual, punya timeout, validasi host dan schema, serta tidak dijalankan oleh test.
- Letakkan unit test di `test/`, sejajar nama modul: `src/games/foo.js` → `test/foo.test.js`. Test tidak mengakses jaringan secara default.
- Dokumentasi fitur dan keputusan masuk `docs/`; PRD yang disetujui menjadi kontrak perilaku dan wajib diperbarui bersama perubahan implementasi.
- File root hanya untuk bootstrap, package/tool config, Docker, dan dokumentasi entrypoint. Jangan menambah file kode domain baru di root.
- Jangan membuat duplikat helper, konfigurasi, data, atau dokumentasi. Cari implementasi serupa dan caller sebelum menambah file.
- File data hasil generate harus punya sumber, cara refresh, schema minimum, dan aturan fallback yang tercatat di PRD.
- Jangan mindahkan file atau mengganti nama folder secara massal tanpa alasan fitur; pertahankan import dan public interface, lalu perbarui semua caller dan test dalam perubahan yang sama.

## Validasi dan keselamatan

- Sebelum mengubah modul, periksa caller, test, konfigurasi, exports, dan efek ke data yang ada.
- Pertahankan `.env`, `node_modules/`, `lavalink-plugins/`, dan `lavalink/youtube-cookies.txt` di `.gitignore`.
- Jangan commit `.env`, cookie, token, atau kredensial. Tinjau `git status` dan `git diff --cached` sebelum push.
- Jalankan `node --check` pada JS yang berubah dan `pnpm test` sebelum menyatakan selesai.
- Push hanya perubahan yang diminta ke branch `main`; jangan force-push.
