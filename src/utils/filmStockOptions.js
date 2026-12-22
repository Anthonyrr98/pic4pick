import { getFilmStockFromPhoto, normalizeFilmStockName } from './photoCategories.js';

// Include both current photo fields and film-stock tags from older uploads.
export function collectFilmStockOptions(entries = []) {
  const options = new Map();
  for (const entry of Array.isArray(entries) ? entries : []) {
    const name = normalizeFilmStockName(typeof entry === 'string' ? entry : getFilmStockFromPhoto(entry));
    if (!name) continue;
    const key = name.toLowerCase();
    if (!options.has(key)) options.set(key, name);
  }
  return [...options.values()];
}
