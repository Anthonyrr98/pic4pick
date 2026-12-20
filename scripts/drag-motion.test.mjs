import assert from 'node:assert/strict';
import test from 'node:test';
import { createVelocityTracker, springTo } from '../src/utils/dragMotion.js';

test('gesture velocity uses the last direction and discards paused or out-of-order samples', () => {
  const tracker = createVelocityTracker(0, 0);
  tracker.sample(-45, 50);
  assert.equal(tracker.velocity(60), -0.75);
  tracker.sample(-25, 75);
  tracker.sample(-200, 60);
  assert.equal(tracker.velocity(75), 0.8);
  assert.equal(tracker.velocity(200), 0);
  tracker.sample(-25, 200);
  assert.equal(tracker.velocity(200), 0);
});

test('sparse slow moves and duplicate timestamps do not create a flick', () => {
  const tracker = createVelocityTracker(0, 0);
  tracker.sample(40, 0);
  assert.equal(tracker.velocity(0), 0);
  tracker.sample(72, 300);
  assert.equal(tracker.velocity(310), 0);
});

test('springs resolve by elapsed time, snap to the destination and allow interruption', t => {
  const frames = new Map();
  let id = 0;
  for (const name of ['requestAnimationFrame', 'cancelAnimationFrame']) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    t.after(() => { if (previous) Object.defineProperty(globalThis, name, previous); else delete globalThis[name]; });
  }
  globalThis.requestAnimationFrame = fn => { frames.set(++id, fn); return id; };
  globalThis.cancelAnimationFrame = key => frames.delete(key);
  t.mock.method(performance, 'now', () => 1000);
  const tick = ms => {
    const batch = [...frames.values()];
    frames.clear();
    batch.forEach(fn => fn(1000 + ms));
  };
  let position = 10;
  let completed = 0;
  const start = () => springTo({ from: 10, to: 300, velocity: 0.6,
    onUpdate: value => { position = value; }, onComplete: () => { completed++; } });
  const stop = start();
  tick(16);
  tick(48);
  const caught = position;
  assert.ok(caught > 10 && caught < 300);
  stop();
  tick(500);
  assert.equal(position, caught);
  assert.equal(completed, 0);
  start();
  tick(48);
  assert.equal(position, caught);
  tick(500);
  assert.equal(position, 300);
  assert.equal(completed, 1);
  assert.equal(frames.size, 0);
});
