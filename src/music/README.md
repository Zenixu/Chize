# Music

Modul musik Chize via Lavalink 4 + Shoukaku. UI musik (embed, tombol,
balasan, slash command) berbahasa Inggris; bagian bot lain tetap Indonesia.
Struktur ini sengaja mandiri supaya gampang dipindah ke bot musik sendiri:
hanya `index.js` yang tahu client bot induk.

## Peta file

```text
index.js            bootstrap: initMusic + public API untuk bot induk
runtime.js          client Discord + manager Shoukaku bersama (diisi index.js)
state.js            state per guild + antrean operasi (enqueue)
texts.js            semua teks UI musik (Inggris) dalam satu tempat
player.js           mesin putar: play/next, autoplay fill, event player,
                    timer keluar voice, stopMusic
shared.js           helper handler: reply sementara, channel teks,
                    validasi voice, payload queue/lirik
embed.js            embed + tombol Now Playing, Queue, search picker
queue.js            antrean murni: tambah, advance, promote, history, paging
lyrics.js           ambil + embed lirik (LRCLIB)
autoplay.js         lagu serupa dari mix YouTube
router.js           klasifikasi input play (search/YouTube/Spotify)
resolve.js          resolve Lavalink dengan retry
spotify.js          playlist/album Spotify -> antrean YouTube
authorization.js    aturan siapa boleh skip
persistence.js      snapshot antrean ke Firestore (musicQueues/{guildId})
                    supaya rotasi box/restart tidak menghilangkan antrean
handlers/
  play.js           c!play dan /play (search picker, playlist Spotify)
  prefix.js         command c! selain play (juga dipakai slash)
  buttons.js        tombol + select menu (kontrol, queue, pick)
  slash.js          definisi + registrasi + routing slash command
```

## Command

Prefix `c!` dan slash sama-sama jalan: play, pause, resume, skip, previous,
stop, queue, np/nowplaying, lyrics, remove, clear/clearqueue, loop,
autoplay enable|disable, shuffle, volume, playnext `<id>`, history,
sleep `<minutes|off>` (maks 1440), seek (prefix saja).

Antrean persisten: setiap perubahan antrean (lewat hook sentral di
`state.enqueue`, ter-debounce 2 detik) menulis snapshot ke Firestore
`musicQueues/{guildId}` — lagu aktif, antrean, history maks 10, pemilik
sesi, volume/loop/autoplay, channel. Saat guild pertama memakai musik
setelah bot start/rotasi box, snapshot < 6 jam dipulihkan (lagu aktif
jadi antrean pertama, bot tidak otomatis join voice); snapshot basi
dibersihkan, stop menghapus snapshot. Butuh env Firebase yang sama dengan
leaderboard (`FIREBASE_SERVICE_ACCOUNT_PATH`/`_JSON`); tanpa itu musik
tetap jalan tanpa persistensi.

Butuh env `LAVALINK_HOST`, `LAVALINK_PORT`, `LAVALINK_PASSWORD` di `.env` box;
kosong = musik nonaktif dengan anggun. Server Lavalink memakai plugin
youtube-source 1.18.2 + OAuth akun cadangan; live stream YouTube mungkin gagal.
