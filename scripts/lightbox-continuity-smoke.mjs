import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const baseUrl = process.env.UI_BASE_URL || 'http://127.0.0.1:5173';
const imageHost = 'lightbox-fixture.oss-cn-beijing.aliyuncs.com';
const photos = [
  ['red', 'Fuji C200', 'fuji-c200', 900, 600],
  ['green', 'Kodak Gold 200', 'kodak-gold-200', 600, 900],
  ['blue', '富士一次性相机', 'fuji-simple-ace', 600, 600],
].map(([id, film_stock, stock, width, height], i) => ({
  id, title: id, stock, film_stock, width, height, status: 'approved', hidden: false, category: 'film',
  created_at: `2026-10-${24 - i}T00:00:00Z`, image_url: `https://${imageHost}/${id}.jpg`,
  thumbnail_url: `https://thumbs.invalid/${id}.jpg`,
}));

// Freeze the actual lightbox decode after load, independently of the browser's
// image cache. Capture preload attributes before the app discards the Image.
function observeImages() {
  sessionStorage.setItem('pic4pick_intro_seen', '1');
  localStorage.setItem('pic4pick_env_overrides', JSON.stringify({
    VITE_SUPABASE_URL: 'https://lightbox-data.invalid', VITE_SUPABASE_ANON_KEY: 'sb_publishable_fixture',
    VITE_API_BASE_URL: 'https://lightbox-api.invalid',
  }));
  window.previews = [];
  window.describeImage = ({ currentSrc, srcset, sizes, referrerPolicy }) => ({ currentSrc, srcset, sizes, referrerPolicy });
  window.Image = class extends Image {
    constructor(...args) {
      super(...args);
      this.addEventListener('load', () => {
        if (!this.isConnected) window.previews.push(window.describeImage(this));
      });
    }
  };
  const decode = HTMLImageElement.prototype.decode;
  window.pending = new Map();
  HTMLImageElement.prototype.decode = function () {
    const ready = decode.call(this);
    if (!this.matches('.lightbox-photo-track > img:not(.lightbox-outgoing-image)')) return ready;
    return ready.then(() => new Promise(resolve => {
      if (!window.pending.has(this.alt)) window.pending.set(this.alt, []);
      window.pending.get(this.alt).push(resolve);
    }));
  };
  // Observe each frame between the navigation request and decode, including
  // the first paint after React swaps out the previous <img>.
  window.gaps = [];
  const sample = () => {
    const track = document.querySelector('.lightbox.active[data-state="open"] .lightbox-photo-track');
    if (track && window.expectPicture) {
      const visible = [...track.querySelectorAll('img')].some(image =>
        image.naturalWidth > 0 && Number(getComputedStyle(image).opacity) > 0.1 && image.checkVisibility());
      if (!visible) window.gaps.push(document.querySelector('#lightbox-title')?.textContent);
    }
    requestAnimationFrame(sample);
  };
  requestAnimationFrame(sample);
}

async function checkLightbox(browser, reducedMotion) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3, reducedMotion,
  });
  const errors = [];
  let rows = photos;
  const artwork = new Set();
  await context.addInitScript(observeImages);
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/rest/v1/photos') return route.fulfill({ json: rows });
    if (/^\/(film-frames\/|images\/film-desktop\.)/.test(url.pathname)) {
      artwork.add(url.pathname);
      // Simulate missing optimized assets, including the CSS background.
      if (reducedMotion === 'reduce' && url.pathname.endsWith('.webp')) {
        return route.fulfill({ status: 404, body: '' });
      }
    }
    const media = url.pathname === '/api/media/proxy' ? new URL(url.searchParams.get('url')) : url;
    if (media.hostname === imageHost || media.hostname === 'thumbs.invalid') {
      const { id, width, height } = photos.find(photo => media.pathname === `/${photo.id}.jpg`);
      return route.fulfill({ contentType: 'image/svg+xml', body: `<svg xmlns="http://www.w3.org/2000/svg"
        width="${width}" height="${height}"><rect width="100%" height="100%" fill="${id}"/></svg>` });
    }
    if (url.origin === new URL(baseUrl).origin && route.request().method() === 'GET') return route.continue();
    return route.fulfill({ json: [] });
  });
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  const pending = async id => {
    await page.waitForFunction(id => window.pending.has(id), id);
    await page.evaluate(() => new Promise(requestAnimationFrame));
  };
  const release = id => page.evaluate(async id => {
    window.pending.get(id).forEach(resolve => resolve());
    window.pending.delete(id);
    await new Promise(requestAnimationFrame);
  }, id);
  const next = async id => {
    await page.evaluate(() => { window.expectPicture = true; });
    await page.keyboard.press('ArrowRight');
    await pending(id);
  };
  const reveal = async id => {
    await release(id);
    await page.waitForFunction(id => {
      const image = document.querySelector('.lightbox-photo-track > img');
      return image?.alt === id && getComputedStyle(image).opacity === '1'
        && !document.querySelector('.lightbox-outgoing-image');
    }, id);
  };
  const media = page.locator('.lightbox-media');
  const checkPicture = async id => {
    const { stock, width, height } = photos.find(photo => photo.id === id);
    const bounds = await media.boundingBox();
    assert.ok(Math.abs(bounds.width / bounds.height - width / height) < 0.02,
      `${id} should retain its ${width}:${height} aspect ratio, got ${bounds.width} × ${bounds.height}`);
    const edges = await page.locator('.lightbox-film-frame svg image').evaluateAll(nodes => nodes.map(node => node.getAttribute('href')));
    assert.ok(edges.length && edges.every(src => src.includes(`/${stock}.`)), `${id} keeps its film stock: ${edges[0]}`);
    // A loaded DOM node alone doesn't rule out an invisible picture. Inspect a
    // small rendered patch away from the watermark and navigation controls.
    const patch = await page.screenshot({ clip: {
      x: Math.floor(bounds.x + bounds.width / 2), y: Math.floor(bounds.y + bounds.height / 2), width: 2, height: 2,
    } });
    const rgb = await page.evaluate(async data => {
      const image = await createImageBitmap(new Blob([Uint8Array.from(atob(data), c => c.charCodeAt(0))], { type: 'image/png' }));
      const ctx = document.createElement('canvas').getContext('2d');
      ctx.drawImage(image, 0, 0);
      image.close();
      return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3);
    }, patch.toString('base64'));
    const channel = photos.findIndex(photo => photo.id === id);
    assert.ok(rgb[channel] > 100 && rgb.every((value, i) => i === channel || value < 40),
      `Expected a visible ${id} photograph, got RGB ${rgb}`);
  };

  await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
  const filmTab = page.getByRole('tab', { name: '胶片', exact: true });
  await page.locator('.photo-card img.loaded').first().waitFor();
  assert.equal(artwork.size, 0, 'Ordinary galleries do not fetch film artwork');
  await filmTab.focus();
  await page.waitForFunction(() => window.previews.some(item => item.currentSrc.includes('/film-frames/fuji-c200.')));
  await filmTab.click();
  const first = page.locator('.photo-card[data-photo-id="red"]');
  await first.locator('img.loaded').waitFor();
  const extension = reducedMotion === 'reduce' ? 'png' : 'webp';
  await page.waitForFunction(ext => {
    const backdrop = getComputedStyle(document.querySelector('.app-shell')).backgroundImage;
    const edges = [...document.querySelectorAll('.film-negative svg image, .film-control-frame image')];
    return backdrop.includes('film-desktop.' + ext) && edges.length > 0
      && edges.every(image => image.getAttribute('href').endsWith('.' + ext));
  }, extension);
  assert.ok(![...artwork].some(url => url.includes('/135-')), 'The hidden viewer needs no generic border');
  if (extension === 'webp') assert.ok([...artwork].every(url => url.endsWith('.webp')));
  await first.click();
  await pending('red');
  await page.waitForFunction(() => window.previews.some(item => item.currentSrc.includes('green.jpg')));
  const preload = await page.evaluate(() => window.previews.find(item => item.currentSrc.includes('green.jpg')));
  await reveal('red');
  await checkPicture('red');
  await next('green');
  await checkPicture('red');
  const display = await page.locator('.lightbox-photo-track img[alt="green"]').evaluate(node => window.describeImage(node));
  assert.ok(display.srcset && display.sizes, 'The fixture must exercise responsive OSS previews');
  assert.deepEqual(preload, display, 'A neighboring preload must select the same resource as the displayed photo');
  await reveal('green');
  await checkPicture('green');

  // Skip the square photo, then let its stale decode finish first.
  await next('blue');
  await next('red');
  await release('blue');
  await checkPicture('green');
  await reveal('red');
  await checkPicture('red');
  await next('green');
  await page.evaluate(() => { window.expectPicture = false; });
  await page.keyboard.press('Escape');
  await page.locator('.lightbox.active').waitFor({ state: 'hidden' });
  await release('green');
  assert.equal(await page.locator('.lightbox-photo-track img').count(), 0, 'Closing cancels queued reveals');

  // Switch before the very first full preview has decoded. The thumbnail
  // must bridge the gap even when no fully opaque preview exists yet.
  await first.click();
  await pending('red');
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.lightbox.active')).opacity === '1');
  await next('green');
  await release('red');
  await checkPicture('red');
  await reveal('green');
  await checkPicture('green');
  // The gallery can refresh a photo without changing its ID. First replace
  // the file and stock together, then correct the stock alone.
  const refresh = async row => {
    rows = [row];
    await page.evaluate(() => {
      const key = 'pic4pick_public_photos_v1';
      localStorage.removeItem(key);
      window.dispatchEvent(new StorageEvent('storage', { key, newValue: null }));
    });
  };
  const replacement = { ...photos[2], id: 'green' };
  await refresh(replacement);
  await pending('blue');
  await checkPicture('green');
  await reveal('blue');
  await checkPicture('blue');
  await refresh({ ...replacement, film_stock: 'Fuji C200' });
  await page.locator('.lightbox-film-frame image[href*="fuji-c200"]').first().waitFor({ state: 'attached' });
  assert.deepEqual(await page.evaluate(() => window.gaps), [], 'No empty frames between photos');
  assert.deepEqual(errors, []);
  await context.close();
}

const browser = await chromium.launch({ headless: true });
try {
  for (const preference of ['no-preference', 'reduce']) await checkLightbox(browser, preference);
  console.log('Lightbox continuity passed: responsive preloads, visible pictures, synchronized film frames, interrupted decodes and reduced motion.');
} finally { await browser.close(); }
