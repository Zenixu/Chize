# Alita — riset bot lama (untuk remake Chize)

Tanggal riset: 2026-11-22. Status klaim: lihat label **terverifikasi** / **belum terverifikasi** di tiap bagian.

## Identitas

- Nama: **Alita**. ID aplikasi/bot: `590047618479030272`.
- ID dibuat: `2019-06-17 05:18 UTC` (dari Discord snowflake, dihitung).
- Prefix default: `a!`. Help: `a!help <namaCommand>` (terlihat di help preview).
- Listing: `https://alternative.me/discord/bots/alita-3` (halaman utama + `/commands`).
- Listing lama: `https://top.gg/bot/590047618479030272` — **belum terverifikasi**. top.gg menolak requests (HTTP 403), dan headless Chromium lewat REA hanya mendapat halaman Cloudflare "Performing security verification" (Ray ID `a5e7a760dccc7d50`). Jadi isi top.gg tidak dipakai sebagai bukti.
- Homepage: `https://alitachan.xyz/` — tidak bisa diakses saat riset (transport error). **Belum terverifikasi** apakah masih hidup.
- Support server: `https://discord.gg/9APMe2d` — tercantum di listing, tidak diikuti/cek isinya.
- Invite lama: `client_id=590047618479030272&scope=bot+applications.commands&permissions=37092432`.
- Statistik listing: 0 review, 0 server (data alternative.me). Status ditandai "online", terakhir dicek `2026-04-10 11:40 UTC` — stale ~8 bulan, bukan bukti bot masih hidup.

Bukti REA: `inspect_web_page` pada halaman utama (evidence `ev_e21249...` untuk commands, evidence `ev_cf8b...` untuk top.gg; evidence utama halaman Alita: target `7DC22D55C8D9B4FEBAA5EE57DE41EE34`). Teks diekstrak dari accessibility tree, bukan dari markdown webfetch.

## Daftar command (terverifikasi dari help preview alternative.me lewat REA)

Bahasa UI command: Indonesia. Kategori asli:

- **Fun**: `baka`, `cat`, `cuddle`, `dog`, `feed`, `gif`, `hug`, `ini`, `kiss`, `pat`, `poke`, `rejected`, `rip`, `ship`, `sip`, `slap`, `thuglife`, `tickle`, `tobecontinued`, `triggered`, `wanted`.
- **Battleground** (ekonomi/inventory): `activate`, `blackmarket`, `buy`, `claim`, `coin`, `cooldown`, `daily`, `deactivate`, `equip`, `heal`, `hourly`, `inventory`, `item`, `leaderboard`, `loot`, `notif`, `open`, `profile`, `regist`, `revive`, `sell`, `shop`, `use`.
- **Minigame**: `2048`, `bingo`, `cardinal`, `hellcount`, `sambungkata`, `skv2`, `tebakgambar`, `tebakkarakter`, `trivia`, `yesno`.
- **Anonymous Chat**: `find`, `next`, `stop`.
- **Giveaways**: `end`, `giveaway-setting`, `giveaway`, `reroll`.
- **Voice**: `soundboard`, `text2speech`.
- **Utilitas**: `avatar`, `instagram`, `jumbo`, `kbbi`, `math`, `translate`.
- **Konfigurasi**: `autoresponder`, `disable`, `embed`, `enable`, `goodbye`, `ignore`, `setprefix`, `welcome`.
- **Bot**: `botserver`, `donate`, `help`, `invite`, `ping`, `premium`, `slash`, `status`, `talk`, `train`, `vote`.

Catatan penting: **tidak ada command musik** (`play`, `queue`, `skip`, `volume`, dll.). Jadi Alita bukan bot musik. Kalau Chize mau fitur musik, itu bukan restorasi Alita — itu fitur baru, butuh referensi Jockie/Musico terpisah (belum diteliti).

Deskripsi per command **belum terverifikasi**: help preview di alternative.me berupa gambar; accessibility tree cuma membawa alt text ("kanan Emoji"), bukan isi embed.

## Perilaku game yang bisa dipakai sebagai referensi

- `sambungkata` = word chain bahasa Indonesia, validasi memakai KBBI. Bot bisa jadi lawan dan punya strategi "skak"/checkmate (milih kata dengan akhiran yang jarang jadi awalan kata lain).
- Referensi konkret: `https://github.com/fajrulfx/alita-counter` — bot Python (`discord.py` + `pandas`) dibuat khusus untuk mengalahkan Alita di sambung kata. Pakai 35.970 kata dari `kbbi-data-source`, menyimply database checkmate di `checkmate.csv`, mengenali pesan Alita seperti `Roll point sudah habis!` dan membalas `giveup`. Ini bukti tidak langsung bahwa Alita punya sistem poin/roll dan perintah `giveup` (titik belum terlihat di daftar command help).

## Repo yang ditemukan, bukan sumber utama

- `https://github.com/KSJaay/Alita` — Discord.js + Mongoose, umur 2020, command berbahasa Inggris (`setprefix`, `serverinfo`, `github`, dll.), jauh lebih kecil dari daftar di atas. **Kemungkinan besar bot berbeda**; jangan dipakai sebagai source of truth untuk remake.
- `https://github.com/dimasandhk/abang-jago-bot` — README menyebut "highly inspired by Alita Discord Bot", Node.js/discord.js. Bisa jadi referensi gaya, belum diverifikasi isinya.
- `https://github.com/MizukiClover/API-SAMBUNG-KATA` — API KBBI gratis untuk word game Indonesia; kandidat pengganti validasi kata (belum diuji).

## Referensi lokal: `Aruthtale/Aruthtale_Bot` (repo milik Ibnu)

Bukan source Alita, tapi prototype dengan prefix dan beberapa mekanik yang sama. Dipakai sebagai referensi perilaku, bukan bukti implementasi asli.

- Repo publik, branch `main`, dibuat `2026-04-18`, push terakhir `2026-04-19`. JavaScript/CommonJS, `discord.js` v14, `dotenv`, `axios`, `cheerio`. Tanpa README; `npm test` sengaja error.
- Command: `a!help [topik]` (embed per topik + alias), `a!profile [@user]`, `a!sk` (sambung kata), `a!ta` (tebak angka). Routing di `index.js` lewat `messageCreate` + `interactionCreate` (tombol).
- Sambung kata (`games/sambungKata.js`): validasi KBBI dari `data/words.json` (~1,29 MB) dengan fallback scraping `kbbi.kemdikbud.go.id` + cache; aturan suku kata terakhir (diftong `ai/au/oi`, digraf `ng/ny/kh/sy`, gugus onset `pr/tr/str/...`); kata tidak boleh dipakai ulang; 3 nyawa; 30 detik per giliran; `Roll` maks 3x (ganti kata awal, giliran tetap); menang di 150 poin atau jadi pemain terakhir; reward +200 koin +100 EXP.
- Cocok dengan jejak Alita: command `sambungkata`, strategi "skak"/checkmate di `fajrulfx/alita-counter`, dan pesan `Roll point sudah habis!` yang dikenali counter bot itu.
- Tebak angka (`games/tebakAngka.js`): 3 babak, angka 1–100, 30 detik per giliran, hint lebih besar/kecil, reward +150 koin +75 EXP. Tidak ada di daftar command Alita — kemungkinan pengembangan sendiri.
- Profil (`commands/profile.js`): rank Unranked/Bronze 100/Silver 500/Gold 1000/Diamond 2000, level = `floor(XP/100)+1`, statistik `coin`, `totalPoints`, `wordsResponded`, `wins` dari `data/users.json`.
- Arsitektur: state game di `Map` per guild (in-memory), progres user di JSON yang ditulis sinkron setiap jawaban benar.

Jangan disalin apa adanya:

- `data/users.json` berisi ID Discord asli dan sudah ikut ter-publish.
- `games/tebakKata.js` duplikat lama dengan `require('./games/sambungKata')` dari dalam folder `games/` — path rusak, tidak dipakai `index.js`.
- `utils/db.js` dan `utils/buildWordList.js` tidak dipakai; `package.json` memuat paket dummy `fs` dan `path`.
- Fallback scrape KBBI rentan rate-limit/ToS; tulisan JSON tanpa locking rawan race antar guild.

Kesimpulan: pakai aturan game, format help, dan prefix sebagai blueprint Chize. Desain ulang persistence dan validasi kata.

## Implikasi untuk Chize

1. Ambil identitas Alita sebagai blueprint: prefix `a!`, command berbahasa Indonesia, fokus multipurpose + economy + minigame, bukan musik.
2. v1 minimal yang masuk akal: struktur command + `help`, `setprefix`, `ping`, economy harian (`daily`/`coin`/`shop`), satu minigame (`sambungkata`), konfigurasi per-server. Sisanya bertahap.
3. Konfigurasi OAuth Chize (`permissions=9495572237376`) mencakup `ADD_REACTIONS`, `VIEW_CHANNEL`, `SEND_MESSAGES`, `EMBED_LINKS`, `ATTACH_FILES`, `READ_MESSAGE_HISTORY`, `USE_EXTERNAL_EMOJIS`, `CONNECT`, `SPEAK`, `CHANGE_NICKNAME`, `MANAGE_NICKNAMES`, `MANAGE_ROLES`, `MANAGE_EMOJIS_AND_STICKERS`, `USE_APPLICATION_COMMANDS`, `MANAGE_EVENTS`, `USE_EXTERNAL_STICKERS`, `USE_EMBEDDED_ACTIVITIES`, `SEND_VOICE_MESSAGES` — lebih luas dari invite Alita lama; `MANAGE_ROLES`/`MANAGE_EMOJIS` perlu dipertimbangkan ulang kalau tidak dipakai.
4. Project masih kosong. Env sudah dibuat di `.env` (token, client id, OAuth URL) dan `.env` sudah masuk `.gitignore`. Jangan commit `.env`.

## Yang belum diverifikasi

- Isi halaman top.gg (Cloudflare), status hidup/mati bot secara langsung, isi support server, homepage lama.
- Deskripsi dan parameter tiap command.
- Angka server/vote asli Alita.
- Repo sumber asli bot top.gg ini belum ketemu.
