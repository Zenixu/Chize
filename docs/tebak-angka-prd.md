# PRD — Tebak Angka (`c!ta`)

Status: diimplementasikan 26 Nov 2026. Belum dicoba lewat UI Discord. PRD ini kontrak perilaku.

## Tujuan

Game tebak angka dua pemain. Angka rahasia dipilih bot; pemain bergiliran menebak. Tiap tebakan salah menyempitkan rentang, supaya permainan berlangsung lebih lama dari tebak angka 1–100 biasa.

## Command dan aturan main

- `c!ta` — buat lobby di channel tempat command dikirim.
- Lobby: select mode `normal` / `hard`, tombol `Join`, `Leave`, `▶ Mulai`, `✖ Batal`.
- Mode `normal`: angka 1–100. Mode `hard`: angka 1–200. Default `normal`.
- Maksimal 2 pemain. Host masuk otomatis; pemain kedua lewat tombol `Join`. Game boleh dimulai dengan satu pemain.
- Hanya host yang bisa mengubah mode, memulai, dan membatalkan. Host yang `Leave` membatalkan lobby.
- Giliran bergantian. Tebakan dari pemain yang bukan giliran ditolak, tidak mengubah rentang.
- Pemain menjawab dengan angka bulat di channel yang sama. Angka di luar rentang ditolak.
- Tebakan lebih kecil dari jawaban → batas bawah naik. Tebakan lebih besar → batas atas turun.
- Tebakan benar mengakhiri game dan menampilkan pemenang plus jumlah tebakan.
- Tidak ada timer ronde. `c!ta stop` menghentikan game atau lobby; host kapan saja, orang lain hanya saat lobby basi ≥2 menit.
- Satu lobby/game aktif per guild.

## Perapian alur

- Kirim embed baru tiap tebakan, lalu hapus embed lama. Tidak ada flag `(edited)` dan chat tidak menumpuk riwayat.
- Pesan lobby dihapus saat game mulai, batal, atau dihentikan, supaya tidak menyisakan embed berflag `(edited)`.
- Balasan validasi (angka di luar rentang, salah giliran) dihapus otomatis setelah 2,5 detik, supaya chat tidak penuh pesan error.
- Setelah menang, embed tidak lagi menampilkan field Giliran; footer berubah jadi "Game selesai".
- Angka yang sudah salah selalu keluar dari rentang, jadi tidak perlu daftar tebakan terpisah.

## Keputusan desain

- Angka dibuat dengan `crypto.randomInt(min, maxExclusive)` di memori; tidak ada state persistence.
- Tidak ada data katalog, audio, API eksternal, atau dependency baru.
- Pesan status diedit tiap tebakan; pesan lobby dinonaktifkan saat game mulai.
- `allowedMentions: { parse: [] }` pada embed game supaya mention tidak men ping semua orang.
- Generator acak bisa diganti lewat argumen `handleInteraction` untuk test deterministik.

## Perubahan menu terkait

- `c!menu` memuat `c!ta`, `c!kbbi`, `c!information`, dan `c!update`.
- `c!help` tidak menampilkan KBBI lagi; KBBI hanya di menu.
- `c!information` berisi deskripsi Chize sebagai bot obrolan dan mini games plus kontak pembuat: Instagram `@aruthtale`, Discord `@zennrch`, TikTok `@aruthtale`.
- `c!update` (alias `c!infoupdate`) menampilkan catatan pembaruan statis dari `src/menu.js`.

## Struktur yang dipakai

```text
src/games/tebakAngka.js       state, lobby, giliran, dan handler
index.js                      routing c!ta, c!ta stop, dan interaksi ta_*
test/tebak-angka.test.js      unit test tanpa jaringan
docs/tebak-angka-prd.md       kontrak ini
src/menu.js                   command menu, information, dan update
test/menu.test.js             test menu dan command informasi
```

## Testing wajib

- Lobby memuat mode, join, start, cancel; default `normal`.
- Join maksimal dua pemain; mode dan start host-only.
- Mode `hard` memakai batas 200; angka rahasia deterministik saat test.
- Tebakan menyempitkan rentang, bergiliran, menolak pemain di luar giliran, dan mengakhiri game saat benar.
- Stop hanya host, kecuali lobby basi.
- Menu tidak menampilkan KBBI di help; menu menampilkan KBBI, `c!ta`, `c!information`, dan `c!update`.

## Risiko terbuka

- State in-memory hilang saat bot restart.
- Angka bisa ditebak dengan binary search; mode `hard` memperpanjang permainan tapi tidak menghilangkan strategi itu.
- Belum ada verifikasi tampilan lobby dan tombol di Discord live.

## Status verifikasi

- `node --check` untuk `src/games/tebakAngka.js`, `src/menu.js`, `index.js`, dan test terkait lolos.
- `pnpm test` 110/110 lulus pada 26 Nov 2026.
- Modul dan routing `c!tsa` sudah dihapus total; tidak ada sisa kode, test, data, atau dokumentasi tebak suara.
- Belum terverifikasi: perilaku tombol dan alur dua pemain di Discord live.
