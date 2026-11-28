const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createCache,
  formatJakartaTime,
  weatherCodeToText,
  wantsWeather,
  wantsSearch,
  wantsSocial,
  buildContext,
} = require('../src/ai/context');

/**
 * Buat fetch mock berdasarkan URL.
 * @param {object} routes peta URL ke response
 * @returns {{fetch: Function, calls: Array}} fetch dan catatan panggilan
 */
function makeFetch(routes) {
  const calls = [];
  const fetchMock = async (url, options = {}) => {
    calls.push({ url, options });
    const route = routes[url] ?? routes[Object.keys(routes).find((key) => url.startsWith(key))];
    if (!route) return { ok: false, status: 404 };
    return {
      ok: true,
      json: async () => route.json ?? {},
      text: async () => route.text ?? '',
    };
  };
  return { fetch: fetchMock, calls };
}

const NOW = Date.parse('2026-11-28T10:00:00Z');

test('formatJakartaTime memakai WIB dan nama hari Indonesia', () => {
  const value = formatJakartaTime(NOW);
  assert.match(value, /Sabtu/);
  assert.match(value, /28 November 2026/);
  assert.match(value, /17[.:]00/);
});

test('weatherCodeToText menerjemahkan kode WMO', () => {
  assert.equal(weatherCodeToText(0), 'cerah');
  assert.equal(weatherCodeToText(3), 'mendung');
  assert.equal(weatherCodeToText(61), 'hujan');
  assert.equal(weatherCodeToText(95), 'badai petir');
});

test('deteksi intent data terbaru', () => {
  assert.equal(wantsWeather('cuaca jakarta hari ini'), true);
  assert.equal(wantsSearch('siapa presiden sekarang'), true);
  assert.equal(wantsSocial('tren di x ada apa'), true);
  assert.equal(wantsWeather('halo'), false);
});

test('buildContext selalu menyisipkan waktu WIB', async () => {
  const fetchMock = makeFetch({});
  const context = await buildContext('halo', {
    fetch: fetchMock.fetch,
    now: () => NOW,
    searchUrl: '',
    socialFeeds: [],
  });
  assert.match(context.lines[0], /Waktu sekarang \(WIB\)/);
  assert.match(context.lines[0], /Sabtu/);
  assert.equal(fetchMock.calls.length, 0);
});

test('buildContext mengambil cuaca Jakarta', async () => {
  const fetchMock = makeFetch({
    'https://api.open-meteo.com/v1/forecast': {
      json: { current: { temperature_2m: 29, weather_code: 61, wind_speed_10m: 8 } },
    },
  });
  const context = await buildContext('cuaca jakarta gimana', {
    fetch: fetchMock.fetch,
    now: () => NOW,
    searchUrl: '',
    socialFeeds: [],
  });
  assert.match(context.lines.join('\n'), /29°C/);
  assert.match(context.lines.join('\n'), /hujan/);
});

test('buildContext memakai cache cuaca 60 detik', async () => {
  const fetchMock = makeFetch({
    'https://api.open-meteo.com/v1/forecast': {
      json: { current: { temperature_2m: 30, weather_code: 0, wind_speed_10m: 4 } },
    },
  });
  const deps = {
    fetch: fetchMock.fetch,
    now: () => NOW,
    cache: createCache(60000, () => NOW),
    searchUrl: '',
    socialFeeds: [],
  };
  await buildContext('cuaca', deps);
  await buildContext('suhu', deps);
  assert.equal(fetchMock.calls.length, 1);
});

test('buildContext mengambil hasil pencarian web', async () => {
  const fetchMock = makeFetch({
    'https://search.example': {
      json: {
        web: {
          results: [{ title: 'Presiden RI', url: 'https://example.com/presiden', description: 'Fakta terbaru.' }],
        },
      },
    },
  });
  const context = await buildContext('siapa presiden sekarang', {
    fetch: fetchMock.fetch,
    now: () => NOW,
    searchUrl: 'https://search.example?q={query}',
    searchApiKey: 'secret',
    socialFeeds: [],
  });
  assert.match(context.lines.join('\n'), /Presiden RI/);
  assert.match(fetchMock.calls[0].options.headers.Authorization, /Bearer/);
});

test('buildContext mengambil feed RSS X/Threads', async () => {
  const xml = '<rss><channel>'
    + '<item><title><![CDATA[Tren pagi]]></title><description><![CDATA[Ramai dibahas]]></description><link>https://x.example/post/1</link></item>'
    + '</channel></rss>';
  const fetchMock = makeFetch({ 'https://rss.example/x': { text: xml } });
  const context = await buildContext('apa tren di x', {
    fetch: fetchMock.fetch,
    now: () => NOW,
    searchUrl: '',
    socialFeeds: ['https://rss.example/x'],
  });
  assert.match(context.lines.join('\n'), /Tren pagi/);
  assert.match(context.lines.join('\n'), /x\.example\/post\/1/);
});

test('buildContext tidak mengakses jaringan tanpa sumber dikonfigurasi', async () => {
  const fetchMock = makeFetch({});
  const context = await buildContext('siapa presiden sekarang tren x', {
    fetch: fetchMock.fetch,
    now: () => NOW,
    searchUrl: '',
    socialFeeds: [],
  });
  assert.equal(fetchMock.calls.length, 0);
  assert.match(context.lines.at(-1), /katakan tidak tahu/);
});
