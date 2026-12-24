import assert from 'node:assert/strict';
import test from 'node:test';
import { createWelcomeParticles } from '../src/utils/welcomeParticles.js';

// Same fixture and visibility checks as the native WelcomeParticleChecks.
test('the snow scene breaks into moving grains and clears completely', () => {
  const width = 360, height = 780;
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  const render = createWelcomeParticles({ width, height, data });
  render(0, false);
  assert.ok(data.every(byte => byte === 255));

  render(0.5, false);
  const moving = data.slice();
  render(0.5, true);
  let clear = 0, opaque = 0, detached = 0;
  for (let i = 3; i < data.length; i += 4) {
    if (moving[i] === 0) clear++;
    if (moving[i] === 255) opaque++;
    if (moving[i] > 100 && data[i] === 0) detached++;
  }
  assert.ok(clear > width * height / 4 && opaque > 1000);
  assert.ok(detached > 1000, 'motion carries grains away from their reduced-motion positions');
  render(0.5, false);
  assert.deepEqual(data, moving, 'redrawing a frame does not leave trails');
  render(1, false);
  assert.ok(data.every(byte => byte === 0));
});
