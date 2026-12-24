// Keep the grid, random sequence and release wave in sync with iOS WelcomeParticles.swift.
export const CELL = 6;

export function createWelcomeParticles({ width, height, data }) {
  const pixels = new Uint32Array(data.buffer, data.byteOffset, width * height);
  const poster = pixels.slice();
  const grains = [];
  const reach = Math.min(width, height);
  let seed = 0x71932;
  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return (seed >>> 8) / 16777216;
  }

  for (let y = CELL / 2; y < height; y += CELL) {
    for (let x = CELL / 2; x < width; x += CELL) {
      const u = x / width, v = y / height;
      const phase = u * 9 + v * 13;
      const front = 0.65 * v + 0.35 * (1 - u);
      const ripple = 0.38 * Math.sin(phase) + 0.16 * Math.sin(2.3 * phase + 5 * u);
      const wave = front + ripple * front * (1 - front);
      const index = (y * width + x) * 4;
      grains.push({
        x, y,
        release: 0.45 * wave + 0.12 * random(),
        lifetime: 0.32 + 0.11 * random(),
        dx: reach * (0.03 + 0.28 * random()),
        dy: -reach * (0.07 + 0.36 * random()),
        bend: reach * (0.05 * Math.sin(phase) + 0.07 * (random() - 0.5)),
        radius: 1.6 + 2.4 * random(),
        r: data[index], g: data[index + 1], b: data[index + 2],
      });
    }
  }

  // ImageData uses straight alpha, unlike the premultiplied iOS bitmap.
  function disc(grain, cx, cy, radius, opacity) {
    const left = Math.max(0, Math.floor(cx - radius));
    const right = Math.min(width, Math.ceil(cx + radius));
    const top = Math.max(0, Math.floor(cy - radius));
    const bottom = Math.min(height, Math.ceil(cy + radius));
    const outer = (radius + 0.5) ** 2;
    const feather = 0.5 / radius;
    for (let y = top; y < bottom; y++) {
      const remaining = outer - (y + 0.5 - cy) ** 2;
      for (let x = left; x < right; x++) {
        const coverage = (remaining - (x + 0.5 - cx) ** 2) * feather;
        if (coverage <= 0) continue;
        const i = (y * width + x) * 4;
        const alpha = Math.min(1, coverage) * opacity;
        const combined = alpha * 255 + data[i + 3] * (1 - alpha);
        const mix = alpha * 255 / combined;
        data[i] += (grain.r - data[i]) * mix;
        data[i + 1] += (grain.g - data[i + 1]) * mix;
        data[i + 2] += (grain.b - data[i + 2]) * mix;
        data[i + 3] = combined;
      }
    }
  }

  // Reuse the same ImageData. Cut all holes first so moving grains can cross cells.
  return function render(progress, reduceMotion) {
    pixels.set(poster);
    for (const grain of grains) {
      if (progress <= grain.release) continue;
      let start = (grain.y - CELL / 2) * width + grain.x - CELL / 2;
      for (let row = 0; row < CELL; row++, start += width) {
        for (let col = 0; col < CELL; col++) pixels[start + col] = 0;
      }
    }
    for (const grain of grains) {
      const t = (progress - grain.release) / grain.lifetime;
      if (t <= 0 || t >= 1) continue;
      const drift = reduceMotion ? 0 : t * (0.6 + t * (1.4 - t));
      const curl = 4 * drift * (1 - drift) * grain.bend;
      const cx = grain.x + drift * grain.dx + curl;
      const cy = grain.y + drift * grain.dy + 0.35 * curl;
      disc(grain, cx, cy, grain.radius * (1 - 0.75 * t * t), 1 - t * t * t);
    }
  };
}
