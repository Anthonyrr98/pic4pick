import { gsap } from 'gsap';
import { HOVER_MOTION } from '../constants/motionPresets';
import { useCardHover } from './usePhotoCardMotion';

function cityMotion(card, timing, returned) {
  gsap.set(card, { rotationX: 0, rotationY: 0, z: 0, willChange: 'transform',
    '--cursor-x': '50%', '--cursor-y': '50%' });
  const rx = gsap.quickTo(card, 'rotationX', timing);
  const ry = gsap.quickTo(card, 'rotationY', timing);
  const depth = gsap.quickTo(card, 'z', { ...timing, onComplete: returned });
  const lightX = gsap.quickSetter(card, '--cursor-x', '%');
  const lightY = gsap.quickSetter(card, '--cursor-y', '%');
  return {
    enter: () => depth(HOVER_MOTION.cityDepth),
    move(x, y) {
      rx(-y * HOVER_MOTION.cityTilt);
      ry(x * HOVER_MOTION.cityTilt);
      lightX(50 + x * 50);
      lightY(50 + y * 50);
    },
    // Fade the light where the cursor left instead of snapping it to center.
    leave() { rx(0); ry(0); depth(0); },
  };
}

export function useCurationCardMotion(rootRef, enabled) {
  useCardHover(rootRef, enabled, '.curation-card', cityMotion);
}
