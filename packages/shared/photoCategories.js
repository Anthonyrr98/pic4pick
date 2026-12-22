export const PHOTO_CATEGORIES = [
  { id: 'latest', label: '最新' },
  { id: 'random', label: '随览' },
  { id: 'nearby', label: '附近' },
  { id: 'far', label: '远方' },
  { id: 'film', label: '胶片' },
];

// Read older photos without requiring a database migration or deleting their data.
export const normalizePhotoCategory = (category) => {
  const value = String(category || '').trim();
  if (value === '胶片' || value.toLowerCase() === 'film') return 'film';
  return !value || value === 'featured' || value === '精选' ? 'latest' : value;
};

// Official English stock names shown in upload/edit choices, gallery cards,
// details and the lightbox. Older uploads and the admin's saved history can
// still contain Chinese aliases; resolve them when reading or saving instead
// of rewriting stored rows, and keep the frame mapping in sync (FilmFrame.tsx).
export const FILM_STOCK_NAMES = {
  fujiC200: 'Fuji C200',
  kodakGold200: 'Kodak Gold 200',
  fujiSimpleAce: 'FUJIFILM SIMPLE ACE 400',
  fomapan400: 'FOMAPAN 400',
  kodakUltraMax400: 'Kodak UltraMax 400',
};

// Order used for the always-available upload/edit suggestions.
export const FILM_STOCK_PRESETS = [
  FILM_STOCK_NAMES.kodakUltraMax400,
  FILM_STOCK_NAMES.fomapan400,
  FILM_STOCK_NAMES.fujiSimpleAce,
  FILM_STOCK_NAMES.fujiC200,
  FILM_STOCK_NAMES.kodakGold200,
];

const filmStockKey = (value) => String(value ?? '').trim().toLowerCase().replace(/\s+/g, '');

const FILM_STOCK_ALIASES = new Map();
for (const [name, aliases] of [
  [FILM_STOCK_NAMES.fujiC200, ['fuji c200', 'fujic200', 'fujifilm c200', 'fujicolor c200', 'fuji color c200']],
  [FILM_STOCK_NAMES.kodakGold200, ['kodak gold 200', 'kodak gold200']],
  [FILM_STOCK_NAMES.fujiSimpleAce, [
    '富士一次性相机', '富士胶片一次性相机', 'fujifilm simple ace 400', 'fuji simple ace 400',
    'simple ace 400', 'fujifilm simple ace', 'fuji simple ace', 'simple ace',
  ]],
  [FILM_STOCK_NAMES.fomapan400, ['fomapan 400', 'foma pan 400', 'fomapan 400 action', 'foma pan 400 action']],
  [FILM_STOCK_NAMES.kodakUltraMax400, [
    '柯达全能 400', '科达全能 400', '全能 400', 'kodak ultramax 400', 'kodak ultra max 400', 'ultramax 400',
  ]],
]) {
  FILM_STOCK_ALIASES.set(filmStockKey(name), name);
  for (const alias of aliases) FILM_STOCK_ALIASES.set(filmStockKey(alias), name);
}

export function normalizeFilmStockName(value) {
  if (typeof value !== 'string') return '';
  const name = value.trim();
  if (!name) return '';
  return FILM_STOCK_ALIASES.get(filmStockKey(name)) || name;
}

// Editors, gallery cards and the lightbox resolve the same stock. A blank
// field must not hide a legacy tag, and an old tag must not override an edit.
export function getFilmStockFromPhoto(photo) {
  for (const value of [photo?.filmStock, photo?.film_stock]) {
    if (typeof value === 'string' && value.trim()) return normalizeFilmStockName(value);
  }
  if (!photo?.tags) return '';
  const tags = Array.isArray(photo.tags) ? photo.tags : String(photo.tags).split(',');
  for (const entry of tags) {
    const match = /^film_stock:(.+)$/i.exec(String(entry).trim());
    if (match) return normalizeFilmStockName(match[1]);
  }
  return '';
}

// Older uploads sometimes kept the default category alongside a stock tag.
// Explicitly switching away from film removes both the field and the tag.
export function getPhotoClassification(photo) {
  const filmStock = getFilmStockFromPhoto(photo);
  return { category: filmStock ? 'film' : normalizePhotoCategory(photo?.category), filmStock };
}

export const isFilmPhoto = (photo) => getPhotoClassification(photo).category === 'film';
