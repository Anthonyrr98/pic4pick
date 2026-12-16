/**
 * 照片排序和筛选逻辑
 */

import { GalleryPhoto } from './photoDataUtils';
import { getTimeValue } from './timeUtils';

export type FilterType = 'latest' | 'film' | 'random' | 'nearby' | 'far';

export interface BrowserLocation {
  lat: number;
  lon: number;
}

// 按最新排序
const sortByLatest = (list: GalleryPhoto[]): GalleryPhoto[] =>
  [...list].sort((a, b) => getTimeValue(b) - getTimeValue(a));

// 按胶片筛选（仅返回胶片相关照片）
const sortByFilm = (list: GalleryPhoto[]): GalleryPhoto[] => {
  return sortByLatest(
    list.filter((photo) => {
      const category = String(photo.category || '').trim().toLowerCase();
      return category === 'film' || category === '胶片';
    })
  );
};

// Shuffle IDs once per visit. Counts and metadata still come from the live rows.
export const createRandomOrder = (list: GalleryPhoto[]): Map<string, number> => {
  const shuffled = list.map(photo => photo.id);
  for (let i = shuffled.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return new Map(shuffled.map((id, index) => [id, index]));
};

// 添加距离信息
const withDistance = (
  list: GalleryPhoto[],
  browserLocation: BrowserLocation | null,
  calculateDistance: (lat1: number, lon1: number, lat2: number, lon2: number) => number
): Array<GalleryPhoto & { _distance: number }> => {
  if (!browserLocation) return [];
  return list
    .filter((p) => p.latitude != null && p.longitude != null)
    .map((p) => ({
      ...p,
      _distance: calculateDistance(
        browserLocation.lat,
        browserLocation.lon,
        p.latitude!,
        p.longitude!
      ),
    }));
};

// 按附近排序（从近到远）
const sortByNearby = (
  list: GalleryPhoto[],
  browserLocation: BrowserLocation | null,
  calculateDistance: (lat1: number, lon1: number, lat2: number, lon2: number) => number
): GalleryPhoto[] => {
  const withDist = withDistance(list, browserLocation, calculateDistance);
  if (withDist.length === 0) return sortByLatest(list);
  return withDist.sort((a, b) => a._distance - b._distance);
};

// 按远方排序（从远到近）
const sortByFar = (
  list: GalleryPhoto[],
  browserLocation: BrowserLocation | null,
  calculateDistance: (lat1: number, lon1: number, lat2: number, lon2: number) => number
): GalleryPhoto[] => {
  const withDist = withDistance(list, browserLocation, calculateDistance);
  if (withDist.length === 0) return sortByLatest(list);
  return withDist.sort((a, b) => b._distance - a._distance);
};

// 主筛选函数
export const filterAndSortPhotos = (
  allPhotos: GalleryPhoto[],
  filterType: FilterType,
  browserLocation: BrowserLocation | null,
  calculateDistance: (lat1: number, lon1: number, lat2: number, lon2: number) => number,
  randomOrder?: ReadonlyMap<string, number> | null
): GalleryPhoto[] => {
  if (!allPhotos || allPhotos.length === 0) return [];

  switch (filterType) {
    case 'film':
      return sortByFilm(allPhotos);
    case 'latest':
      return sortByLatest(allPhotos);
    case 'random': {
      const ranks = randomOrder ?? createRandomOrder(allPhotos);
      // Newly published photos follow the current sequence until the next shuffle.
      return [...allPhotos].sort((a, b) =>
        (ranks.get(a.id) ?? ranks.size) - (ranks.get(b.id) ?? ranks.size));
    }
    case 'nearby':
      return sortByNearby(allPhotos, browserLocation, calculateDistance);
    case 'far':
      return sortByFar(allPhotos, browserLocation, calculateDistance);
    default:
      return sortByLatest(allPhotos);
  }
};

