import { useLayoutEffect, useRef, useState } from 'react';
import { gsap } from 'gsap';
import { useGSAP } from '@gsap/react';
import { PANEL_MOTION, FEEDBACK_MOTION } from '../constants/motionPresets';
import { createVelocityTracker, springTo } from '../utils/dragMotion';

gsap.registerPlugin(useGSAP);

const positions = ['peek', 'compact', 'expanded'];

function resistedHeight(value, { peek, expanded }) {
  const edge = Math.min(expanded, Math.max(peek, value));
  const overflow = value - edge;
  return edge + Math.sign(overflow) * 24 * (1 - Math.exp(-Math.abs(overflow) / 120));
}

function landingStop(stops, start, end, velocity) {
  const nearest = value => positions.reduce((a, b) =>
    Math.abs(stops[a] - value) <= Math.abs(stops[b] - value) ? a : b);
  const origin = nearest(start);
  const destination = nearest(end);
  // A short flick advances one stop. Long, deliberate drags can span both.
  if (destination !== origin) return destination;
  const delta = end - start;
  const adjacent = positions[positions.indexOf(origin) + Math.sign(delta)];
  if (!adjacent) return origin;
  const flick = Math.abs(delta) >= 16 && Math.sign(delta) * velocity >= 0.45;
  const distance = Math.abs(stops[origin] - stops[adjacent]);
  return flick || Math.abs(delta) >= Math.min(distance * 0.45, 64) ? adjacent : origin;
}

export function useCurationPanelMotion(panelRef, bodyRef, options) {
  const { active, mobile, collapsed, height, keyboard, viewKey } = options;
  const [preview, setPreview] = useState(false);
  const updateRef = useRef(null);
  const optionsRef = useRef(options);
  const viewportRef = useRef({ mobile, keyboard });
  useLayoutEffect(() => { optionsRef.current = options; });

  useGSAP((_context, contextSafe) => {
    const panel = panelRef.current;
    const body = bodyRef.current;
    const handle = panel.querySelector('.curation-panel-toggle');
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
    let previous = null;
    let frame = 0;
    let tween;
    let stopSpring;
    let gesture;
    let release;
    let suppressClick = false;
    let inset = 0;
    const setPanelScale = gsap.quickSetter(panel, 'scaleY');
    const setBodyScale = gsap.quickSetter(body, 'scaleY');
    const setBodyY = gsap.quickSetter(body, 'y', 'px');
    const stop = () => {
      tween?.kill();
      stopSpring?.();
      tween = stopSpring = null;
    };
    const finish = () => {
      gsap.set([panel, body], { clearProps: 'transform,transformOrigin' });
      delete panel.dataset.animating;
      delete panel.dataset.dragging;
      setPreview(false);
    };
    const begin = () => {
      const style = getComputedStyle(panel);
      inset = Number.parseFloat(style.paddingTop) + Number.parseFloat(style.borderTopWidth);
      gsap.set(panel, { transformOrigin: '50% 100%' });
      gsap.set(body, { transformOrigin: '50% 0%' });
      panel.dataset.animating = 'true';
    };
    // Both input and spring ticks write transforms directly. Counter-scaling
    // keeps the handle, text and city images at their original dimensions.
    const compensate = scale => {
      setBodyScale(1 / scale);
      setBodyY(inset * (1 / scale - 1));
    };
    const renderHeight = value => {
      const scale = value / previous.height;
      setPanelScale(scale);
      compensate(scale);
    };
    const settle = (from, velocity) => {
      if (preference.matches || document.hidden || optionsRef.current.keyboard) {
        finish();
        return;
      }
      renderHeight(from);
      stopSpring = springTo({ from, to: previous.height, velocity, onUpdate: renderHeight,
        onComplete: () => { stopSpring = null; finish(); } });
    };
    const resetPointer = () => {
      const id = gesture?.id;
      gesture = null;
      if (id != null && handle.hasPointerCapture(id)) handle.releasePointerCapture(id);
    };
    const update = contextSafe((instant = false) => {
      const scale = Number(gsap.getProperty(panel, 'scaleY')) || 1;
      const y = Number(gsap.getProperty(panel, 'y')) || 0;
      const rect = panel.getBoundingClientRect();
      if (!rect.height || !rect.width) {
        stop(); resetPointer(); previous = release = null;
        finish(); delete panel.dataset.focusTop;
        return;
      }
      const next = { height: rect.height / scale, bottom: rect.bottom - y, width: rect.width };
      if (!instant && previous && Math.abs(previous.height - next.height) < 0.5 &&
        Math.abs(previous.bottom - next.bottom) < 0.5 && Math.abs(previous.width - next.width) < 0.5) return;
      // The camera uses the settled top edge, even while the panel is moving.
      panel.dataset.focusTop = String(next.bottom - next.height);
      stop();
      resetPointer();
      const landing = release;
      release = null;
      const old = previous;
      previous = next;
      if (!old || instant || viewportRef.current.keyboard || preference.matches || !optionsRef.current.active
        || Math.abs(old.width - next.width) > 1) {
        finish();
        return;
      }
      begin();
      if (landing) {
        settle(landing.height, landing.velocity);
        return;
      }
      renderHeight(old.height * scale);
      gsap.set(panel, { y: old.bottom + y - next.bottom });
      tween = gsap.to(panel, { scaleY: 1, y: 0, duration: PANEL_MOTION.duration, ease: PANEL_MOTION.ease,
        onUpdate: () => compensate(Number(gsap.getProperty(panel, 'scaleY')) || 1),
        onComplete: finish });
    });
    const down = event => {
      const config = optionsRef.current;
      if (gesture || !event.isPrimary || event.button !== 0) return;
      suppressClick = false;
      if (!config.active || !config.mobile || !previous) return;
      // Catch a spring or a button transition where it actually is on screen.
      const start = panel.getBoundingClientRect().height;
      stop();
      gesture = { id: event.pointerId, y: event.clientY, start, height: start,
        tracker: createVelocityTracker(start, event.timeStamp), moved: false };
      handle.setPointerCapture(event.pointerId);
    };
    const move = event => {
      if (event.pointerId !== gesture?.id) return;
      const delta = gesture.y - event.clientY;
      if (!gesture.moved) {
        if (Math.abs(delta) < 5) return;
        gesture.moved = suppressClick = true;
        begin();
        panel.dataset.dragging = 'true';
        if (optionsRef.current.collapsed) setPreview(true);
      }
      gesture.height = resistedHeight(gesture.start + delta, optionsRef.current.stops);
      gesture.tracker.sample(gesture.height, event.timeStamp);
      renderHeight(gesture.height);
    };
    const end = event => {
      if (event.pointerId !== gesture?.id) return;
      const { moved, height: current, start, tracker } = gesture;
      gesture = null;
      delete panel.dataset.dragging;
      if (!moved || event.type !== 'pointerup') {
        if (panel.dataset.animating) settle(current, 0);
        return;
      }
      const { stops, onSnap } = optionsRef.current;
      const velocity = tracker.velocity(event.timeStamp);
      const next = landingStop(stops, start, current, velocity);
      if (next === panel.dataset.sheetState) {
        settle(current, velocity);
        return;
      }
      if (next === 'peek') setPreview(true);
      // React commits the destination geometry once. update() hands the
      // last directly manipulated height to the spring before the next paint.
      release = { height: current, velocity };
      onSnap(next);
    };
    const click = event => {
      if (suppressClick && event.detail !== 0) {
        event.preventDefault();
        event.stopPropagation();
      }
      suppressClick = false;
    };
    handle.addEventListener('pointerdown', down);
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
    handle.addEventListener('lostpointercapture', end);
    handle.addEventListener('click', click);
    updateRef.current = update;
    update(true);
    const resize = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => update());
    };
    const reset = () => update(true);
    const visibilityChanged = () => { if (document.hidden) update(true); };
    const observer = new ResizeObserver(resize);
    observer.observe(panel);
    window.addEventListener('resize', reset);
    preference.addEventListener('change', reset);
    document.addEventListener('visibilitychange', visibilityChanged);
    return () => {
      cancelAnimationFrame(frame); observer.disconnect(); stop(); resetPointer();
      handle.removeEventListener('pointerdown', down);
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', end);
      handle.removeEventListener('pointercancel', end);
      handle.removeEventListener('lostpointercapture', end);
      handle.removeEventListener('click', click);
      window.removeEventListener('resize', reset);
      preference.removeEventListener('change', reset);
      document.removeEventListener('visibilitychange', visibilityChanged);
      delete panel.dataset.animating; delete panel.dataset.focusTop; delete panel.dataset.dragging;
      updateRef.current = null;
    };
  }, { scope: panelRef });

  useGSAP(() => {
    const snap = !active || viewportRef.current.mobile !== mobile || viewportRef.current.keyboard !== keyboard;
    viewportRef.current = { mobile, keyboard };
    updateRef.current?.(snap);
  }, {
    dependencies: [active, mobile, collapsed, height, keyboard, viewKey],
  });

  useGSAP(() => {
    if (!active || collapsed || preview || keyboard || document.hidden) return;
    const media = gsap.matchMedia();
    media.add('(prefers-reduced-motion: no-preference)', () => {
      const content = panelRef.current.querySelectorAll('.curation-gallery-header, .discover-search, .curation-panel-scroll > :first-child');
      if (content.length) gsap.fromTo(content, { opacity: 0, y: PANEL_MOTION.contentOffset },
        { opacity: 1, y: 0, duration: FEEDBACK_MOTION.duration, ease: FEEDBACK_MOTION.ease,
          stagger: { amount: 0.04 }, clearProps: 'opacity,transform' });
    }, panelRef);
    return () => media.revert();
  }, { scope: panelRef, dependencies: [active, collapsed, viewKey, keyboard], revertOnUpdate: true });
  return preview;
}
