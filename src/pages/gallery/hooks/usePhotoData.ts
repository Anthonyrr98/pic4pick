/**
 * 照片加载和点赞相关 Hooks
 */

import { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { Storage, STORAGE_KEYS } from '../../../utils/storage';
import { ensureHttps } from '../../../utils/urlUtils';
import { handleError, ErrorType } from '../../../utils/errorHandler';
import { getApiUrl } from '../../../utils/apiUrl';
import { GalleryPhoto } from '../utils/photoDataUtils';
import { getPhotoClassification } from '../../../utils/photoCategories';
import { getPublicPhotoSource, PUBLIC_PHOTOS_INVALIDATED_EVENT } from '../../../utils/galleryPhotoSource';
import { PUBLIC_PHOTO_CACHE_KEY, PUBLIC_PHOTO_REFRESH_INTERVAL_MS } from '../../../utils/publicPhotoData';
import { createLikeId, pendingLike, sendLike, type LikeOperation } from '../../../utils/photoLikeOperations';

// 从 localStorage 加载审核通过的作品
const loadApprovedPhotos = (): GalleryPhoto[] => {
  const photos = Storage.get(STORAGE_KEYS.APPROVED_PHOTOS, []);
  return (Array.isArray(photos) ? photos : []).map((photo: any) => ({
    ...photo,
    ...getPhotoClassification(photo),
    mood: photo.mood === '精选' ? '原创作品' : photo.mood,
    image: ensureHttps(photo.image || ''),
    thumbnail: ensureHttps(photo.thumbnail || photo.preview || ''),
    preview: ensureHttps(photo.preview || photo.thumbnail || ''),
  }));
};

// 映射 Supabase 数据到 Gallery 照片格式
export { mapSupabaseRowToGalleryPhoto } from '../../../../packages/shared/photoMapper';
import { mapSupabaseRowToGalleryPhoto } from '../../../../packages/shared/photoMapper';

// 加载照片数据
export const usePhotoData = (supabase: any) => {
  const source = supabase ? getPublicPhotoSource() : null;
  const [initialCache] = useState(() => source?.readCache());
  const [approvedPhotos, setApprovedPhotos] = useState<GalleryPhoto[]>(() => source
    ? (initialCache?.rows || []).map(mapSupabaseRowToGalleryPhoto) : loadApprovedPhotos());
  const [isPhotoDataLoading, setIsPhotoDataLoading] = useState(Boolean(supabase));
  const [lastPhotoDataLoadedAt, setLastPhotoDataLoadedAt] = useState<number | null>(initialCache?.fetchedAt || null);
  const [supabaseError, setSupabaseError] = useState('');
  const localApprovedPhotosSnapshotRef = useRef<string | null>(null);

  // 监听 localStorage 变化（非 Supabase 模式）
  useEffect(() => {
    if (supabase) return;

    const handleStorageChange = () => {
      const snapshot = window.localStorage.getItem(STORAGE_KEYS.APPROVED_PHOTOS) || '';
      if (snapshot === localApprovedPhotosSnapshotRef.current) return;

      localApprovedPhotosSnapshotRef.current = snapshot;
      const loaded = loadApprovedPhotos();
      setApprovedPhotos(loaded);
      setLastPhotoDataLoadedAt(Date.now());
      setIsPhotoDataLoading(false);
    };

    handleStorageChange();

    const handleStorageEvent = (event: StorageEvent) => {
      if (event.key && event.key !== STORAGE_KEYS.APPROVED_PHOTOS) return;
      handleStorageChange();
    };

    window.addEventListener('storage', handleStorageEvent);
    const interval = setInterval(handleStorageChange, 1000);

    return () => {
      window.removeEventListener('storage', handleStorageEvent);
      clearInterval(interval);
    };
  }, [supabase]);

  // 从 Supabase 加载数据
  useEffect(() => {
    if (!source) return;

    let isMounted = true;
    let generation = 0;
    let appliedAt: number | null = null;
    const applyCache = () => {
      const cached = source.readCache();
      setApprovedPhotos((cached?.rows || []).map(mapSupabaseRowToGalleryPhoto));
      setLastPhotoDataLoadedAt(cached?.fetchedAt || null);
      appliedAt = cached?.fetchedAt || null;
    };
    applyCache();

    const fetchApprovedFromSupabase = async () => {
      const requestGeneration = ++generation;
      setIsPhotoDataLoading(true);
      try {
        const result = await source.load();
        if (isMounted && requestGeneration === generation) {
          // A focus event can reuse the same snapshot. Preserve optimistic likes.
          if (result.fetchedAt !== appliedAt) {
            setApprovedPhotos(result.rows.map(mapSupabaseRowToGalleryPhoto));
            appliedAt = result.fetchedAt;
          }
          setSupabaseError('');
          setLastPhotoDataLoadedAt(result.fetchedAt);
        }
      } catch (error) {
        if (!isMounted || requestGeneration !== generation) return;
        const appError = handleError(error, {
          context: 'fetchApprovedFromSupabase',
          type: ErrorType.NETWORK,
        });
        const cached = source.readCache();
        if (!cached || cached.fetchedAt !== appliedAt) applyCache();
        setSupabaseError(`加载云端作品失败: ${appError.message}`);
      } finally {
        if (isMounted && requestGeneration === generation) {
          setIsPhotoDataLoading(false);
        }
      }
    };

    fetchApprovedFromSupabase();

    const refreshWhenActive = () => {
      if (document.visibilityState === 'visible') {
        fetchApprovedFromSupabase();
      }
    };
    const handleInvalidation = () => { applyCache(); fetchApprovedFromSupabase(); };
    const handleCacheChange = (event: StorageEvent) => {
      if (event.key && event.key !== PUBLIC_PHOTO_CACHE_KEY) return;
      generation += 1;
      source.invalidate({ persist: false });
      applyCache();
      setIsPhotoDataLoading(false);
      setSupabaseError('');
      if (!event.newValue) fetchApprovedFromSupabase();
    };

    window.addEventListener('focus', refreshWhenActive);
    document.addEventListener('visibilitychange', refreshWhenActive);
    window.addEventListener(PUBLIC_PHOTOS_INVALIDATED_EVENT, handleInvalidation);
    window.addEventListener('storage', handleCacheChange);
    const timer = window.setInterval(refreshWhenActive, PUBLIC_PHOTO_REFRESH_INTERVAL_MS);

    return () => {
      isMounted = false;
      window.removeEventListener('focus', refreshWhenActive);
      document.removeEventListener('visibilitychange', refreshWhenActive);
      window.removeEventListener(PUBLIC_PHOTOS_INVALIDATED_EVENT, handleInvalidation);
      window.removeEventListener('storage', handleCacheChange);
      window.clearInterval(timer);
    };
  }, [source]);

  return { approvedPhotos, setApprovedPhotos, isPhotoDataLoading, lastPhotoDataLoadedAt, supabaseError };
};

const readLikedPhotos = (fallback: string[] = []): string[] => {
  const saved = Storage.get(STORAGE_KEYS.LIKED_PHOTOS, fallback);
  return Array.isArray(saved) ? saved.filter(id => typeof id === 'string') : fallback;
};

// Keep pending feedback separate from the last confirmed list. A failed
// operation then rolls back without undoing a concurrent gallery refresh.
export function useLikePhoto(supabase: unknown, photos: GalleryPhoto[],
  setApprovedPhotos: React.Dispatch<React.SetStateAction<GalleryPhoto[]>>) {
  const [confirmed, setConfirmed] = useState(() => readLikedPhotos());
  const confirmedRef = useRef(confirmed);
  const [active, setActive] = useState(new Map<string, LikeOperation>());
  const [likeError, setLikeError] = useState('');
  const inFlight = useRef(new Set<string>());
  const retry = useRef(new Map<string, LikeOperation>());

  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (!event.key || event.key === STORAGE_KEYS.LIKED_PHOTOS) {
        confirmedRef.current = readLikedPhotos();
        setConfirmed(confirmedRef.current);
      }
      if (!event.key) retry.current.clear();
      else if (event.key.startsWith(STORAGE_KEYS.PENDING_LIKE_PREFIX)) retry.current.delete(event.key);
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, []);

  const handleToggleLike = useCallback(async (photo: GalleryPhoto) => {
    const id = photo?.id;
    if (!id || !supabase || inFlight.current.has(id)) return;
    const source = getPublicPhotoSource();
    const url = getApiUrl(`/api/v2/photos/${encodeURIComponent(id)}/likes`);
    const key = STORAGE_KEYS.PENDING_LIKE_PREFIX + url;
    const previous = pendingLike(retry.current.get(key) ?? Storage.get(key));
    const liked = confirmedRef.current.includes(id);
    const operation: LikeOperation = previous ?? {
      operationId: createLikeId(), delta: liked ? -1 : 1, createdAt: Date.now(),
    };
    inFlight.current.add(id);
    retry.current.set(key, operation);
    Storage.set(key, operation);
    // A resumed operation may already be included in the latest gallery count.
    if (!previous) setActive(prev => new Map(prev).set(id, operation));
    setLikeError('');
    try {
      const outcome = await sendLike(url, id, operation, Boolean(previous));
      if (outcome.kind === 'uncertain') {
        setLikeError('暂时无法确认点赞结果，请再次点击同一张照片的爱心重试。');
        return;
      }
      if (outcome.kind === 'confirmed') {
        const likedIds = new Set(confirmedRef.current);
        if (operation.delta === 1) likedIds.add(id);
        else likedIds.delete(id);
        const next = [...likedIds];
        confirmedRef.current = next;
        Storage.set(STORAGE_KEYS.LIKED_PHOTOS, next);
        setConfirmed(next);
        if (source && source === getPublicPhotoSource()) {
          source.confirmLikes(id, outcome.likes);
          setApprovedPhotos(rows => rows.map(row => row.id === id ? { ...row, likes: outcome.likes } : row));
        }
      } else {
        setLikeError('点赞更新失败，请稍后重试。');
      }
      retry.current.delete(key);
      if (pendingLike(Storage.get(key))?.operationId === operation.operationId) Storage.remove(key);
    } finally {
      setActive(prev => {
        const next = new Map(prev);
        next.delete(id);
        return next;
      });
      inFlight.current.delete(id);
    }
  }, [setApprovedPhotos, supabase]);

  const likedPhotoIds = useMemo(() => {
    const ids = new Set(confirmed);
    for (const [id, op] of active) {
      if (op.delta === 1) ids.add(id);
      else ids.delete(id);
    }
    return [...ids];
  }, [confirmed, active]);
  const approvedPhotos = useMemo(() => active.size ? photos.map(photo => {
    const op = active.get(photo.id);
    return op ? { ...photo, likes: Math.max(0, photo.likes + op.delta) } : photo;
  }) : photos, [active, photos]);

  return { approvedPhotos, likedPhotoIds, handleToggleLike, likeError };
}
