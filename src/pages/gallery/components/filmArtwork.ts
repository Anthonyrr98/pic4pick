import { useState } from 'react';

export const filmDesktop = '/images/film-desktop.png';
export const filmControls = '/film-frames/35mm-controls.png';

// Only the seven bundled artworks are cached here, never user photos.
const missed = new Set<string>();
const warmed = new Set<string>();
const pending = new Map<string, Promise<void>>();
const preferred = (png: string) => missed.has(png) ? png : png.replace(/\.png$/, '.webp');

// SVG <image> has no srcSet. Retry the supplied PNG once per artwork and
// remember the choice for the next grid card, orientation or lightbox.
export function useFilmArtwork(png: string) {
  const [fallback, setFallback] = useState('');
  const href = fallback === png ? png : preferred(png);
  return {
    href,
    onError: href === png ? undefined : () => {
      missed.add(png);
      setFallback(png);
    },
  };
}

async function loadArtwork(png: string, speculative: boolean) {
  const image = new Image();
  if (speculative) image.fetchPriority = 'low';
  const src = preferred(png);
  image.src = src;
  try {
    await image.decode();
  } catch {
    if (src === png) return;
    missed.add(png);
    if (png === filmDesktop) {
      document.documentElement.style.setProperty('--film-desktop', 'url("' + png + '")');
    }
    image.src = png;
    // Neither a damaged border nor a missing fallback may block the photo.
    await image.decode().catch(() => {});
  }
}

export function decodeArtwork(png: string, speculative = false) {
  const active = pending.get(png);
  if (active) return active;
  const request = loadArtwork(png, speculative).finally(() => pending.delete(png));
  pending.set(png, request);
  return request;
}

export function warmArtwork(png: string) {
  if (warmed.has(png)) return;
  warmed.add(png);
  void decodeArtwork(png, true);
}
