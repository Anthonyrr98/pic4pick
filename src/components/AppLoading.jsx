import { useRef } from 'react';
import { gsap } from 'gsap';
import { useGSAP } from '@gsap/react';
import { INTRO_MOTION, ENTRY_MOTION } from '../constants/motionPresets';

gsap.registerPlugin(useGSAP);

export function AppLoading({ intro = false, rootRef, markRef, sheenRef }) {
  return (
    <div ref={rootRef} className={`app-loading-screen${intro ? ' app-intro' : ''}`}
      role="status" aria-live="polite" aria-label="胶片正在装入时光">
      <div ref={markRef} className="app-loading-mark" aria-hidden="true">
        <img src="/loa-loading.webp" width="900" height="313" alt="" fetchPriority="high" decoding="sync" />
        <span ref={sheenRef} className="app-loading-sheen" />
      </div>
      <p>胶片正在装入时光…</p>
    </div>
  );
}

export function AppIntro({ reveal, onPlayed, onComplete }) {
  const root = useRef(null);
  const mark = useRef(null);
  const sheen = useRef(null);
  useGSAP(() => {
    const media = gsap.matchMedia();
    media.add({ reduce: '(prefers-reduced-motion: reduce)', animate: '(prefers-reduced-motion: no-preference)' }, context => {
      if (context.conditions.reduce || document.hidden) { onComplete(); return; }
      const timeline = gsap.timeline();
      timeline.fromTo(mark.current, { y: ENTRY_MOTION.offset, opacity: 0 },
        { y: 0, opacity: 1, duration: INTRO_MOTION.mark, ease: ENTRY_MOTION.ease }, 0);
      timeline.fromTo(sheen.current, { xPercent: 0 },
        { xPercent: 420, duration: INTRO_MOTION.sheen, ease: 'power2.inOut' }, 0.08);
      timeline.fromTo(sheen.current, { opacity: 0 }, { opacity: 0.8, duration: 0.14 }, 0.08);
      timeline.to(sheen.current, { opacity: 0, duration: 0.14 }, INTRO_MOTION.hold - 0.14);
      timeline.call(onPlayed, [], INTRO_MOTION.hold);
      const visibilityChanged = () => { if (document.hidden) onComplete(); };
      document.addEventListener('visibilitychange', visibilityChanged);
      return () => document.removeEventListener('visibilitychange', visibilityChanged);
    }, root);
    return () => media.revert();
  }, { scope: root, dependencies: [onPlayed, onComplete], revertOnUpdate: true });

  // The gallery enters in this same React commit. Never uncover fully visible
  // cards and then send them back to zero opacity when the cover unmounts.
  useGSAP(() => {
    if (!reveal) return;
    gsap.to(root.current, { opacity: 0, duration: INTRO_MOTION.fade, ease: INTRO_MOTION.ease, onComplete });
  }, { scope: root, dependencies: [reveal, onComplete], revertOnUpdate: true });

  return <AppLoading intro rootRef={root} markRef={mark} sheenRef={sheen} />;
}
