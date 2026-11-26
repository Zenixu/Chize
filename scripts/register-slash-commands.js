require('dotenv').config();

const API_URL = 'https://discord.com/api/v10';
const COMMANDS = [
  { name: 'help', description: 'Tampilkan daftar topik bantuan Chize' },
  { name: 'menu', description: 'Tampilkan daftar command Chize' },
  { name: 'information', description: 'Info Chize dan kontak pembuat' },
];

/**
 * Daftarkan slash command Chize ke Discord. Dijalankan manual, bukan oleh test.
 * @returns {Promise<void>} selesai setelah registrasi
 */
async function main() {
  const token = process.env.DISCORD_BOT_TOKEN;
  const clientId = process.env.DISCORD_CLIENT_ID;
  if (!token || !clientId) throw new Error('DISCORD_BOT_TOKEN dan DISCORD_CLIENT_ID wajib diisi.');

  const response = await fetch(`${API_URL}/applications/${clientId}/commands`, {
    method: 'PUT',
    headers: {
      Authorization: `Bot ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(COMMANDS),
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Registrasi gagal: HTTP ${response.status} ${body.slice(0, 300)}`);
  }
  const registered = await response.json();
  console.log(`Terdaftar: ${registered.map((command) => `/${command.name}`).join(', ')}`);
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
