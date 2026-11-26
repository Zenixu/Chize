# PRD — Profil Chize: banner, Commands, dan link

Status: 26 Nov 2026. Slash command sudah didaftarkan dan di-handle. Banner belum diubah.

## Banner profil bot

- Banner aplikasi tidak punya endpoint API publik. Pengaturannya manual di Discord Developer Portal → Application → Branding.
- Bot tidak bisa mengganti banner lewat `DISCORD_BOT_TOKEN`, jadi tidak ada kode atau script untuk ini.
- GIF animasi: dokumentasi API tidak menyebut dukungan animasi untuk banner aplikasi. Belum terverifikasi; coba unggah `.gif` lewat portal.
- Jika portal menolak GIF, pakai PNG statis.

## Commands di profil

- Bagian **Commands** pada profil bot menampilkan slash command yang terdaftar, bukan command prefix `c!`.
- Nama slash command tidak boleh memuat `!`, jadi chip yang tampil adalah `/help`, `/menu`, dan `/information`.
- Daftar command: `scripts/register-slash-commands.js`. Dijalankan manual, bukan oleh test.
- Handler slash command ada di `index.js`: `/help` → `sendHelp`, `/menu` → `sendMenu`, `/information` → `sendInformation`.
- Menjalankan ulang script dengan payload sama aman: Discord mengganti seluruh daftar command global.

## Link di information

- `c!information` dan `/information` memakai embed yang sama.
- Instagram: `https://instagram.com/aruthtale`.
- TikTok: `https://www.tiktok.com/@aruthtale`.
- Discord `@zennrch` tidak diubah jadi link karena tanpa ID user tidak ada URL stabil.
- Teks bio profil (tooltip seperti pada bot Koya) juga diatur manual di Developer Portal, bukan lewat bot.

## Status verifikasi

- `pnpm test` 110/110.
- `node --check` untuk script registrasi, routing, dan menu lolos.
- Belum terverifikasi: penerimaan GIF sebagai banner aplikasi dan tampilan chip Commands di profil Discord live.
