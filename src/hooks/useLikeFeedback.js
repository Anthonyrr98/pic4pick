import { useRef, useState } from 'react';
import { gsap } from 'gsap';
import { useGSAP } from '@gsap/react';
import { LIKE_MOTION as motion } from '../constants/motionPresets';

gsap.registerPlugin(useGSAP);

// A local interaction token distinguishes an optimistic toggle from restored or
// refreshed data. All three parts share one interruptible timeline per button.
export function useLikeFeedback(buttonRef, liked, count, active, enabled = true) {
  const [request, setRequest] = useState(0);
  const previousRef = useRef({ request, liked, count });
  const playRef = useRef(null);
  const settleRef = useRef(null);

  useGSAP((_context, contextSafe) => {
    const button = buttonRef.current;
    if (!button) return;
    const heart = button.querySelector('.like-badge-heart');
    const number = button.querySelector('.like-badge-count');
    const bursts = button.querySelectorAll('.like-badge-burst');
    const targets = [heart, number, ...bursts];
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
    let timeline;
    let observer;
    let numberOpacity;
    const visibilityChanged = () => { if (document.hidden) settle(); };
    const settle = () => {
      if (!timeline) return;
      timeline.kill();
      timeline = null;
      observer?.disconnect();
      observer = null;
      preference.removeEventListener('change', settle);
      document.removeEventListener('visibilitychange', visibilityChanged);
      gsap.set(targets, { clearProps: 'transform,opacity,willChange' });
      delete button.dataset.likeAnimating;
    };
    const play = contextSafe(adding => {
      if (preference.matches || document.hidden) { settle(); return; }
      // Interrupt only the tween. Keep its rendered pose and observer so a
      // quick reversal never resets the heart or flashes the count again.
      if (timeline) timeline.kill();
      else {
        numberOpacity = Number(getComputedStyle(number).opacity);
        button.dataset.likeAnimating = '';
        gsap.set(targets, { willChange: 'transform,opacity' });
        gsap.set(number, { y: adding ? motion.countOffset : -motion.countOffset, opacity: 0.5 });
        observer = new IntersectionObserver(entries => {
          if (entries.some(entry => !entry.isIntersecting)) settle();
        });
        observer.observe(button);
        preference.addEventListener('change', settle);
        document.addEventListener('visibilitychange', visibilityChanged);
      }
      timeline = gsap.timeline({ defaults: { ease: motion.ease }, onComplete: settle });
      timeline.to(heart, { scale: adding ? motion.addScale : motion.removeScale, duration: motion.press }, 0)
        .to(heart, { scale: 1, duration: motion.settle })
        .to(number, { y: 0, opacity: numberOpacity, duration: motion.settle }, 0);
      if (adding) {
        timeline.to(bursts, { opacity: 0.5, scale: 1.05, duration: motion.press, stagger: motion.burstStagger }, 0)
          .to(bursts, { opacity: 0, scale: 1.25, duration: motion.settle, stagger: motion.burstStagger }, motion.press);
      } else {
        timeline.to(bursts, { opacity: 0, duration: motion.press }, 0);
      }
    });
    playRef.current = play;
    settleRef.current = settle;
    return () => {
      settle();
      playRef.current = null;
      settleRef.current = null;
    };
  }, { scope: buttonRef, dependencies: [enabled], revertOnUpdate: true });

  useGSAP(() => {
    const previous = previousRef.current;
    previousRef.current = { request, liked, count };
    if (active && enabled && request !== previous.request && liked !== previous.liked) playRef.current?.(liked);
    else if (!active || liked !== previous.liked || count !== previous.count) settleRef.current?.();
  }, { dependencies: [request, liked, count, active, enabled] });

  return () => setRequest(value => value + 1);
}
