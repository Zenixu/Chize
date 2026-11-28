# PRD — `c!ship`

Status: diimplementasikan 26 Nov 2026. Belum dicoba lewat UI Discord. PRD ini kontrak perilaku.

## Tujuan

Command ringan untuk menampilkan "skor cocok" dua user Discord. Hasilnya deterministik, lucu, dan tidak memakai data pribadi selain ID serta avatar Discord.

## Command dan aturan

- `c!ship @user` — pasangkan user yang mengetik command dengan user yang di-tag.
- `c!ship @userA @userB` — wajib dua mention user.
- `c!ship random` — pasangkan user yang mengetik dengan satu user acak di guild, bukan bot dan bukan dirinya sendiri. Memakai cache member guild, lalu `guild.members.fetch()` bila cache kosong.
- Menolak bila tidak ada mention, bot, atau dua user sama. `random` tanpa kandidat ditolak dengan pesan jelas; bila fetch gagal, bot menyarankan mengaktifkan **Server Members Intent**.
- Client menyertakan `GatewayIntentBits.GuildMembers` hanya bila `ENABLE_GUILD_MEMBERS=1` di `.env`. Toggle **Server Members Intent** harus aktif di Developer Portal → Bot → Privileged Gateway Intents lebih dulu, kalau tidak client ditolak dengan `Used disallowed intents` (terverifikasi 26 Nov 2026). Tanpa toggle itu REST `/guilds/<id>/members` juga balas `403 Missing Access`. Setelah toggle aktif, tambahkan `ENABLE_GUILD_MEMBERS=1` lalu restart bot.
- Skor 0–100 dihitung dari hash SHA-256 atas dua ID user yang diurutkan, lalu `hashInt % 101`. Pasangan ID `1494654418874929353` dan `798916044546113546` diberi skor tetap **98**.
- Bot langsung mengirim indikator "typing" saat command diterima supaya balasan terasa cepat.
- Tidak ada state, tidak ada data katalog, tidak ada API eksternal.
- Command prefix saja. Slash command bisa ditambahkan kemudian lewat `scripts/register-slash-commands.js`.
- Satu balasan berisi teks + kartu PNG; tidak mengubah pesan user.

## Label bahasa Inggris

| Persentase | Label |
| --- | --- |
| 0–19 | strangers |
| 20–39 | acquaintances |
| 40–59 | friends |
| 60–79 | best friends |
| 80–94 | as lovers |
| 95–100 | meant to be |

Ejaan `best friends`, bukan `bestfreind`. Label memakai huruf kecil seperti daftar di atas.

## Tampilan pesan dan kartu

- Baris teks: `@userA + @userB = **NN%** — <label> 💖`.
- Baris tagline pendek sesuai tier, gaya Koya tapi bahasa Inggris:

| Tier | Tagline |
| --- | --- |
| strangers | just two people in the same server. |
| acquaintances | close enough to say hi. |
| friends | solid duo energy. |
| best friends | partner-in-crime certified. |
| as lovers | soft launch, hard feelings. |
| meant to be | the universe is suspiciously loud about this one. |

- Kartu PNG 960×420: background beige hangat, dua avatar bundar di kiri/kanan, hati merah muda dengan outline kuning di tengah, angka persen di dalam hati, lalu label, tagline, dan catatan `hash ID · hasil tetap untuk pasangan ini` di bawahnya.
- Avatar diambil dari `user.displayAvatarURL({ size: 128, extension: 'png' })` supaya unduh cepat. Host wajib `cdn.discordapp.com`.
- Kartu dibuat dari SVG lalu dikonversi ke PNG memakai `magick -density 96 -quality 85 svg:- png:-` lewat `execFile` (tanpa shell).
- File sementara hanya di `tmp/` dan dihapus setelah attachment selesai. Tidak ada file permanen.
- Fallback: bila avatar gagal diunduh atau `magick` tidak ada, kirim embed berisi persen, label, tagline, thumbnail avatar, field **Cara hitung** (SHA-256 ID terurut, urutan mention tidak mengubah skor), field **Tier** (enam rentang), footer `Hash ID Discord · hasil tetap untuk pasangan ini · bukan penilaian nyata`, dan timestamp.
- `allowedMentions: { parse: [] }` pada pesan.
- Implementasi Koya tidak bisa diverifikasi dari dokumentasi publiknya; bot sejenis umumnya memakai API generator gambar pihak ketiga atau renderer server-side. Chize sengaja merender lokal supaya tidak bergantung API eksternal.

## Keamanan

- Hanya ID dan avatar user yang dipakai; tidak ada penyimpanan, logging isi chat, atau mention massal.
- URL avatar divalidasi host-nya dan diunduh dengan timeout 10 detik. Tidak ada URL dari input user selain object mention Discord.
- Proses ImageMagick memakai argumen array, tidak `shell: true`, supaya tidak ada injeksi perintah.
- Tidak ada kata romantis eksplisit bahasa Indonesia; label dan tagline tetap pendek.

## Struktur yang akan dipakai

```text
src/games/ship.js        skor, label, tagline, SVG card, dan handler
index.js                 routing c!ship
test/ship.test.js        unit test deterministik dan validasi mention
docs/ship-prd.md         kontrak ini
```

Tidak ada dependency npm baru. ImageMagick dipakai sebagai tool sistem yang sudah terpasang.

## Testing wajib

- Hash stabil untuk pasangan sama, urutan mention dibalik tetap sama.
- Pasangan khusus selalu 98.
- Enam tier terkena di batas bawah/atas: 0, 19, 20, 39, 40, 59, 60, 79, 80, 94, 95, 100.
- `c!ship @user` memasangkan author dengan target; `c!ship random` memilih user guild bukan bot dan bukan author, dari cache atau fetch.
- Fetch member gagal menghasilkan pesan Server Members Intent; guild tanpa kandidat menghasilkan pesan "Tidak ada member lain".
- Embed fallback memuat field cara hitung, daftar tier, dan footer penjelas.
- Menolak format kosong, bot, dan dua mention sama.
- Indikator typing dipanggil sekali per handle.
- Pesan memuat `allowedMentions.parse: []`, tagline sesuai tier, dan payload attachment PNG bila kartu berhasil dibuat.
- Test tidak mengakses jaringan dan tidak menjalankan ImageMagick; builder SVG diuji sebagai string.

## Status verifikasi

- ImageMagick terverifikasi bisa mengubah SVG stdin menjadi PNG di mesin ini.
- Akses REST `/guilds/<id>/members` awalnya `403 Missing Access` sebelum toggle Server Members Intent aktif (26 Nov 2026).
- 28 Nov 2026: aplikasi punya `gateway_guild_members_limited=true`; `ENABLE_GUILD_MEMBERS=1` ditambahkan ke `.env` dan bot direstart tanpa `Used disallowed intents`.
- Setelah restart, fetch anggota guild nyata berhasil: 15 dan 17 member. `c!ship random` dengan data guild nyata menghasilkan kartu PNG, bukan pesan error.
- `pnpm test` 135/135 lulus setelah implementasi.
- Belum terverifikasi: pengiriman `c!ship random` lewat pesan Discord live (handler sudah diuji dengan data guild nyata).
