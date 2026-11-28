# PRD — Tebak Karakter Anime (`c!tk`)

Status: draft, API belum terverifikasi live dari environment Chize.

## Tujuan

Tambah game multiplayer tebak karakter anime dari gambar. Pemain menebak nama karakter di chat. Host memilih tingkat kesulitan dan jumlah ronde lewat lobby.

## Command dan lobby

- `c!tk` — buat lobby.
- `c!tk stop` — host hentikan game.
- Skip hanya lewat tombol di pesan ronde. Setiap pemain aktif boleh vote sekali; ronde dilewati saat seluruh pemain aktif setuju.
- Pemain aktif adalah user yang sudah menjawab atau memberi vote di ronde itu.
- Lobby punya select menu: easy/normal/hard dan ronde 5/7/9; tombol Mulai dan Batalkan.
- Satu game aktif per guild. Hanya host boleh ubah pilihan, mulai, atau hentikan game.
- Jawaban ronde terbuka untuk semua anggota channel; jawaban benar pertama menang.

## Alur ronde

1. Bot kirim gambar karakter dan nomor ronde. Nama karakter dan anime tidak boleh muncul di embed, nama file, URL yang terlihat, atau teks gambar. Footer embed menampilkan sisa waktu relativ Discord `<t:detik:R>` dari `startedAt + ROUND_TIMEOUT_MS`, di bawah gambar.
2. Timer ronde 30 detik.
3. Detik ke-10: tampilkan clue `Karakter dari anime: <judul>`.
4. Detik ke-20: tampilkan pola nama karakter, contoh `__a_g __y_`.
5. Jawaban benar mengakhiri ronde. Bot umumkan user, nama karakter, anime asal, gambar thumbnail, dan skor.
6. Timeout atau skip mengungkap jawaban lalu lanjut ronde berikutnya.
7. Setelah ronde akhir, bot umumkan ranking.

## Jawaban dan skor

- Terima nama lengkap, nama depan, nama belakang, dan alias resmi dari data sumber.
- Terima hingga dua edit typo (ganti/tambah/hapus huruf) pada satu token nama sepanjang minimal 4 huruf; jangan fuzzy-match nama multi-kata.
- Normalisasi huruf kapital, aksen, tanda baca, dan spasi berlebih.
- Abaikan pesan bot dan jawaban kosong.
- Jawaban benar pertama mendapat 1 poin. Maksimal 1 pemenang per ronde.
- Setiap karakter hanya boleh keluar sekali dalam satu game.

## Kesulitan

Kesulitan ditentukan dari popularity anime di AniList, bukan penilaian manual karakter.

- `easy`: popularity anime ≥ 300.000.
- `normal`: popularity anime 50.000–299.999.
- `hard`: popularity anime < 50.000.
- Ambang disimpan di katalog hasil refresh; sesi game tidak menghitung ulang.

## Sumber data dan API

### API aktif: AniList GraphQL

Jikan v4 didokumentasikan, tetapi request dari environment Chize timeout (HTTP 000). Tes langsung menunjukkan AniList GraphQL merespons HTTP 200 tanpa API key.

Endpoint: `https://graphql.anilist.co`

Query memakai `Page.characters(sort: FAVOURITES_DESC)` dan mengambil nama, alias, gambar, favorit, serta animeography (`media.nodes` dengan popularity). Live query mengembalikan gambar `https://s4.anilist.co/...` dan metadata anime.

### Rencana ingest

- Jangan panggil API untuk setiap ronde.
- Ambil katalog melalui `pnpm tk:refresh`, bukan saat `pnpm test`.
- Script meminta halaman karakter berurutan dengan jeda 1,2 detik antar-request.
- Popularitas anime (`media.popularity`) mengurutkan tier easy/normal/hard secara relatif pada snapshot.
- Simpan snapshot tervalidasi ke `data/tebak-karakter/characters.json`.
- Game memilih acak dari snapshot lokal. Jika katalog kurang untuk jumlah ronde, tolak mulai dengan pesan yang jelas.
- Refresh manual; tidak ada job background.
- Runtime memakai URL gambar publik AniList; Chize tidak mem-proxy gambar.

### Risiko sumber

- AniList dapat berubah, down, atau membatasi request.
- URL gambar eksternal mungkin lambat atau tidak tersedia.
- Gambar karakter berhak cipta. Tampilkan untuk identifikasi dalam game, cantumkan sumber AniList di help/footer, dan jangan simpan atau unggah ulang gambar tanpa keputusan terpisah.
- Jika katalog tidak tersedia, jangan fallback ke scraping HTML atau API bebas.

## Bentuk data katalog lokal

Setiap item minimal:

```json
{
  "malCharacterId": 127691,
  "name": "Satoru Gojou",
  "aliases": ["五条悟", "Satoru Gojo"],
  "animeTitle": "Jujutsu Kaisen",
  "animeTitleEnglish": "JUJUTSU KAISEN",
  "animeMalId": 113415,
  "animeMembers": 1000509,
  "difficulty": "easy",
  "imageUrl": "https://s4.anilist.co/file/anilistcdn/character/large/..."
}
```

- Validasi URL gambar HTTPS dengan host `s4.anilist.co`.
- Buang entri tanpa nama, judul anime, gambar, atau ID valid.
- Buang duplikat berdasarkan ID karakter AniList (field internal tetap bernama `malCharacterId` untuk kompatibilitas v1).
- Jangan simpan respons mentah, header, token, atau data tidak terpakai.

## Penyimpanan dan state

- State per guild: host, kesulitan, ronde, karakter terpakai, skor, timer clue, timer ronde, pesan aktif.
- Bersihkan timer saat benar, skip, stop, timeout, error kirim Discord, atau game selesai.
- Cegah dua ronde aktif di satu guild.
- Jika gambar gagal dikirim, ambil kandidat lain tanpa mengurangi ronde.

## Keamanan dan batas

- API base URL tetap; input user tidak membentuk URL.
- Pakai timeout request dan validasi schema JSON.
- Batasi request lewat queue/rate limiter bersama.
- Jangan log jawaban chat atau URL gambar lengkap.
- Escape nama anime/karakter di embed; disable mention parsing.
- Cegah host mulai jika katalog tidak cukup untuk semua ronde.

## Skip vote

- Tombol `⏭️ Skip ronde` muncul pada pesan ronde.
- Setiap pemain aktif bisa memilih satu kali.
- Vote selesai saat seluruh pemain aktif setuju; bot menampilkan nama voter di atas gambar dan jawaban, lalu lanjut.
- Pemain aktif dihitung dari user yang pernah mengirim tebakan atau vote skip pada ronde tersebut.
- Tanpa dua pemain aktif, skip tidak bisa disepakati.

## Testing wajib

- Unit: normalisasi nama/alias, validasi katalog, host allowlist URL, klasifikasi popularitas, pemilihan tanpa duplikat.
- Game: setup host-only, validasi mode/ronde, clue detik 10/20, pola nama multi-kata, timeout, skip, stop, skor, cleanup timer.
- Error: katalog kosong, gambar gagal, API timeout/rate limit saat refresh, Discord send gagal.
- Integration API manual, bukan bagian `pnpm test`.

## Di luar cakupan v1

- API key MAL atau login akun.
- Upload gambar atau image proxy.
- Tebak voice actor, anime, atau karakter dari crop gambar.
- Slash commands, leaderboard permanen, hadiah/economy.

## Sumber rujukan

- AniList GraphQL docs: https://docs.anilist.co/
- AniList API endpoint: https://graphql.anilist.co
- Data dan gambar bersumber dari AniList.

## Verifikasi API

- Tes live AniList GraphQL pada 25 Nov 2026 berhasil HTTP 200.
- Schema `Page.characters` diuji dengan nama, alternative, image, favourites, dan animeography; gambar memakai host `s4.anilist.co`.
- Jikan tetap tidak dipakai karena koneksi dari workspace timeout.
- Katalog masih perlu diambil lewat `pnpm tk:refresh`; jumlah karakter dan distribusi difficulty belum terverifikasi sampai refresh berhasil.
