const fs = require('node:fs/promises');
const path = require('node:path');

const API_BASE = 'https://graphql.anilist.co';
const OUTPUT_PATH = path.join(__dirname, '..', 'data', 'tebak-karakter', 'characters.json');
const PAGE_LIMIT = 40;
const PAGE_SIZE = 25;
const REQUEST_DELAY_MS = 1200;
const DIFFICULTIES = ['easy', 'normal', 'hard'];
const EASY_POPULARITY_MIN = 300000;
const NORMAL_POPULARITY_MIN = 50000;
const REQUEST_TIMEOUT_MS = 15000;

/**
 * Tunggu antar request supaya refresh menghormati rate limit Jikan.
 * @param {number} durationMs lama jeda
 * @returns {Promise<void>} selesai setelah jeda
 */
function delay(durationMs) {
  return new Promise((resolve) => setTimeout(resolve, durationMs));
}

/**
 * Ambil halaman karakter dari GraphQL AniList.
 * @param {number} page nomor halaman katalog
 * @returns {Promise<Array<object>>} karakter dari AniList
 */
async function fetchCharacters(page) {
  const query = `query ($page: Int) {
    Page(page: $page, perPage: 25) {
      characters(sort: FAVOURITES_DESC) {
        id name { full native alternative } image { large } favourites
        media(type: ANIME, perPage: 1, sort: POPULARITY_DESC) {
          nodes { id title { romaji english } popularity }
        }
      }
    }
  }`;
  const response = await fetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ query, variables: { page } }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`AniList mengembalikan HTTP ${response.status}.`);
  const payload = await response.json();
  if (payload.errors?.length) throw new Error(`AniList GraphQL gagal: ${payload.errors[0].message}`);
  return payload.data?.Page?.characters ?? [];
}

/**
 * Ubah respons AniList menjadi katalog, mengurutkan difficulty dari popularitas anime.
 * @param {Array<object>} characters karakter dengan animeography
 * @returns {Array<object>} katalog deduplikasi berisi metadata game
 */
function buildCatalog(characters) {
  const catalog = new Map();

  for (const character of characters) {
    const anime = character.media?.nodes?.[0];
    const imageUrl = character.image?.large;
    if (!character.id || !character.name?.full || !anime?.id || !anime.title?.romaji || !imageUrl) continue;
    let parsedImage;
    try {
      parsedImage = new URL(imageUrl);
    } catch {
      continue;
    }
    if (parsedImage.protocol !== 'https:' || parsedImage.hostname !== 's4.anilist.co') continue;

    const popularity = anime.popularity ?? 0;
    const difficulty = popularity >= EASY_POPULARITY_MIN
      ? 'easy'
      : popularity >= NORMAL_POPULARITY_MIN ? 'normal' : 'hard';
    const entry = {
      malCharacterId: character.id,
      name: character.name.full,
      aliases: [...new Set([character.name.native, ...(character.name.alternative ?? [])].filter(Boolean))],
      animeTitle: anime.title.romaji,
      animeTitleEnglish: anime.title.english ?? anime.title.romaji,
      animeMalId: anime.id,
      animeMembers: popularity,
      difficulty,
      imageUrl: parsedImage.href,
    };
    if (!catalog.has(character.id)) catalog.set(character.id, entry);
  }
  return [...catalog.values()];
}

/**
 * Ambil halaman karakter AniList secara terurut, lalu simpan snapshot.
 * @returns {Promise<void>} selesai setelah katalog tervalidasi ditulis
 */
async function refreshCatalog() {
  const characters = [];
  for (let page = 1; page <= PAGE_LIMIT; page += 1) {
    if (page > 1) await delay(REQUEST_DELAY_MS);
    const result = await fetchCharacters(page);
    if (!result.length) break;
    characters.push(...result);
    console.log(`Karakter ${characters.length} dimuat.`);
    if (result.length < PAGE_SIZE) break;
  }

  const catalog = buildCatalog(characters);
  const counts = Object.fromEntries(DIFFICULTIES.map((difficulty) => [
    difficulty,
    catalog.filter((character) => character.difficulty === difficulty).length,
  ]));
  if (Object.values(counts).some((count) => count === 0)) {
    throw new Error(`Katalog belum punya karakter untuk setiap mode: ${JSON.stringify(counts)}`);
  }

  await fs.mkdir(path.dirname(OUTPUT_PATH), { recursive: true });
  await fs.writeFile(OUTPUT_PATH, `${JSON.stringify(catalog, null, 2)}\n`, 'utf8');
  console.log(`Tersimpan ${catalog.length} karakter: ${JSON.stringify(counts)}`);
}

if (require.main === module) {
  refreshCatalog().catch((error) => {
    console.error(`Refresh katalog gagal: ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = { buildCatalog, fetchCharacters, refreshCatalog };
