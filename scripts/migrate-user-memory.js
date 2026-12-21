#!/usr/bin/env node
// Migrasi manual data/ai/user-memory.json box ini ke Firestore
// (userMemory/{userId}), digabung dengan yang sudah ada, bukan menimpa.
// Jalankan sekali per box Instabox supaya ingatan lama dari semua box
// menyatu. Butuh env FIREBASE_SERVICE_ACCOUNT_PATH/_JSON yang sama
// dengan leaderboard. Tidak mencetak isi ingatan user.

require('dotenv').config();

const { readMemory } = require('../src/ai/ask');
const { createMemoryStore } = require('../src/ai/memoryStore');

async function main() {
  const store = createMemoryStore();
  if (!store.enabled) {
    console.error('Firestore tidak terkonfigurasi (FIREBASE_SERVICE_ACCOUNT_PATH/_JSON kosong).');
    process.exitCode = 1;
    return;
  }
  const local = readMemory();
  const total = Object.keys(local.users ?? {}).length;
  const result = await store.migrateLocal(local);
  console.log(`Migrasi ingatan user: ${result.migrated}/${total} user digabung ke Firestore.`);
  if (total > 0 && result.migrated === 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error('Migrasi ingatan user gagal:', error.code ?? error.name ?? 'Error');
  process.exitCode = 1;
});
