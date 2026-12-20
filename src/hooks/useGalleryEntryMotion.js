import { useLayoutEffect, useRef } from 'react';
import { gsap } from 'gsap';
import { useGSAP } from '@gsap/react';
import { useEntryMotionReady } from '../contexts/EntryMotionContext';
import { ENTRY_MOTION } from '../constants/motionPresets';

gsap.registerPlugin(useGSAP);

function useEntryMotion(rootRef, active, revision, kind) {
  const ready = useEntryMotionReady();
  const stateRef = useRef({ active, ready });
  const updateRef = useRef(null);
  useLayoutEffect(() => { stateRef.current = { active, ready }; }, [active, ready]);

  useGSAP((_context, contextSafe) => {
    const root = rootRef.current;
    if (!root) return;
    // Local to this mount lifecycle, including React StrictMode's setup replay.
    const seen = new Set();
    const running = new Set();
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
    const finish = () => { running.forEach(tween => tween.progress(1)); };
    const grid = kind === 'grid';
    const selector = grid ? ':scope > .photo-card' : '.app-header, #gallery-view .tab-strip';
    const update = contextSafe(() => {
      if (!stateRef.current.active || !stateRef.current.ready) { finish(); return; }
      const append = grid && seen.size > 0;
      const fresh = [...root.querySelectorAll(selector)].filter(node => {
        const key = grid ? node.dataset.photoId : node;
        if (seen.has(key)) return false;
        seen.add(key);
        // The print already has its own reveal. Keep the frame still.
        return !grid || !node.classList.contains('has-film-negative');
      });
      if (preference.matches || document.hidden || !fresh.length) return;
      // Reveal entire rows together. Read each new card only once, before the
      // first animation write, and don't delay photos appended while browsing.
      const delays = [];
      let lastTop;
      let delay = 0;
      const visible = grid ? fresh.filter(node => {
        const rect = node.getBoundingClientRect();
        if (rect.bottom <= 0 || rect.top >= window.innerHeight) return false;
        if (!append && lastTop != null && Math.abs(rect.top - lastTop) > 1) {
          delay = Math.min(ENTRY_MOTION.maxRowDelay, delay + ENTRY_MOTION.rowGap);
        }
        delays.push(delay);
        lastTop = rect.top;
        return true;
      }) : fresh;
      if (!visible.length) return;
      // Independent translate leaves the card transform available to hover/Flip.
      const from = append ? {} : { translate: `0px ${ENTRY_MOTION.offset}px` };
      const to = append ? {} : { translate: '0px 0px' };
      let tween;
      tween = gsap.fromTo(visible, { opacity: 0, ...from }, {
        opacity: 1, ...to,
        duration: append ? ENTRY_MOTION.append : ENTRY_MOTION.duration, ease: ENTRY_MOTION.ease,
        stagger: grid ? (index) => delays[index] : ENTRY_MOTION.headerGap,
        clearProps: append ? 'opacity' : 'opacity,translate',
        onComplete: () => running.delete(tween),
      });
      running.add(tween);
    });
    updateRef.current = update;
    update();
    const preferenceChanged = () => { if (preference.matches) finish(); };
    const visibilityChanged = () => { if (document.hidden) finish(); };
    preference.addEventListener('change', preferenceChanged);
    document.addEventListener('visibilitychange', visibilityChanged);
    root.addEventListener('gallerylayoutstart', finish);
    root.addEventListener('pointerdown', finish, { passive: true });
    root.addEventListener('focusin', finish);
    window.addEventListener('scroll', finish, { passive: true });
    return () => {
      running.forEach(tween => tween.kill()); running.clear(); seen.clear();
      preference.removeEventListener('change', preferenceChanged);
      document.removeEventListener('visibilitychange', visibilityChanged);
      root.removeEventListener('gallerylayoutstart', finish);
      root.removeEventListener('pointerdown', finish);
      root.removeEventListener('focusin', finish);
      window.removeEventListener('scroll', finish);
      updateRef.current = null;
    };
  }, { scope: rootRef });

  useGSAP(() => { updateRef.current?.(); }, { dependencies: [active, ready, revision] });
}

export function usePhotoGridEntry(rootRef, active, photos) {
  useEntryMotion(rootRef, active, photos, 'grid');
}

export function useGalleryHeaderEntry(rootRef, active) {
  useEntryMotion(rootRef, active, null, 'header');
}
