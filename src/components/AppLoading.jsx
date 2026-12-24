import { useEffect, useRef } from 'react';
import { INTRO_MOTION } from '../constants/motionPresets';
import { CELL, createWelcomeParticles } from '../utils/welcomeParticles';
import { loadArtwork, randomWelcomePhoto } from '../utils/welcomePhoto';

export function AppLoading() {
  return (
    <div className="app-loading-screen" role="status" aria-label="正在加载">
      <span className="explore-map-loading-dial" aria-hidden="true" />
    </div>
  );
}

// Match WelcomeSurface on iOS. The still and the grains use the same pixel grid.
function preparePoster(canvas, photo, wordmark, fallback) {
  const { clientWidth: w, clientHeight: h } = canvas;
  const scale = Math.min(2, Math.sqrt(1_400_000 / (w * h)));
  const fit = size => Math.max(1, Math.round(size * scale / CELL)) * CELL;
  canvas.width = fit(w);
  canvas.height = fit(h);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.setTransform(canvas.width / w, 0, 0, canvas.height / h, 0, 0);
  ctx.imageSmoothingQuality = 'high';

  // Tint the transparent signature first, then paint the photograph behind it.
  const landscape = w > h;
  const width = Math.min(276, w * 311 / 375);
  const height = width * 520 / 1496;
  const top = landscape ? (h - height) / 2 : Math.max(72, h * 106 / 812);
  ctx.drawImage(wordmark, (w - width) / 2, top, width, height);
  ctx.globalCompositeOperation = 'source-in';
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, w, h);
  if (!photo) return;
  ctx.globalCompositeOperation = 'destination-over';
  if (landscape) {
    ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
    ctx.fillRect(0, 0, w, h);
  } else if (!fallback) {
    // Keep the fine white strokes legible on bright skies and snow.
    const shade = ctx.createLinearGradient(0, 0, 0, top + height * 2);
    shade.addColorStop(0, 'rgba(0, 0, 0, 0.44)');
    shade.addColorStop(0.6, 'rgba(0, 0, 0, 0.32)');
    shade.addColorStop(1, 'transparent');
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, w, h);
  }
  const cover = Math.max(w / photo.width, h / photo.height);
  const mw = photo.width * cover, mh = photo.height * cover;
  ctx.drawImage(photo, (w - mw) / 2, (h - mh) / 2, mw, mh);

  const frame = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const render = createWelcomeParticles(frame);
  return (progress, reduceMotion) => {
    render(progress, reduceMotion);
    ctx.putImageData(frame, 0, 0);
  };
}

export function AppIntro({ reveal, onPlayed, onComplete }) {
  const canvas = useRef(null);
  const draw = useRef(null);
  const progress = useRef(0);

  useEffect(() => {
    const element = canvas.current;
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
    const stopMotion = () => { if (preference.matches) onComplete(); };
    preference.addEventListener('change', stopMotion);
    let disposed = false;
    let observer;
    // An unavailable image or canvas must never trap visitors on the cover.
    let timer = setTimeout(onComplete, 5000);
    const request = new AbortController();
    let deadline;
    const timeout = new Promise(resolve => {
      deadline = setTimeout(() => { request.abort(); resolve(null); }, 3000);
    });
    const portrait = element.clientHeight > element.clientWidth;
    const choice = Promise.race([randomWelcomePhoto(portrait, request.signal).catch(() => null), timeout]);
    loadArtwork('/loa-loading.webp')
      .then(async wordmark => {
        if (disposed) return;
        if (element.clientWidth && element.clientHeight) preparePoster(element, null, wordmark);
        const selected = await choice;
        clearTimeout(deadline);
        request.abort();
        if (disposed) return;
        const photo = selected ?? await loadArtwork('/welcome-mountains.webp');
        if (disposed) return;
        observer = new ResizeObserver(() => {
          if (disposed || !element.clientWidth || !element.clientHeight) return;
          try {
            const paint = preparePoster(element, photo, wordmark, !selected);
            if (!draw.current) {
              clearTimeout(timer);
              timer = setTimeout(onPlayed, INTRO_MOTION.hold * 1000);
            }
            draw.current = value => paint(value, preference.matches);
            if (progress.current) draw.current(progress.current);
          } catch {
            onComplete();
          }
        });
        observer.observe(element);
      })
      .catch(() => { if (!disposed) onComplete(); });
    return () => {
      disposed = true;
      request.abort();
      clearTimeout(deadline);
      clearTimeout(timer);
      observer?.disconnect();
      preference.removeEventListener('change', stopMotion);
      draw.current = null;
    };
  }, [onPlayed, onComplete]);

  // Start on the same commit as the gallery entrance. Background tabs and
  // slow frames shouldn't consume the entire dissolve in one step.
  useEffect(() => {
    if (!reveal) return;
    let previous;
    let frame;
    const tick = now => {
      if (previous !== undefined) {
        const delta = Math.min(1000 / 30, now - previous);
        progress.current += delta / (INTRO_MOTION.dissolve * 1000);
      }
      previous = now;
      if (progress.current >= 1) {
        onComplete();
        return;
      }
      draw.current(progress.current);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [reveal, onComplete]);

  return <canvas ref={canvas} role="img" aria-label="见远方"
    className={`app-loading-screen app-intro${reveal ? ' is-revealing' : ''}`} />;
}
