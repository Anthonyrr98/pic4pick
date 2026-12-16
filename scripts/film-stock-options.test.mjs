import assert from 'node:assert/strict';
import test from 'node:test';
import { collectFilmStockOptions } from '../src/utils/filmStockOptions.js';
import { getFilmStockFromPhoto, normalizePhotoCategory } from '../packages/shared/photoCategories.js';

test('film categories survive spelling and whitespace variations when editing older photos', () => {
  for (const category of ['胶片', '  胶片 ', 'film', ' FILM ']) {
    assert.equal(normalizePhotoCategory(category), 'film');
  }
  assert.equal(normalizePhotoCategory('精选'), 'latest');
  assert.equal(normalizePhotoCategory('nearby'), 'nearby');
});

test('stock resolution prefers current fields and falls back to the first nonempty legacy tag', () => {
  const photos = [
    { filmStock: '  Fuji C200  ', film_stock: 'Kodak Gold 200', tags: 'film_stock:旧胶卷' },
    { filmStock: '   ', film_stock: 'Kodak Gold 200', tags: 'film_stock:旧胶卷' },
    { film_stock: ' ', tags: '旅行, film_stock: , FILM_STOCK: FUJIFILM SIMPLE ACE 400  ' },
    { tags: ['上海', 'film_stock:富士一次性相机'] },
  ];
  const expected = ['Fuji C200', 'Kodak Gold 200', 'FUJIFILM SIMPLE ACE 400', '富士一次性相机'];
  assert.deepEqual(photos.map(getFilmStockFromPhoto), expected);
  assert.deepEqual(collectFilmStockOptions(photos), expected);
  assert.equal(getFilmStockFromPhoto({ tags: 'Fuji C200, 旅行' }), '');
  assert.equal(getFilmStockFromPhoto({ filmStock: 42 }), '');
  assert.equal(getFilmStockFromPhoto(null), '');
});

test('film-stock history includes saved photos and legacy tags without duplicates', () => {
  assert.deepEqual(collectFilmStockOptions([
    { filmStock: 'Fuji C200' },
    { film_stock: 'Kodak Gold 200' },
    { tags: '旅行, film_stock:FUJIFILM SIMPLE ACE 400' },
    { tags: ['街头', 'FILM_STOCK:Kodak Portra 400'] },
    '  fuji c200 ', '', null, { filmStock: 42 },
  ]), ['Fuji C200', 'Kodak Gold 200', 'FUJIFILM SIMPLE ACE 400', 'Kodak Portra 400']);
});

test('invalid stored history does not prevent opening the form', () => {
  for (const value of [null, 'not an array', {}, 42]) {
    assert.deepEqual(collectFilmStockOptions(value), []);
  }
});
