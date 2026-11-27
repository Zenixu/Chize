# PRD — `c!tod` (Truth or Dare)

Status: diimplementasikan 26 Nov 2026. Belum dicoba lewat UI Discord. PRD ini kontrak perilaku.

## Tujuan

Game truth or dare berbasis tombol dengan pertanyaan bahasa Inggris. Data dibekukan lokal, tidak bergantung API saat bot jalan.

## Sumber data

- Paket npm `party-game-sentences` versi `1.2.10`, lisensi **MIT**, Copyright © 2023 brunolepis.
- Isi sumber: 181 pertanyaan truth, 187 dare, bahasa Inggris.
- Seluruh pertanyaan diterjemahkan ke Bahasa Indonesia saat data dibuat. Terjemahan mengikuti makna sumber, nada informal, tanpa menambah konten baru.
- Kurasi pasca-terjemahan: buang terjemahan janggal, tidak masuk akal, duplikat, dan dare berisiko cedera. Hasil akhir 138 truth + 155 dare.
- File hasil: `data/truth-or-dare/questions.json`.
- Cara refresh: unduh tarball paket dari registry npm sekali, terjemahkan isinya, ubah ke schema di bawah, commit. Tidak ada script runtime yang mengakses jaringan.
- Atribusi wajib tersimpan di field `source` pada file data dan disebut di PRD ini.
- Fallback: bila file hilang atau schema invalid, `c!tod` membalas error singkat, bukan crash.

## Schema data

```json
{
  "source": "party-game-sentences 1.2.10, MIT, Copyright (c) 2023 brunolepis — terjemahan Indonesia",
  "truth": [{ "text": "Pernah mencontek saat ujian?", "adult": false }],
  "dare": [{ "text": "...", "adult": false }]
}
```

- Semua pertanyaan disalin apa adanya. Tidak ada yang dihapus.
- Flag `adult: true` diberikan ke pertanyaan yang dianggap 18+ saat kurasi. Yang sudah teridentifikasi dari terjemahan: `Apa hal paling memalukan yang pernah kamu lakukan saat mabuk?` dan `Pakai celana dalammu di atas celana panjang selama satu jam ke depan.`
- Pertanyaan tanpa flag memakai `adult: false`.

## Command dan aturan main

- `c!tod` — kirim embed sesi dengan tombol `Truth`, `Dare`, `18+`, dan `Stop`.
- Satu sesi aktif per guild. User yang mengetik command menjadi host.
- Tombol `Truth` / `Dare` bisa dipakai siapa pun dalam guild; hasilnya satu pertanyaan acak sesuai tipe.
- Tombol `18+` dan `Stop` hanya host.
- Default `18+` mati: hanya pertanyaan `adult: false` yang keluar. Saat aktif, semua pertanyaan bisa keluar.
- Pertanyaan yang sama tidak boleh keluar dua kali berturut-turut untuk tipe yang sama.
- Tidak ada timer, tidak ada skor, tidak ada kewajiban menjawab di chat.
- `c!tod stop` menghentikan sesi dan menghapus embed.

## Perilaku pesan

- Kirim embed baru tiap pertanyaan, lalu hapus embed lama. Tidak ada flag `(edited)`.
- Embed memuat tipe pertanyaan, teks pertanyaan, status `18+: on/off`, dan kredit sumber singkat.
- `allowedMentions: { parse: [] }`.
- Tombol memakai prefix `tod_` agar tidak bentrok dengan `ta_`, `tk_`, `trivia_`, atau `sk_`.

## Keamanan dan batas

- Tidak ada data user yang disimpan selain host session di memory.
- Tidak ada pengiriman ke API eksternal saat runtime.
- Mode 18+ hanya mengubah pool pertanyaan; tidak menambah kontak fisik, tantangan berbahaya, atau konten eksplisit baru.
- Teks pertanyaan berasal dari sumber MIT lalu diterjemahkan; tidak ada pertanyaan baru di luar sumber.
- Tidak memakai repo GitHub ToD bahasa Indonesia tanpa lisensi yang ditemukan saat riset.

## Struktur yang akan dipakai

```text
src/games/truthOrDare.js       state sesi, pilih pertanyaan, builder embed, handler tombol
data/truth-or-dare/questions.json  katalog tervendor
index.js                       routing c!tod, c!tod stop, dan interaksi tod_*
test/truth-or-dare.test.js     unit test tanpa jaringan
docs/truth-or-dare-prd.md      kontrak ini
```

## Testing wajib

- Jumlah data 138 truth dan 155 dare; field `source` terbaca.
- Mode default tidak pernah mengeluarkan pertanyaan `adult: true`.
- Mode 18+ aktif bisa mengeluarkan pertanyaan berflag.
- Tidak ada pengulangan pertanyaan berturut-turut untuk tipe sama.
- Tombol `18+` dan `Stop` host-only; `Truth`/`Dare` terbuka.
- Stop menghapus embed; tidak ada state tersisa.

## Status verifikasi

- Riset 26 Nov 2026: tidak ada dataset ToD bahasa Indonesia dengan lisensi jelas di GitHub/Hugging Face. Repo `Eugenewijaya/truth-or-dare-gen-z-indo` punya data Indonesia tapi tanpa lisensi, jadi tidak dipakai.
- Paket MIT terverifikasi lewat registry npm dan isi tarball: 181 truth + 187 dare.
- Data akhir 138 truth + 155 dare berhasil diterjemahkan dan dikurasi ke `data/truth-or-dare/questions.json`; 1 truth dan 1 dare berflag 18+.
- `pnpm test` 135/135 lulus setelah implementasi.
- Belum terverifikasi: tampilan embed dan tombol di Discord live.
