import type { GalleryPhoto } from './photoDataUtils';
import { getPhotoClassification } from './photoCategories';
import { normalizeLngLat } from './geoUtils';
const ensureHttps = (url: string) => url.replace(/^http:\/\//, 'https://');
export const mapSupabaseRowToGalleryPhoto = (row: any): GalleryPhoto => {
  const imageUrl = row.image_url || '';
  const thumbnailUrl = row.thumbnail_url || row.thumbnail || '';
  const tags = Array.isArray(row.tags) ? row.tags.join(', ') : row.tags || '';
  const mood = tags.split(',')[0]?.trim() || '原创作品';
  const coordinates = normalizeLngLat(row.latitude, row.longitude);

  return {
    id: row.id,
    title: row.title || '',
    country: row.country || '',
    location: row.location || '',
    ...getPhotoClassification(row),
    image: ensureHttps(imageUrl),
    focal: row.focal || '',
    aperture: row.aperture || '',
    shutter: row.shutter || '',
    iso: row.iso || '',
    camera: row.camera || '',
    lens: row.lens || '',
    mood: mood === '精选' ? '原创作品' : mood,
    latitude: coordinates?.lat ?? null,
    longitude: coordinates?.lng ?? null,
    altitude: row.altitude ?? null,
    tags,
    createdAt: row.created_at || row.createdAt || null,
    thumbnail: ensureHttps(thumbnailUrl),
    preview: thumbnailUrl ? ensureHttps(thumbnailUrl) : '',
    hidden: row.hidden ?? false,
    shotDate: row.shot_date || null,
    rating: typeof row.rating === 'number' ? row.rating : null,
    likes: typeof row.likes === 'number' ? row.likes : 0,
  };
};


