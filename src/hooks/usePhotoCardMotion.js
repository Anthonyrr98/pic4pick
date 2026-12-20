import { gsap } from 'gsap';
import { useGSAP } from '@gsap/react';
import { HOVER_MOTION } from '../constants/motionPresets';

gsap.registerPlugin(useGSAP);

const options = { duration: HOVER_MOTION.duration, ease: HOVER_MOTION.ease };

// Delegate input once per grid. A departing card can ease back alongside the
// newly hovered one, or resume from its current pose if the pointer returns.
export function useCardHover(rootRef, enabled, selector, createMotion, filmFrames = false) {
  useGSAP(() => {
    const root = rootRef.current;
    if (!enabled || !root) return;
    const desktop = selector === '.curation-card' ? '(min-width: 769px) and ' : '';
    const preference = window.matchMedia(desktop + '(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)');
    const live = new Map();
    let active;
    const release = controller => {
      if (controller === active) active = null;
      live.delete(controller.card);
      controller.context.revert();
      delete controller.card.dataset.motionHover;
    };
    const reset = () => live.forEach(release);
    const enter = card => {
      // Read only once, before the card tilts. Re-entry reuses this rectangle.
      const rect = card.getBoundingClientRect();
      if (!rect.width || !rect.height) return null;
      const controller = { card, rect, context: gsap.context(() => {}, card) };
      const returned = () => { if (active !== controller) release(controller); };
      controller.context.add(() => {
        card.dataset.motionHover = '';
        controller.motion = createMotion(card, options, returned, filmFrames);
      });
      live.set(card, controller);
      return controller;
    };
    const leave = event => {
      if (!active || event?.relatedTarget instanceof Node && active.card.contains(event.relatedTarget)) return;
      const { motion } = active;
      active = null;
      motion.leave();
    };
    const move = event => {
      if (event.pointerType !== 'mouse' || !preference.matches || root.hasAttribute('data-layout-motion')) return;
      const card = event.target.closest(selector);
      if (!card || !root.contains(card)) return;
      if (active?.card !== card) {
        leave();
        active = live.get(card) || enter(card);
        if (!active) return;
        active.motion.enter();
      }
      const { rect, motion } = active;
      const x = Math.max(-1, Math.min(1, (event.clientX - rect.left) * 2 / rect.width - 1));
      const y = Math.max(-1, Math.min(1, (event.clientY - rect.top) * 2 / rect.height - 1));
      motion.move?.(x, y);
    };
    const mutations = new MutationObserver(() => {
      for (const controller of live.values()) {
        const { card, motion } = controller;
        if (!root.contains(card) || motion.image && !card.contains(motion.image)) release(controller);
      }
    });
    let bounds;
    const resize = new ResizeObserver(([{ contentRect }]) => {
      // The first notification establishes a baseline, not a resize.
      if (bounds && (bounds.width !== contentRect.width || bounds.height !== contentRect.height)) reset();
      bounds = contentRect;
    });
    mutations.observe(root, { childList: true, subtree: true });
    resize.observe(root);
    const listeners = new AbortController();
    const { signal } = listeners;
    root.addEventListener('pointerover', move, { signal });
    root.addEventListener('pointermove', move, { signal });
    root.addEventListener('pointerout', leave, { signal });
    root.addEventListener('pointercancel', reset, { signal });
    root.addEventListener('gallerylayoutstart', reset, { signal });
    window.addEventListener('scroll', reset, { signal, capture: true });
    window.addEventListener('resize', reset, { signal });
    window.addEventListener('blur', reset, { signal });
    document.addEventListener('visibilitychange', reset, { signal });
    preference.addEventListener('change', reset, { signal });
    return () => {
      listeners.abort();
      mutations.disconnect();
      resize.disconnect();
      reset();
    };
  }, { scope: rootRef, dependencies: [enabled, selector, createMotion, filmFrames], revertOnUpdate: true });
}

function photoMotion(card, timing, returned, filmFrames) {
  // CSS composes hover with entry translation. Film images stay locked inside
  // their apertures, so a print only needs a lift and no parallax tweens.
  gsap.set(card, { '--motion-lift': '0px', willChange: 'transform' });
  const lift = gsap.quickTo(card, '--motion-lift', { ...timing, onComplete: returned });
  if (filmFrames) return { enter: () => lift(-HOVER_MOTION.filmLift), leave: () => lift(0) };
  const image = card.querySelector('img');
  gsap.set(card, { '--motion-rotate-x': '0deg', '--motion-rotate-y': '0deg' });
  const rx = gsap.quickTo(card, '--motion-rotate-x', timing);
  const ry = gsap.quickTo(card, '--motion-rotate-y', timing);
  const shiftX = image && gsap.quickTo(image, 'x', timing);
  const shiftY = image && gsap.quickTo(image, 'y', timing);
  const move = (x, y) => {
    rx(-y * HOVER_MOTION.photoTilt);
    ry(x * HOVER_MOTION.photoTilt);
    shiftX?.(-x * HOVER_MOTION.photoShift);
    shiftY?.(-y * HOVER_MOTION.photoShift);
  };
  return { image, move, enter: () => lift(-HOVER_MOTION.photoLift), leave: () => { move(0, 0); lift(0); } };
}

export function usePhotoCardMotion(rootRef, enabled, filmFrames) {
  useCardHover(rootRef, enabled, '.photo-card', photoMotion, filmFrames);
}
