import assert from 'node:assert/strict';
import test from 'node:test';
import { collectFilmStockOptions } from '../src/utils/filmStockOptions.js';
import {
  FILM_STOCK_PRESETS, getFilmStockFromPhoto, normalizeFilmStockName, normalizePhotoCategory,
} from '../packages/shared/photoCategories.js';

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
  const expected = ['Fuji C200', 'Kodak Gold 200', 'FUJIFILM SIMPLE ACE 400', 'FUJIFILM SIMPLE ACE 400'];
  assert.deepEqual(photos.map(getFilmStockFromPhoto), expected);
  assert.deepEqual(collectFilmStockOptions(photos), ['Fuji C200', 'Kodak Gold 200', 'FUJIFILM SIMPLE ACE 400']);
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

test('Chinese aliases and spelling variants resolve to official English stock names', () => {
  for (const [input, expected] of [
    ['柯达全能 400', 'Kodak UltraMax 400'],
    ['科达全能400', 'Kodak UltraMax 400'],
    ['  kodak  ultra  max  400 ', 'Kodak UltraMax 400'],
    ['富士一次性相机', 'FUJIFILM SIMPLE ACE 400'],
    ['富士胶片一次性相机', 'FUJIFILM SIMPLE ACE 400'],
    ['Foma Pan 400 Action', 'FOMAPAN 400'],
    ['fujifilm c200', 'Fuji C200'],
  ]) {
    assert.equal(normalizeFilmStockName(input), expected, input);
    assert.equal(getFilmStockFromPhoto({ film_stock: input }), expected, input);
    assert.equal(getFilmStockFromPhoto({ tags: `film_stock:${input}` }), expected, input);
  }
  // Custom stocks stay as typed, only surrounding whitespace is removed.
  assert.equal(normalizeFilmStockName('  Kodak Portra 400  '), 'Kodak Portra 400');
  assert.equal(normalizeFilmStockName(''), '');
  assert.equal(normalizeFilmStockName(null), '');
});

test('history deduplicates legacy names under one official English option', () => {
  assert.deepEqual(collectFilmStockOptions([
    '柯达全能 400', '科达全能 400', 'Kodak UltraMax 400',
    '富士一次性相机', 'FUJIFILM SIMPLE ACE 400', '  fujifilm simple ace  ',
  ]), ['Kodak UltraMax 400', 'FUJIFILM SIMPLE ACE 400']);
  assert.deepEqual(FILM_STOCK_PRESETS, [
    'Kodak UltraMax 400', 'FOMAPAN 400', 'FUJIFILM SIMPLE ACE 400', 'Fuji C200', 'Kodak Gold 200',
  ]);
  assert.ok(FILM_STOCK_PRESETS.every(name => !/[\u4e00-\u9fff]/.test(name)));
});
