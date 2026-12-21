import { useRef } from 'react';
import { gsap } from 'gsap';
import { useGSAP } from '@gsap/react';
import { useEntryMotionReady } from '../contexts/EntryMotionContext';
import { FILM_MOTION } from '../constants/motionPresets';

gsap.registerPlugin(useGSAP);

// Loaded prints develop together as they enter the viewport. Seen IDs survive
// view changes, but not the grid's lifetime.
export function useFilmDevelopMotion(rootRef, active, filmFrames) {
  const seenRef = useRef(new Set());
  const ready = useEntryMotionReady();

  useGSAP((_context, contextSafe) => {
    const root = rootRef.current;
    if (!root || !active || !filmFrames || !ready) return;
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
    const observed = new Map();
    const visible = new Set();
    const running = new Map();
    const seen = seenRef.current;
    const keyOf = image => image.closest('[data-photo-id]')?.dataset.photoId;
    const release = image => {
      const frame = observed.get(image);
      if (!frame) return;
      const motion = running.get(image);
      if (motion) {
        running.delete(image);
        motion.timeline.kill();
        motion.layers.forEach(layer => layer.remove());
        image.style.removeProperty('opacity');
      }
      delete frame.dataset.filmPending;
      delete frame.dataset.filmDeveloping;
      observer.unobserve(image);
      observed.delete(image);
      visible.delete(image);
    };
    const reveal = contextSafe(image => {
      if (!visible.has(image) || running.has(image) || document.hidden || preference.matches
        || !image.classList.contains('loaded') || !image.complete || !image.naturalWidth) return;
      const key = keyOf(image);
      if (!key || seen.has(key) || !image.isConnected) { release(image); return; }
      seen.add(key);
      const frame = observed.get(image);
      // Crossfade a static negative so the original never changes filters.
      const layers = ['negative', 'emulsion', 'grain'].map(kind => {
        const layer = document.createElement('span');
        layer.className = `film-develop-layer film-develop-${kind}`;
        layer.setAttribute('aria-hidden', 'true');
        return layer;
      });
      const [negative, emulsion, grain] = layers;
      negative.style.backgroundImage = `url(${JSON.stringify(image.currentSrc || image.src)})`;
      frame.append(...layers);
      delete frame.dataset.filmPending;
      frame.dataset.filmDeveloping = '';
      gsap.set(image, { opacity: 0.65 });
      const timeline = gsap.timeline({
        defaults: { ease: FILM_MOTION.ease },
        onComplete: () => release(image),
      });
      running.set(image, { timeline, layers });
      timeline.to(negative, { opacity: 0, duration: FILM_MOTION.negativeDuration }, 0.15)
        .to(image, { opacity: 1, duration: FILM_MOTION.imageDuration }, 0.1)
        .to(emulsion, { opacity: 0, duration: FILM_MOTION.duration }, 0)
        .to(grain, { opacity: 0, duration: FILM_MOTION.grainDuration }, 0.4);
    });
    const observer = new IntersectionObserver(entries => {
      for (const { target: image, isIntersecting } of entries) {
        if (!observed.has(image)) continue;
        if (isIntersecting) { visible.add(image); reveal(image); }
        else { visible.delete(image); if (running.has(image)) release(image); }
      }
    });
    const register = image => {
      if (observed.has(image) || !root.contains(image)) return;
      const key = keyOf(image);
      if (!key || seen.has(key)) return;
      if (preference.matches) { seen.add(key); return; }
      // Prevent a full-colour flash before a cached print's first intersection.
      const frame = image.parentElement;
      frame.dataset.filmPending = '';
      observed.set(image, frame);
      observer.observe(image);
    };
    const unregister = image => {
      if (!root.contains(image)) release(image);
    };
    // Observe just added/removed image subtrees. A like, hover, skeleton update
    // or temporary development layer must never rescan the entire grid.
    const visit = (node, callback, removing = false) => {
      if (!(node instanceof Element)) return;
      if (removing ? observed.has(node) : node.matches('.film-negative > img')) callback(node);
      if (node.childElementCount) {
        for (const image of node.querySelectorAll(removing ? 'img' : '.film-negative > img')) callback(image);
      }
    };
    const mutations = new MutationObserver(records => {
      for (const record of records) {
        if (record.type === 'attributes') {
          if (observed.has(record.target)) reveal(record.target);
          continue;
        }
        for (const node of record.removedNodes) visit(node, unregister, true);
        for (const node of record.addedNodes) visit(node, register);
      }
    });
    mutations.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    const settle = () => {
      if (!preference.matches && !document.hidden) { visible.forEach(reveal); return; }
      for (const image of running.keys()) release(image);
      // Reduced motion must not replay skipped prints when switched back.
      if (preference.matches) for (const image of observed.keys()) {
        const key = keyOf(image); if (key) seen.add(key);
        release(image);
      }
    };
    const loaded = event => { if (observed.has(event.target)) reveal(event.target); };
    root.addEventListener('load', loaded, true);
    preference.addEventListener('change', settle);
    document.addEventListener('visibilitychange', settle);
    root.querySelectorAll('.film-negative > img').forEach(register);
    settle();
    return () => {
      observer.disconnect(); mutations.disconnect();
      root.removeEventListener('load', loaded, true);
      preference.removeEventListener('change', settle);
      document.removeEventListener('visibilitychange', settle);
      for (const image of observed.keys()) release(image);
    };
  }, { scope: rootRef, dependencies: [active, filmFrames, ready], revertOnUpdate: true });
}
