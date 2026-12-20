import { useLayoutEffect, useRef, useState } from 'react';
import { LIGHTBOX_SWIPE_MOTION as motion } from '../constants/motionPresets';
import { createVelocityTracker, springTo } from '../utils/dragMotion';

// Keep a gap between prints, including the perforations on a film negative.
// Narrow portraits must also start and finish completely outside the viewport.
function pageOffset(current, next, direction) {
  return direction > 0
    ? Math.max(current.right + motion.gap - next.left, innerWidth - next.left, current.right)
    : -Math.max(next.right + motion.gap - current.left, next.right, innerWidth - current.left);
}

export function useLightboxSwipe(mediaRef, options) {
  const { enabled, photoId, canNavigate } = options;
  const callbacks = useRef(options);
  const handoff = useRef(null);
  useLayoutEffect(() => { callbacks.current = options; });
  const [neighbor, setNeighbor] = useState(null);

  useLayoutEffect(() => {
    const media = mediaRef.current;
    const incoming = handoff.current;
    handoff.current = null;
    if (!enabled || !photoId || !media) return;
    const root = media.closest('.lightbox');
    const panel = media.closest('.lightbox-panel');
    const shade = panel.querySelector('.lightbox-drag-shade');
    const controls = panel.querySelectorAll(panel.classList.contains('lightbox-panel--film')
      ? '.lightbox-actions, .lightbox-nav' : '.lightbox-actions, .lightbox-navigation');
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    const listeners = new AbortController();
    let pointer, axis, origin, frame, stop, preview, layer, request;
    let value = 0;
    let offset = 0;
    let paging = false;
    const hideNeighbor = () => {
      request?.abort();
      request = null;
      if (preview) setNeighbor(null);
      preview = layer = null;
      offset = 0;
    };
    const reset = () => {
      stop?.();
      stop = pointer = null;
      paging = false;
      if (!axis) return;
      for (const node of [media, frame]) {
        if (!node) continue;
        node.style.removeProperty('translate');
        node.style.removeProperty('scale');
        node.style.removeProperty('transform-origin');
      }
      shade.style.removeProperty('background');
      shade.style.removeProperty('opacity');
      controls.forEach(node => node.style.removeProperty('opacity'));
      delete root.dataset.dragAxis;
      hideNeighbor();
      axis = null;
      value = 0;
    };
    const draw = position => {
      value = position;
      if (axis === 'x') {
        media.style.translate = position + 'px';
        if (frame) frame.style.translate = media.style.translate;
        if (layer) layer.style.translate = (position + offset) + 'px';
      } else {
        const progress = Math.min(1, Math.max(0, position / (innerHeight * 0.42)));
        const scale = reduced.matches ? '1' : String(1 - progress * 0.28);
        media.style.translate = '0px ' + position + 'px';
        media.style.scale = scale;
        if (frame) {
          frame.style.translate = media.style.translate;
          frame.style.scale = scale;
        }
        shade.style.opacity = String(1 - progress * 0.9);
        controls.forEach(node => { node.style.opacity = String(1 - progress); });
      }
    };
    const mountNeighbor = ({ photoId: id, filmStock, image }, direction) => {
      if (!image?.naturalWidth || !image.currentSrc) return;
      preview = { photoId: id, filmStock, direction, src: image.currentSrc, aspect: image.naturalWidth / image.naturalHeight };
      const attach = node => {
        if (!node || preview?.direction !== direction) return;
        layer = node;
        // StrictMode can reattach the same node. Measure its resting pose.
        node.style.removeProperty('translate');
        const print = node.querySelector('.lightbox-film-frame') || node.querySelector('.lightbox-media');
        offset = pageOffset(origin, print.getBoundingClientRect(), direction);
        node.style.translate = (value + offset) + 'px';
      };
      setNeighbor({ ...preview, owner: photoId, attach });
    };
    const selectNeighbor = direction => {
      if (request?.direction === direction) return;
      hideNeighbor();
      // Resolve URLs and inspect the grid once per direction. A slow preview
      // can become visible while the finger is held still.
      const controller = new AbortController();
      request = { direction, abort: () => controller.abort() };
      const next = callbacks.current.getNeighbor(direction);
      if (!next?.image) return;
      if (next.image.complete) mountNeighbor(next, direction);
      else next.image.addEventListener('load', () => {
        if (pointer) mountNeighbor(next, direction);
      }, { once: true, signal: controller.signal });
    };
    const begin = nextAxis => {
      axis = nextAxis;
      frame = panel.querySelector('.lightbox-film-frame');
      origin = (frame || media).getBoundingClientRect();
      if (axis === 'y') {
        // The artwork can have unequal edges. Scale the image and its frame
        // around one center so the edges stay flush throughout the pull.
        if (frame) {
          const rect = media.getBoundingClientRect();
          frame.style.transformOrigin = (rect.left + rect.width / 2 - origin.left) + 'px '
            + (rect.top + rect.height / 2 - origin.top) + 'px';
        }
        shade.style.background = getComputedStyle(panel).background;
      }
      root.dataset.dragAxis = axis;
    };
    const settle = (to, velocity, finish = reset) => {
      stop?.();
      if (!axis || reduced.matches || document.hidden) { finish(); return; }
      stop = springTo({ from: value, to, velocity, onUpdate: draw, onComplete: finish });
    };
    const down = event => {
      if (event.pointerType === 'mouse' || root.dataset.state !== 'open') return;
      if (!event.isPrimary) { reset(); return; }
      if (pointer || root.dataset.sharedPhotoMotion || event.target.closest('button, a, input')
        || (!media.contains(event.target) && !stop)) return;
      stop?.();
      stop = null;
      // Once the incoming page owns the center, a second flick starts from
      // it, even if the first spring still has a few frames left to travel.
      const transfer = paging && preview && Math.abs(value) >= Math.abs(offset) / 2;
      const base = transfer ? value + offset : value;
      pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, base,
        tracker: createVelocityTracker(base, event.timeStamp) };
      if (event.isTrusted) panel.setPointerCapture(event.pointerId);
      if (transfer) {
        handoff.current = { photoId: preview.photoId, pointer };
        callbacks.current.onSwitch(preview.direction, 0, preview);
      }
      paging = false;
    };
    const move = event => {
      if (pointer?.id !== event.pointerId) return;
      const dx = event.clientX - pointer.x;
      const dy = event.clientY - pointer.y;
      if (!axis) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) < motion.slop) return;
        if (Math.abs(dx) > Math.abs(dy) * 1.2 && canNavigate) begin('x');
        else if (dy > Math.abs(dx) * 1.2) begin('y');
        else return;
      }
      const delta = pointer.base + (axis === 'x' ? dx : dy);
      pointer.tracker.sample(delta, event.timeStamp);
      if (axis === 'y') {
        draw(delta < 0 ? delta * 0.15 : delta);
        return;
      }
      selectNeighbor(delta < 0 ? 1 : -1);
      const limit = preview ? Math.abs(offset) || innerWidth : origin.width * 0.32;
      const beyond = Math.max(0, Math.abs(delta) - limit);
      draw(delta - Math.sign(delta) * beyond * 0.85);
    };
    const up = event => {
      if (pointer?.id !== event.pointerId) return;
      move(event);
      const velocity = pointer.tracker.velocity(event.timeStamp);
      pointer = null;
      if (!axis) return;
      if (axis === 'y') {
        const distance = Math.min(motion.dismissDistance, innerHeight * 0.22);
        if (value >= distance || (value >= motion.dismissFlickDistance && velocity >= motion.dismissVelocity)) {
          callbacks.current.onDismiss();
          if (!root.dataset.sharedPhotoMotion && !reduced.matches) {
            settle(value + 90, Math.max(0, velocity), () => {});
          }
        } else settle(0, velocity);
        return;
      }
      const distance = Math.abs(value);
      const direction = value < 0 ? 1 : -1;
      const flick = distance >= motion.flickDistance && -direction * velocity >= motion.flickVelocity;
      if (!flick && distance < Math.min(motion.threshold, origin.width * 0.2)) {
        settle(0, velocity);
      } else if (preview && layer && layer.querySelector('img')?.naturalWidth) {
        // Keep both pages mounted until the incoming one reaches the center.
        paging = true;
        settle(-offset, velocity, () => callbacks.current.onSwitch(direction, 0, preview));
      } else {
        // Slow loads still use the decode-safe outgoing image from the viewer.
        callbacks.current.onSwitch(direction, value);
      }
    };
    const cancel = event => {
      if (event.pointerId !== pointer?.id) return;
      pointer = null;
      settle(0, 0);
    };
    const listen = (node, name, callback) => node.addEventListener(name, callback, { signal: listeners.signal });
    listen(panel, 'pointerdown', down);
    listen(panel, 'pointermove', move);
    listen(panel, 'pointerup', up);
    listen(panel, 'pointercancel', cancel);
    listen(panel, 'lostpointercapture', cancel);
    listen(window, 'resize', reset);
    listen(window, 'blur', reset);
    listen(reduced, 'change', reset);
    listen(document, 'visibilitychange', reset);
    if (incoming?.photoId === photoId) {
      pointer = incoming.pointer;
      begin('x');
      selectNeighbor(pointer.base < 0 ? 1 : -1);
      draw(pointer.base);
    }
    return () => { listeners.abort(); reset(); };
  }, [mediaRef, enabled, photoId, canNavigate]);
  return enabled && neighbor?.owner === photoId ? neighbor : null;
}
