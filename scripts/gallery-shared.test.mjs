import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const bundle = await build({
  stdin: {
    resolveDir: fileURLToPath(new URL('../', import.meta.url)),
    contents: `
      export { normalizeLngLat, calculateDistance } from './packages/shared/geoUtils';
      export { mapSupabaseRowToGalleryPhoto } from './packages/shared/photoMapper';
      export { buildPhotosByLocation } from './packages/shared/photoDataUtils';
      export { getFilmStockFromPhoto } from './packages/shared/photoCategories';
      export { getFilmFrameStock } from './src/pages/gallery/components/FilmFrame';
      export { getShotTimeInfo } from './packages/shared/timeUtils';
      export { createRandomOrder, filterAndSortPhotos } from './packages/shared/photoFilterUtils';
    `,
  },
  bundle: true, write: false, format: 'esm', platform: 'node',
});
const {
  normalizeLngLat, calculateDistance, mapSupabaseRowToGalleryPhoto: mapPhoto,
  buildPhotosByLocation, getFilmStockFromPhoto, getFilmFrameStock, getShotTimeInfo,
  createRandomOrder, filterAndSortPhotos,
} = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].contents).toString('base64')}`);

test('missing and invalid coordinates never become a map pin at zero', () => {
  for (const value of [null, undefined, '', '  ', 'invalid', NaN, Infinity]) {
    assert.equal(normalizeLngLat(value, 0), null);
    assert.equal(normalizeLngLat(0, value), null);
  }
  assert.equal(normalizeLngLat(91, 120), null);
  assert.equal(normalizeLngLat(30, -181), null);

  const missing = mapPhoto({ id: 'missing', latitude: null, longitude: 0 });
  assert.equal(missing.latitude, null);
  assert.equal(missing.longitude, null);
  const origin = mapPhoto({ id: 'origin', latitude: 0, longitude: '0' });
  const groups = buildPhotosByLocation([missing, origin]);
  assert.equal(groups.length, 1);
  assert.deepEqual(groups[0].photos, [origin]);
  assert.deepEqual([groups[0].lat, groups[0].lng], [0, 0]);
});

test('mapping keeps Iceland in place and swaps an out-of-range latitude', () => {
  const iceland = mapPhoto({ latitude: '64.1466', longitude: '-21.9426' });
  assert.deepEqual([iceland.latitude, iceland.longitude], [64.1466, -21.9426]);
  const beijing = mapPhoto({ latitude: '116.4074', longitude: '39.9042' });
  assert.deepEqual([beijing.latitude, beijing.longitude], [39.9042, 116.4074]);
});

test('EXIF fields remain empty unless the source provides them', () => {
  const exif = {
    focal: '35mm', aperture: 'f/2', shutter: '1/60', iso: '400', camera: 'FM2', lens: 'Nikkor',
  };
  const empty = mapPhoto({});
  const saved = mapPhoto(exif);
  for (const [field, value] of Object.entries(exif)) {
    assert.equal(empty[field], '', field);
    assert.equal(saved[field], value, field);
  }
});

test('film filtering and frames respect saved stocks and legacy tags', () => {
  const digital = mapPhoto({ id: 'digital', category: 'latest' });
  for (const [category, film_stock, tags, expectedStock, frame] of [
    ['胶片', 'Fuji C200', 'film_stock:Kodak Gold 200', 'Fuji C200', 'fuji-c200'],
    ['film', null, '旅行, film_stock:Kodak Gold 200', 'Kodak Gold 200', 'kodak-gold-200'],
    ['胶片', '富士一次性相机', '', '富士一次性相机', 'fuji-simple-ace'],
    ['FILM', ' ', 'film_stock:FUJIFILM SIMPLE ACE 400', 'FUJIFILM SIMPLE ACE 400', 'fuji-simple-ace'],
    [null, null, ['旅行', 'film_stock:Fuji C200'], 'Fuji C200', 'fuji-c200'],
    ['latest', '', 'film_stock:Kodak Gold 200', 'Kodak Gold 200', 'kodak-gold-200'],
  ]) {
    const film = mapPhoto({ id: 'film', category, film_stock, tags });
    assert.equal(film.category, 'film');
    assert.equal(film.filmStock, expectedStock);
    assert.deepEqual(filterAndSortPhotos([digital, film], 'film', null, calculateDistance), [film]);
    const stock = getFilmStockFromPhoto(film);
    assert.equal(stock, expectedStock);
    assert.equal(getFilmFrameStock(stock), frame);
  }
});

test('SQL dates keep their calendar day west of UTC while timestamps use local time', () => {
  const previousTZ = process.env.TZ;
  try {
    process.env.TZ = 'America/Los_Angeles';
    const year = new Date().getFullYear();
    assert.deepEqual(getShotTimeInfo(`${year}-01-01`), {
      yearsAgoText: '今年', dateText: `${year}年1月1日`,
    });
    assert.deepEqual(getShotTimeInfo(`${year}-01-01T00:00:00Z`), {
      yearsAgoText: '1 年前', dateText: `${year - 1}年12月31日`,
    });
  } finally {
    if (previousTZ === undefined) delete process.env.TZ;
    else process.env.TZ = previousTZ;
  }
});

test('invalid dates do not silently roll into the next month', () => {
  assert.equal(getShotTimeInfo('2024-02-29').dateText, '2024年2月29日');
  assert.deepEqual(getShotTimeInfo('2023-02-29'), {
    yearsAgoText: '未知', dateText: '拍摄日期格式不正确',
  });
});

test('random order survives likes, removes absent photos and appends new photos', (t) => {
  t.mock.method(Math, 'random', () => 0);
  const photos = ['a', 'b', 'c'].map(id => mapPhoto({ id, likes: 0 }));
  const order = createRandomOrder(photos);
  const show = rows => filterAndSortPhotos(rows, 'random', null, calculateDistance, order);
  const ids = rows => rows.map(photo => photo.id);
  assert.deepEqual(ids(show(photos)), ['b', 'c', 'a']);
  assert.deepEqual(ids(photos), ['a', 'b', 'c']);

  const liked = { ...photos[1], likes: 1 };
  const refreshed = show([photos[2], liked, photos[0]]);
  assert.deepEqual(ids(refreshed), ['b', 'c', 'a']);
  assert.equal(refreshed[0].likes, 1);

  const updated = show([mapPhoto({ id: 'd' }), photos[0], liked]);
  assert.deepEqual(ids(updated), ['b', 'a', 'd']);
});
