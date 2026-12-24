import { getPublicPhotoSource } from './galleryPhotoSource';
import { getApiUrl } from './apiUrl';
import { getOriginalMediaUrl, getDirectMediaUrl } from '../../packages/shared/mediaUrls.js';

const CURRENT_BUCKET = 'pic4pick.oss-cn-beijing.aliyuncs.com';
const LEGACY_BUCKET = 'websiteanthony.oss-cn-beijing.aliyuncs.com';

function photoSource(row) {
  const thumbnail = getDirectMediaUrl(row.thumbnail_url);
  // The legacy originals exceed the OSS processing limit. Their existing
  // 2560px previews also carry the orientation actually shown in the gallery.
  if (thumbnail.startsWith(`https://${LEGACY_BUCKET}/pic4pick/`)) return thumbnail;
  if (thumbnail.startsWith(`https://${CURRENT_BUCKET}/ore/hd/`)) return thumbnail;
  return getOriginalMediaUrl(row);
}

function imageUrl(src, width, probe = false) {
  const url = new URL(src, location.origin);
  const legacy = url.hostname === LEGACY_BUCKET;
  if (url.protocol !== 'https:' || (!legacy && url.hostname !== CURRENT_BUCKET)) return src;
  // Request WebP even for older BMP scans, which can be 18 MB each.
  url.searchParams.set('x-oss-process', `image/resize,w_${width},m_lfit/quality,q_${probe ? 60 : 82}/format,webp`);
  if (probe) return url.href;
  // Local development origins are not on the production OSS CORS allowlist.
  if (import.meta.env.DEV) return `/__welcome/${legacy ? 'legacy' : 'current'}${url.pathname}${url.search}`;
  if (legacy) return getApiUrl(`/api/media/proxy?url=${encodeURIComponent(src)}`);
  return url.href;
}

export async function loadArtwork(src, signal, probe = false) {
  const image = new Image();
  image.referrerPolicy = 'no-referrer';
  if (!probe && !src.startsWith('/')) image.crossOrigin = 'anonymous';
  image.fetchPriority = 'high';
  const cancel = () => image.removeAttribute('src');
  signal?.throwIfAborted();
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    image.src = src;
    await image.decode();
    return image;
  } finally {
    signal?.removeEventListener('abort', cancel);
  }
}

export async function randomWelcomePhoto(portrait, signal) {
  // Share the gallery's in-flight, approved and visible list. The list has no
  // dimensions, so sample tiny previews without loading full photos to guess.
  const result = await getPublicPhotoSource()?.load();
  const pool = result?.rows.map(photoSource).filter(Boolean) ?? [];
  const matches = image => portrait ? image.height > image.width : image.width > image.height;
  for (let batch = 0; batch < 4 && pool.length; batch++) {
    signal.throwIfAborted();
    const candidates = [];
    while (pool.length && candidates.length < 3) {
      const [src] = pool.splice(Math.floor(Math.random() * pool.length), 1);
      candidates.push(src);
    }
    const choice = await Promise.any(candidates.map(async src => {
      const preview = await loadArtwork(imageUrl(src, 120, true), signal, true);
      if (!matches(preview)) throw new Error('Wrong orientation');
      return src;
    })).catch(() => null);
    if (!choice) continue;
    const photo = await loadArtwork(imageUrl(choice, portrait ? 1080 : 1800), signal);
    if (matches(photo)) return photo;
  }
  throw new Error('No matching welcome photo');
}
