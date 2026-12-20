// PointerEvent.timeStamp is in milliseconds. Forget old motion when the
// finger stops, and measure only the last direction after a reversal.
export function createVelocityTracker(position, timeMs) {
  let samples = [{ position, timeMs }];
  let direction = 0;
  return {
    sample(next, time) {
      const last = samples.at(-1);
      if (time < last.timeMs) return;
      const sign = Math.sign(next - last.position);
      if (sign && direction && sign !== direction) samples = [last];
      if (sign) direction = sign;
      samples.push({ position: next, timeMs: time });
      while (samples.length > 1 && time - samples[0].timeMs > 100) samples.shift();
    },
    velocity(time) {
      const first = samples[0];
      const last = samples.at(-1);
      if (time - last.timeMs > 80 || last.timeMs === first.timeMs) return 0;
      return (last.position - first.position) / Math.max(16, time - first.timeMs);
    },
  };
}

// Analytic critically damped spring, independent of the display refresh rate.
// Start with the release velocity in px/ms and let callers take over in place.
export function springTo({ from, to, velocity = 0, onUpdate, onComplete }) {
  const start = performance.now();
  const speed = 0.028;
  const offset = from - to;
  const slope = Math.max(-3, Math.min(3, velocity)) + speed * offset;
  let frame;
  const tick = now => {
    const elapsed = Math.max(0, now - start);
    const decay = Math.exp(-speed * elapsed);
    const delta = (offset + slope * elapsed) * decay;
    const speedNow = slope * decay - speed * delta;
    if (elapsed >= 430 || (Math.abs(delta) < 0.35 && Math.abs(speedNow) < 0.01)) {
      onUpdate(to);
      onComplete?.();
      return;
    }
    onUpdate(to + delta);
    frame = requestAnimationFrame(tick);
  };
  frame = requestAnimationFrame(tick);
  return () => cancelAnimationFrame(frame);
}
