import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const base = process.env.UI_BASE_URL || 'http://127.0.0.1:5173';
const photos = [
  ['red', '#ed1721'], ['green', '#008823'], ['blue', '#1524de'],
  ['fuji', '#dd9925', 'Fuji C200'], ['kodak', '#a482f0', 'Kodak Gold 200'],
].map(([id, color, film_stock], i) => ({
  id, title: id, color, film_stock, category: film_stock ? 'film' : 'latest',
  status: 'approved', hidden: false, image_url: `https://gestures-images.invalid/${id}.svg`,
  created_at: `2026-10-${24 - i}T00:00:00Z`,
}));
const current = '.lightbox-photo-track > img:not(.lightbox-outgoing-image)';
const temporary = '.lightbox-neighbor, .lightbox-outgoing-image, .lightbox-shared-photo, [data-shared-photo-source]';

// Real touch input exercises browser pan arbitration and implicit pointer capture.
// Explicit event timestamps keep velocity assertions independent of the CI host.
async function touchInput(page) {
  const session = await page.context().newCDPSession(page);
  let x, y, start;
  const send = (type, dx, dy, elapsed) => session.send('Input.dispatchTouchEvent', {
    type, timestamp: (start + elapsed) / 1000,
    touchPoints: type === 'touchStart' || type === 'touchMove' ? [{ id: 1, x: x + dx, y: y + dy }] : [],
  });
  return {
    async down(bounds) {
      const box = bounds || await page.locator(current).boundingBox();
      x = Math.round(box.x + box.width / 2);
      y = Math.round(box.y + box.height / 2);
      start = Date.now() - 400;
      await send('touchStart', 0, 0, 0);
    },
    move: (dx, dy, ms) => send('touchMove', dx, dy, ms),
    up: ms => send('touchEnd', 0, 0, ms),
    cancel: ms => send('touchCancel', 0, 0, ms),
  };
}

// Geometry alone can pass even when overflow clips the preview. Check a
// rendered patch inside the visible part of the neighboring photograph.
async function checkNeighbor(page, dx, id, bounds) {
  const next = await page.waitForFunction(({ dx, id, current, bounds }) => {
    const now = document.querySelector(current).getBoundingClientRect();
    if (Math.abs(now.left - bounds.x - dx) > 1.5) return false;
    const preview = [...document.querySelectorAll('.lightbox-neighbor img')]
      .find(image => image.naturalWidth && image.currentSrc.includes('/' + id + '.svg'));
    if (!preview) return false;
    const rect = preview.getBoundingClientRect();
    return {
      gap: dx < 0 ? rect.left - now.right : now.left - rect.right,
      x: Math.floor(dx < 0 ? rect.left + 38 : rect.right - 38),
      y: Math.floor(rect.top + rect.height / 2),
    };
  }, { dx, id, current, bounds });
  const { gap, x, y } = await next.jsonValue();
  assert.ok(Math.abs(gap - 12) < 1.5, `Expected a 12px gap before ${id}, got ${gap}px`);
  const patch = await page.screenshot({ clip: { x, y, width: 2, height: 2 } });
  const rgb = await page.evaluate(async encoded => {
    const image = await createImageBitmap(new Blob([Uint8Array.from(atob(encoded), c => c.charCodeAt(0))]));
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.drawImage(image, 0, 0);
    image.close();
    return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3);
  }, patch.toString('base64'));
  const channel = id === 'blue' ? 2 : 0;
  assert.ok(rgb[channel] > 150 && rgb.every((v, i) => i === channel || v < 100), `Expected ${id}, got RGB ${rgb}`);
}

const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const errors = [];
  let rows = photos;
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(() => {
    sessionStorage.setItem('pic4pick_intro_seen', '1');
    localStorage.setItem('pic4pick_env_overrides', JSON.stringify({
      VITE_SUPABASE_URL: 'https://gestures-data.invalid', VITE_SUPABASE_ANON_KEY: 'sb_publishable_fixture',
      VITE_API_BASE_URL: 'https://gestures-api.invalid',
    }));
  });
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/rest/v1/photos') return route.fulfill({ json: rows });
    if (url.hostname === 'gestures-images.invalid') {
      const { color, id } = photos.find(photo => photo.image_url === url.href);
      const [w, h] = id === 'kodak' ? [600, 900] : [900, 600];
      return route.fulfill({ contentType: 'image/svg+xml', body:
        `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="${color}"/></svg>` });
    }
    if (url.origin === new URL(base).origin && route.request().method() === 'GET') return route.continue();
    return route.fulfill({ json: [] });
  });
  await page.goto(base, { waitUntil: 'domcontentloaded' });
  const touch = await touchInput(page);
  const settled = (id, bounds) => page.waitForFunction(({ id, current, temporary, bounds }) => {
    const image = document.querySelector(current);
    if (!image?.naturalWidth || image.alt !== id || getComputedStyle(image).opacity !== '1'
      || document.querySelector(temporary) || document.querySelector('.lightbox')?.dataset.state !== 'open') return false;
    const rect = image.getBoundingClientRect();
    return Math.abs(rect.left + rect.width / 2 - innerWidth / 2) < 1.5 &&
      (!bounds || ['width', 'height', 'top'].every(k => Math.abs(rect[k] - (k === 'top' ? bounds.y : bounds[k])) < 1.5));
  }, { id, current, temporary, bounds });
  const open = async id => {
    const card = page.locator(`.photo-card[data-photo-id="${id}"]`);
    await card.locator('img.loaded').waitFor();
    await card.tap();
    await settled(id);
    return page.locator(current).boundingBox();
  };
  const closed = async () => {
    await page.locator('.lightbox.active').waitFor({ state: 'hidden' });
    assert.equal(await page.locator(temporary).count(), 0, 'Dismissal must clean up all temporary layers');
    assert.equal(await page.locator(current).count(), 0);
  };
  const bounds = await open('green');
  await touch.down();
  await touch.move(-146, 0, 80);
  await checkNeighbor(page, -146, 'blue', bounds);
  await touch.move(146, 0, 170);
  await checkNeighbor(page, 146, 'red', bounds);
  await touch.move(26, 0, 215);
  await touch.up(235);
  await settled('green', bounds);

  await touch.down();
  await touch.move(141, 0, 70);
  await touch.cancel(100);
  await settled('green', bounds);
  // Almost the same distance, very different release velocities.
  await touch.down();
  await touch.move(-20, 0, 120);
  await touch.move(-40, 0, 270);
  await touch.up(300);
  await settled('green', bounds);
  await touch.down();
  await touch.move(-20, 0, 25);
  await touch.move(-45, 0, 50);
  await touch.up(60);
  await settled('blue', bounds);

  await touch.down();
  await touch.move(2, 60, 240);
  await touch.up(310);
  await settled('blue', bounds);
  await touch.down();
  await touch.move(3, 175, 130);
  await page.waitForFunction(({ current, bounds }) => {
    const rect = document.querySelector(current).getBoundingClientRect();
    return rect.width < bounds.width - 2 && rect.top > bounds.y + 100;
  }, { current, bounds });
  const fading = await page.evaluate(() => ['.lightbox-drag-shade', '.lightbox-actions', '.lightbox-navigation']
    .map(selector => Number(getComputedStyle(document.querySelector(selector)).opacity)));
  assert.ok(fading.every(opacity => opacity > 0 && opacity < 0.7), 'Backdrop and controls fade with the pull');
  await touch.cancel(150);
  await settled('blue', bounds);
  await touch.down();
  await touch.move(1, 200, 240);
  await touch.up(300);
  await page.locator('.photo-card[data-photo-id="blue"][data-shared-photo-source]').waitFor({ state: 'attached', timeout: 1800 });
  await closed();

  // Start a second swipe while the first incoming page is still in motion.
  await open('red');
  await touch.down();
  await touch.move(-155, 0, 85);
  await page.waitForSelector('.lightbox-neighbor img');
  await touch.up(105);
  await page.waitForFunction(() => {
    const next = document.querySelector('.lightbox-neighbor img');
    return next && next.getBoundingClientRect().left < innerWidth * 0.2;
  }, null, { timeout: 2000 });
  await touch.down(bounds);
  await touch.move(-150, 0, 95);
  await page.waitForSelector('.lightbox-neighbor img[src*="blue.svg"]', { timeout: 2000 });
  await touch.up(115);
  await settled('blue', bounds);
  await page.keyboard.press('Escape');
  await closed();

  await page.getByRole('tab', { name: '胶片', exact: true }).tap();
  const film = await open('fuji');
  const frame = page.locator('.lightbox-panel > .lightbox-film-frame');
  const edge = frame.locator('svg image').first();
  assert.match(await edge.getAttribute('href'), /fuji-c200\./);
  const originalFrame = await frame.boundingBox();
  await touch.down();
  await touch.move(-160, 0, 160);
  await page.waitForFunction(x => Math.abs(document.querySelector('.lightbox-panel > .lightbox-film-frame')
    .getBoundingClientRect().x - x) < 1.5, originalFrame.x - 160);
  assert.ok(Math.abs((await page.locator(current).boundingBox()).x - film.x + 160) < 1.5);
  // With exactly two photos, both directions have the same neighbor ID.
  const adjacent = page.locator('.lightbox-neighbor .lightbox-film-frame');
  const right = await adjacent.boundingBox();
  await touch.move(160, 0, 260);
  await page.waitForFunction(() => document.querySelector('.lightbox-neighbor .lightbox-film-frame')
    ?.getBoundingClientRect().left < 0);
  const left = await adjacent.boundingBox();
  const rightGap = right.x - (originalFrame.x + originalFrame.width - 160);
  const leftGap = originalFrame.x + 160 - (left.x + left.width);
  // The Kodak scan has unequal edges. Keep at least 12px plus any clearance
  // needed to move the old frame completely out of view.
  assert.ok([leftGap, rightGap].every(gap => gap >= 11.9 && gap < 14),
    `Reversing the two film frames left gaps of ${leftGap}px and ${rightGap}px`);
  await touch.up(310);
  await settled('kodak');
  assert.match(await edge.getAttribute('href'), /kodak-gold-200\./);
  const portrait = await page.locator(current).boundingBox();
  assert.ok(Math.abs(portrait.width / portrait.height - 2 / 3) < 0.015);
  await touch.down();
  await touch.move(0, 120, 180);
  await page.waitForFunction(() => document.querySelector('.lightbox').dataset.dragAxis === 'y');
  const pulled = await page.locator(current).boundingBox();
  const border = await frame.boundingBox();
  assert.ok(pulled.width < portrait.width && Math.abs(pulled.y - border.y) < 1.5
    && Math.abs(pulled.height - border.height) < 1.5, 'Portrait frame follows the aperture during a downward pull');
  await touch.cancel(200);
  await settled('kodak', portrait);
  await page.keyboard.press('Escape');
  await closed();

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.getByRole('tab', { name: '最新', exact: true }).tap();
  await open('green');
  await touch.down();
  await touch.move(140, 0, 120);
  await page.waitForFunction(({ current, left }) =>
    Math.abs(document.querySelector(current).getBoundingClientRect().x - left) < 1.5,
  { current, left: bounds.x + 140 });
  await touch.up(180);
  await settled('red', bounds);
  await page.keyboard.press('Escape');
  await closed();

  rows = photos.slice(0, 1);
  await page.evaluate(() => localStorage.removeItem('pic4pick_public_photos_v1'));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await open('red');
  assert.equal(await page.locator('.lightbox-navigation').count(), 0);
  await touch.down();
  await touch.move(0, 200, 250);
  await touch.up(310);
  await closed();
  assert.deepEqual(errors, []);
  console.log('Mobile gestures passed: neighbor pixels and gap, reversal, velocity, cancel, dismissal, film, reduced motion and single photo.');
} finally { await browser.close(); }
