import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';

const bundle = await build({
  entryPoints: ['src/pages/gallery/utils/lightboxImage.js'], bundle: true, write: false, format: 'esm',
  define: { 'import.meta.env.VITE_USE_OSS_MEDIA_PROXY': '"false"' },
});
const { getLightboxImageSource, preloadLightboxNeighbors } = await import(
  `data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`
);
const photo = { image: 'https://photos.oss-cn-beijing.aliyuncs.com/ore/2026/10/22/print.jpg' };

test('lightbox candidates use the original at display quality and preserve the film aperture', () => {
  const source = getLightboxImageSource(photo, false);
  const film = getLightboxImageSource(photo, true);
  assert.equal(film.sizes, '100vw');
  assert.match(source.sizes, /100vw - 24px/);
  assert.equal(film.srcSet, source.srcSet);
  assert.match(source.srcSet, /1080w, .*1600w, .*2000w, .*2400w$/);
  for (const url of [source.src, ...source.srcSet.split(', ').map(item => item.split(' ')[0])]) {
    assert.match(new URL(url).pathname, /^\/origin\//);
    assert.match(new URL(url).searchParams.get('x-oss-process'), /quality,q_94\//);
  }
  const original = getLightboxImageSource({ image: '/print.bmp' }, true);
  assert.equal(original.src, '/print.bmp');
  assert.equal(original.srcSet, undefined);
  assert.equal(original.sizes, undefined);
});

test('neighbor preload respects data saving, deduplicates a two-photo gallery and releases old requests', t => {
  const images = [];
  const connection = Object.assign(new EventTarget(), { saveData: true });
  const preference = new EventTarget();
  const doc = new EventTarget();
  class Preview {
    constructor() { images.push(this); }
    removeAttribute(name) { delete this[name]; }
    decode() { return Promise.reject(new Error('Speculative load failed')); }
  }
  const mocks = { Image: Preview, navigator: { connection }, document: doc,
    window: { location: { origin: 'https://example.com' }, matchMedia: () => preference } };
  for (const [key, value] of Object.entries(mocks)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    t.after(() => { if (previous) Object.defineProperty(globalThis, key, previous); else delete globalThis[key]; });
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }
  const dispose = preloadLightboxNeighbors([photo, photo], true);
  assert.equal(images.length, 0);
  connection.saveData = false;
  connection.dispatchEvent(new Event('change'));
  assert.equal(images.length, 1);
  const source = getLightboxImageSource(photo, true);
  assert.equal(images[0].src, source.src);
  assert.equal(images[0].srcset, source.srcSet);
  assert.equal(images[0].sizes, source.sizes);
  assert.equal(images[0].referrerPolicy, 'no-referrer');
  assert.equal(images[0].fetchPriority, 'low');
  doc.hidden = true;
  doc.dispatchEvent(new Event('visibilitychange'));
  assert.equal(images[0].src, undefined);
  assert.equal(images[0].srcset, undefined);
  preference.matches = true;
  doc.hidden = false;
  doc.dispatchEvent(new Event('visibilitychange'));
  assert.equal(images.length, 1);
  preference.matches = false;
  preference.dispatchEvent(new Event('change'));
  assert.equal(images.length, 2);
  dispose();
  assert.equal(images[1].srcset, undefined);
  connection.dispatchEvent(new Event('change'));
  assert.equal(images.length, 2);
});
