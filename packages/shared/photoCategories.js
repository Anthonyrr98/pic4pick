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

// Editors, gallery cards and the lightbox resolve the same stock. A blank
// field must not hide a legacy tag, and an old tag must not override an edit.
export function getFilmStockFromPhoto(photo) {
  for (const value of [photo?.filmStock, photo?.film_stock]) {
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  if (!photo?.tags) return '';
  const tags = Array.isArray(photo.tags) ? photo.tags : String(photo.tags).split(',');
  for (const entry of tags) {
    const match = /^film_stock:(.+)$/i.exec(String(entry).trim());
    if (match) return match[1].trim();
  }
  return '';
}

// Older uploads sometimes kept the default category alongside a stock tag.
// Explicitly switching away from film removes both the field and the tag.
export function getPhotoClassification(photo) {
  const filmStock = getFilmStockFromPhoto(photo);
  return { category: filmStock ? 'film' : normalizePhotoCategory(photo?.category), filmStock };
}
