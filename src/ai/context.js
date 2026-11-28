const { ASK_CACHE_MS } = require('../config');

const OPEN_METEO_URL = 'https://api.open-meteo.com/v1/forecast'
  + '?latitude=-6.2088&longitude=106.8456'
  + '&current=temperature_2m,weather_code,wind_speed_10m'
  + '&timezone=Asia%2FJakarta';
const DEFAULT_CACHE = createCache(ASK_CACHE_MS, Date.now);

/**
 * Buat cache sederhana berbasis waktu.
 * @param {number} cacheMs masa berlaku cache
 * @param {Function} now pembaca waktu
 * @returns {{get: Function, set: Function}} cache
 */
function createCache(cacheMs, now) {
  const store = new Map();
  return {
    get(key) {
      const entry = store.get(key);
      if (!entry || now() >= entry.expiresAt) return null;
      return entry.value;
    },
    set(key, value) {
      store.set(key, { value, expiresAt: now() + cacheMs });
    },
  };
}

/**
 * Ambil JSON dari URL dengan timeout, gagal dianggap tidak ada data.
 * @param {string} url URL tujuan
 * @param {object} deps dependency fetch
 * @returns {Promise<?object>} JSON atau null
 */
async function fetchJson(url, deps) {
  try {
    const response = await deps.fetch(url, { signal: AbortSignal.timeout(deps.timeoutMs ?? 8000) });
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  }
}

/**
 * Ambil teks dari URL dengan timeout, gagal dianggap tidak ada data.
 * @param {string} url URL tujuan
 * @param {object} deps dependency fetch
 * @returns {Promise<?string>} teks atau null
 */
async function fetchText(url, deps) {
  try {
    const response = await deps.fetch(url, { signal: AbortSignal.timeout(deps.timeoutMs ?? 8000) });
    if (!response.ok) return null;
    return await response.text();
  } catch {
    return null;
  }
}

/**
 * Format waktu WIB lengkap dengan nama hari.
 * @param {number} timestamp epoch milliseconds
 * @returns {string} waktu terformat
 */
function formatJakartaTime(timestamp) {
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(timestamp));
}

/**
 * Terjemahkan kode cuaca WMO ke bahasa Indonesia singkat.
 * @param {number} code kode WMO
 * @returns {string} deskripsi cuaca
 */
function weatherCodeToText(code) {
  const value = Number(code);
  if (value === 0) return 'cerah';
  if (value <= 2) return 'berawan sebagian';
  if (value === 3) return 'mendung';
  if (value <= 48) return 'kabut';
  if (value <= 57) return 'gerimis';
  if (value <= 67) return 'hujan';
  if (value <= 77) return 'salju';
  if (value <= 82) return 'hujan deras';
  if (value <= 86) return 'hujan salju';
  return 'badai petir';
}

/**
 * Cek apakah pertanyaan membutuhkan data cuaca.
 * @param {string} text pertanyaan
 * @returns {boolean} true bila perlu cuaca
 */
function wantsWeather(text) {
  return /(cuaca|suhu|panas|dingin|hujan|prediksi cuaca)/i.test(text);
}

/**
 * Cek apakah pertanyaan membutuhkan pencarian web.
 * @param {string} text pertanyaan
 * @returns {boolean} true bila perlu pencarian
 */
function wantsSearch(text) {
  return /(berita|terbaru|hari ini|sekarang|siapa presiden|presiden|pemimpin|terkini)/i.test(text);
}

/**
 * Cek apakah pertanyaan membutuhkan data X/Threads.
 * @param {string} text pertanyaan
 * @returns {boolean} true bila perlu data sosial
 */
function wantsSocial(text) {
  return /(threads|twitter|x\.com|tren|viral)/i.test(text);
}

/**
 * Ambil cuaca Jakarta dari Open-Meteo.
 * @param {object} deps dependency fetch dan cache
 * @returns {Promise<?string>} baris konteks atau null
 */
async function getWeatherContext(deps) {
  const cached = deps.cache.get('weather');
  if (cached) return cached;
  const data = await fetchJson(deps.weatherUrl, deps);
  const current = data?.current;
  if (!current || typeof current.temperature_2m !== 'number') return null;
  const line = `Cuaca Jakarta: ${current.temperature_2m}°C, ${weatherCodeToText(current.weather_code)}, angin ${current.wind_speed_10m} km/jam. Data diambil ${formatJakartaTime(deps.now())} WIB.`;
  deps.cache.set('weather', line);
  return line;
}

/**
 * Ambil cuplikan hasil pencarian web dari provider yang dikonfigurasi.
 * @param {string} query pertanyaan user
 * @param {object} deps dependency fetch dan cache
 * @returns {Promise<Array<string>>} baris konteks
 */
async function getSearchContext(query, deps) {
  if (!deps.searchUrl) return [];
  const key = `search:${query}`;
  const cached = deps.cache.get(key);
  if (cached) return cached;
  const url = deps.searchUrl.replace('{query}', encodeURIComponent(query.slice(0, 200)));
  const headers = deps.searchApiKey ? { Authorization: `Bearer ${deps.searchApiKey}` } : {};
  let response;
  try {
    response = await deps.fetch(url, { headers, signal: AbortSignal.timeout(deps.timeoutMs ?? 8000) });
    if (!response.ok) return [];
    const data = await response.json();
    const results = data?.web?.results ?? data?.results ?? [];
    const lines = results.slice(0, 3).map((item) => {
      const title = String(item?.title ?? '').replace(/\s+/g, ' ').trim();
      const snippet = String(item?.description ?? item?.snippet ?? '').replace(/\s+/g, ' ').trim();
      const link = String(item?.url ?? '').trim();
      if (!title && !snippet) return null;
      return `${title || 'Hasil'} — ${snippet}${link ? ` (${link})` : ''}`;
    }).filter(Boolean);
    deps.cache.set(key, lines);
    return lines;
  } catch {
    return [];
  }
}

/**
 * Bersihkan teks RSS dari CDATA dan tag HTML.
 * @param {string} value teks mentah
 * @returns {string} teks bersih
 */
function cleanRssText(value) {
  return String(value ?? '')
    .replace(/<!\[CDATA\[|\]\]>/g, '')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Ambil judul terbaru dari feed RSS X/Threads yang dikonfigurasi.
 * @param {object} deps dependency fetch dan cache
 * @returns {Promise<Array<string>>} baris konteks
 */
async function getSocialContext(deps) {
  if (!deps.socialFeeds.length) return [];
  const cached = deps.cache.get('social');
  if (cached) return cached;
  const lines = [];
  for (const url of deps.socialFeeds) {
    const xml = await fetchText(url, deps);
    if (!xml) continue;
    const items = xml.match(/<item>[\s\S]*?<\/item>/g) ?? [];
    for (const item of items.slice(0, 3)) {
      const title = cleanRssText((item.match(/<title>([\s\S]*?)<\/title>/i) ?? [])[1]);
      const description = cleanRssText((item.match(/<description>([\s\S]*?)<\/description>/i) ?? [])[1]);
      const link = cleanRssText((item.match(/<link>([\s\S]*?)<\/link>/i) ?? [])[1]);
      if (!title && !description) continue;
      lines.push(`${title || 'Postingan'} — ${description}${link ? ` (${link})` : ''}`);
    }
  }
  const result = lines.slice(0, 5);
  deps.cache.set('social', result);
  return result;
}

/**
 * Susun konteks data terbaru untuk disisipkan ke system prompt.
 * @param {string} question pertanyaan user
 * @param {object} [deps] dependency yang bisa diganti saat test
 * @returns {Promise<{lines: Array<string>}>} konteks
 */
async function buildContext(question, deps = {}) {
  const now = deps.now ?? Date.now;
  const cache = deps.cache ?? DEFAULT_CACHE;
  const contextDeps = {
    fetch: deps.fetch ?? fetch,
    now,
    cache,
    timeoutMs: deps.timeoutMs ?? 8000,
    weatherUrl: deps.weatherUrl ?? OPEN_METEO_URL,
    searchUrl: deps.searchUrl ?? process.env.ASK_SEARCH_API_URL ?? '',
    searchApiKey: deps.searchApiKey ?? process.env.ASK_SEARCH_API_KEY ?? '',
    socialFeeds: deps.socialFeeds ?? String(process.env.ASK_SOCIAL_FEEDS ?? '')
      .split(',')
      .map((url) => url.trim())
      .filter(Boolean),
  };
  const lines = [`Waktu sekarang (WIB): ${formatJakartaTime(now())}.`];

  if (wantsWeather(question)) {
    const weather = await getWeatherContext(contextDeps);
    if (weather) lines.push(weather);
  }
  if (wantsSearch(question)) {
    lines.push(...await getSearchContext(question, contextDeps));
  }
  if (wantsSocial(question)) {
    lines.push(...await getSocialContext(contextDeps));
  }
  lines.push('Data alat di atas adalah sumber terbaru. Bila tidak ada data yang relevan, katakan tidak tahu dan jangan mengarang fakta terkini.');

  return { lines };
}

module.exports = {
  createCache,
  formatJakartaTime,
  weatherCodeToText,
  wantsWeather,
  wantsSearch,
  wantsSocial,
  buildContext,
};
