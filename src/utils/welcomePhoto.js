import { getPublicPhotoSource } from './galleryPhotoSource';
import { getApiUrl } from './apiUrl';
import { readWelcomePhoto, storeWelcomePhoto } from './welcomeCache';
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

export async function loadArtwork(src, signal) {
  const image = new Image();
  image.referrerPolicy = 'no-referrer';
  image.fetchPriority = signal ? 'low' : 'high';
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

function matches(image, portrait) {
  return portrait ? image.height > image.width : image.width > image.height;
}

async function decodePhoto(blob, portrait, signal) {
  const url = URL.createObjectURL(blob);
  try {
    const image = await loadArtwork(url, signal);
    return matches(image, portrait) ? image : null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

// The current opening only reads local bytes. Never wait for the gallery or
// replace an image after the visitor has already seen it.
export async function currentWelcomePhoto(portrait) {
  const source = getPublicPhotoSource();
  if (source && document.documentElement.dataset.welcome === 'cached') {
    let deadline;
    try {
      const cached = await Promise.race([
        readWelcomePhoto(portrait, source.url),
        new Promise(resolve => { deadline = setTimeout(() => resolve(null), 150); }),
      ]);
      if (cached) {
        const photo = await decodePhoto(cached.blob, portrait);
        if (photo) return { photo, id: cached.id };
      }
    } catch { /* Missing, blocked or damaged cache. */ }
    finally { clearTimeout(deadline); }
  }
  document.documentElement.dataset.welcome = 'mountains';
  return { photo: await loadArtwork('/welcome-mountains.webp'), id: null };
}

async function preparePhoto(source, portrait, currentId, signal) {
  // Share the gallery's in-flight, approved and visible list. The list has no
  // dimensions, so sample tiny previews without loading full photos to guess.
  const result = await source.load();
  const pool = result.rows.filter(row => row.id !== currentId && photoSource(row));
  for (let batch = 0; batch < 4 && pool.length; batch++) {
    signal.throwIfAborted();
    const candidates = [];
    while (pool.length && candidates.length < 3) {
      const [row] = pool.splice(Math.floor(Math.random() * pool.length), 1);
      candidates.push(row);
    }
    const choice = await Promise.any(candidates.map(async row => {
      const preview = await loadArtwork(imageUrl(photoSource(row), 120, true), signal);
      if (!matches(preview, portrait)) throw new Error('Wrong orientation');
      return row;
    })).catch(() => null);
    if (!choice) continue;
    let blob;
    try {
      const response = await fetch(imageUrl(photoSource(choice), portrait ? 1080 : 1800), {
        signal, credentials: 'omit', priority: 'low', referrerPolicy: 'no-referrer',
      });
      if (!response.ok) continue;
      blob = await response.blob();
      if (!await decodePhoto(blob, portrait, signal)) continue;
    } catch {
      signal.throwIfAborted();
      continue;
    }
    await storeWelcomePhoto(portrait, source, choice, blob);
    return;
  }
}

// This work belongs to the page, so it can finish after the intro unmounts.
export async function prepareNextWelcomePhoto(portrait, currentId) {
  const source = getPublicPhotoSource();
  if (!source || !window.indexedDB) return;
  const request = new AbortController();
  const deadline = setTimeout(() => request.abort(), 15000);
  try {
    await preparePhoto(source, portrait, currentId, request.signal);
  } finally {
    clearTimeout(deadline);
    request.abort();
  }
}
