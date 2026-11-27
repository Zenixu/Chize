const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

require('dotenv').config();

const LAVALINK_DIR = path.join(__dirname, '..', 'lavalink');
const JAR_PATH = path.join(LAVALINK_DIR, 'Lavalink.jar');

/**
 * Jalankan Lavalink lokal dari .env tanpa mencetak credential.
 * @returns {void} berhenti lewat exit code bila konfigurasi tidak lengkap
 */
function startLavalink() {
  if (!fs.existsSync(JAR_PATH)) {
    console.error('Lavalink.jar tidak ada. Unduh rilis 4.1.1 ke lavalink/Lavalink.jar.');
    process.exitCode = 1;
    return;
  }
  if (!process.env.LAVALINK_PASSWORD) {
    console.error('LAVALINK_PASSWORD kosong di .env.');
    process.exitCode = 1;
    return;
  }

  const child = spawn('java', ['-jar', 'Lavalink.jar'], {
    cwd: LAVALINK_DIR,
    stdio: 'inherit',
    env: {
      ...process.env,
      LAVALINK_SERVER_PASSWORD: process.env.LAVALINK_PASSWORD,
    },
  });
  child.on('exit', (code, signal) => {
    process.exitCode = code ?? (signal ? 1 : 0);
  });
}

startLavalink();
