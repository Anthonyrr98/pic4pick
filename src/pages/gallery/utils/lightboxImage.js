import { getPreviewMediaSrcSet, getPreviewMediaUrl } from '../../../utils/urlUtils.js';

const LIGHTBOX_IMAGE_WIDTHS = [1080, 1600, 2000, 2400];
const LIGHTBOX_IMAGE_SIZES = '(max-width: 768px) calc(100vw - 24px), calc(100vw - 48px)';
const LIGHTBOX_PREVIEW = { width: 2000, quality: 94, preferOriginal: true };

// Use the same candidates for the visible image and its neighbors. Let the
// browser choose the actual width using the viewport, pixel ratio and cache.
export function getLightboxImageSource(photo, film) {
  if (!photo) return { src: '' };
  const src = getPreviewMediaUrl(photo, LIGHTBOX_PREVIEW);
  const srcSet = getPreviewMediaSrcSet(photo, LIGHTBOX_IMAGE_WIDTHS, LIGHTBOX_PREVIEW);
  return {
    src,
    srcSet: srcSet || undefined,
    sizes: srcSet ? (film ? '100vw' : LIGHTBOX_IMAGE_SIZES) : undefined,
    referrerPolicy: 'no-referrer',
    decoding: 'async',
  };
}

export function preloadLightboxNeighbors(photos, film, images = new Map()) {
  const connection = navigator.connection;
  const reducedData = window.matchMedia('(prefers-reduced-data: reduce)');
  const release = () => {
    for (const image of images.values()) {
      image.removeAttribute('src');
      image.removeAttribute('srcset');
    }
    images.clear();
  };
  const update = () => {
    if (document.hidden || connection?.saveData || reducedData.matches) {
      release();
      return;
    }
    if (images.size) return;
    for (const photo of photos) {
      const { src, srcSet, sizes, referrerPolicy, decoding } = getLightboxImageSource(photo, film);
      if (!src || images.has(src)) continue;
      const image = new Image();
      images.set(src, image);
      image.fetchPriority = 'low';
      image.decoding = decoding;
      image.referrerPolicy = referrerPolicy;
      if (srcSet) {
        image.sizes = sizes;
        image.srcset = srcSet;
      }
      image.src = src;
      // Avoid forcing full-resolution originals into memory. Failed speculative
      // previews still use the normal fallback chain when actually opened.
      if (srcSet) image.decode?.().catch(() => {});
    }
  };
  update();
  document.addEventListener('visibilitychange', update);
  connection?.addEventListener?.('change', update);
  reducedData.addEventListener('change', update);
  return () => {
    document.removeEventListener('visibilitychange', update);
    connection?.removeEventListener?.('change', update);
    reducedData.removeEventListener('change', update);
    release();
  };
}
