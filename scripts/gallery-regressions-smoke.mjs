import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const base = process.env.UI_BASE_URL || 'http://127.0.0.1:5173';
const host = 'fixture.oss-cn-beijing.aliyuncs.com';
const films = [
  ['kodak-gold-200', 'Kodak Gold 200', 400, 400],
  ['fuji-c200', 'Fuji C200', 601, 400],
  ['fuji-c200', 'Fuji C200', 399, 400],
  ['kodak-gold-200', 'Kodak Gold 200', 400, 600],
  ['kodak-gold-200', 'Kodak Gold 200', 401, 400],
  ['fuji-simple-ace', '富士一次性相机', 400, 600],
  ['fuji-simple-ace', 'FUJIFILM SIMPLE ACE 400', 600, 400],
];
const rows = films.map(([, stock], index) => ({
  id: 'film-' + index, title: '照片' + index, status: 'approved', hidden: false, likes: 5,
  image_url: 'https://' + host + '/ore/2026/10/22/' + index + '.jpg',
  category: '胶片', shot_date: '2026-01-01', created_at: '2026-01-01T12:00:00Z',
  ...(index % 2 ? { film_stock: stock } : { tags: '旅行, film_stock:' + stock }),
}));
const browser = await chromium.launch({ headless: true });
const errors = [];
const writes = [];
const downloads = [];
let release;
const pending = new Promise(resolve => { release = resolve; });
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 },
    timezoneId: 'America/Los_Angeles', reducedMotion: 'reduce' });
  await context.addInitScript(baseUrl => {
    sessionStorage.setItem('pic4pick_intro_seen', '1');
    localStorage.setItem('pic4pick_env_overrides', JSON.stringify({
      VITE_SUPABASE_URL: 'https://gallery-test.invalid', VITE_SUPABASE_ANON_KEY: 'sb_publishable_fixture',
      VITE_API_BASE_URL: baseUrl,
    }));
  }, base);
  await context.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname === '/rest/v1/photos') return route.fulfill({ json: rows });
    if (url.pathname === '/api/v2/photos/film-0/likes') {
      const body = request.postDataJSON();
      writes.push(body);
      if (writes.length === 1) return route.fulfill({ status: 429, json: {} });
      if (writes.length === 2) {
        await pending;
        rows[0].likes = 8;
        return route.abort('failed');
      }
      if (writes.length === 3) return route.fulfill({ status: 503, json: {} });
      if (writes.length === 5) rows[0].likes--;
      return route.fulfill({ json: { success: true, data: { id: 'film-0', likes: rows[0].likes } } });
    }
    if (url.hostname === host) {
      if (['fetch', 'xhr'].includes(request.resourceType())) downloads.push(url.pathname);
      const [, , w, h] = films[Number(url.pathname.split('/').pop().split('.')[0])];
      return route.fulfill({ contentType: 'image/svg+xml',
        body: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%"/></svg>` });
    }
    if (url.origin === new URL(base).origin && !url.pathname.startsWith('/api/')) return route.continue();
    return route.fulfill({ json: [] });
  });
  const page = await context.newPage();
  page.setDefaultNavigationTimeout(90_000);
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(base, { waitUntil: 'networkidle' });
  const card = index => page.locator('[data-photo-id="film-' + index + '"].photo-card');
  const heart = card(0).locator('.like-badge');
  const count = card(0).locator('.like-badge-count');
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('camarts_liked_photos') || '[]'));
  const order = () => page.locator('.photo-card').evaluateAll(items => items.map(item => item.dataset.photoId));
  await heart.click();
  await page.getByText(/点赞更新失败/).waitFor();
  assert.equal(await count.textContent(), '5');
  assert.equal(await heart.getAttribute('aria-pressed'), 'false');
  assert.deepEqual(await saved(), []);
  await page.reload({ waitUntil: 'networkidle' });
  await page.getByRole('tab', { name: '随览', exact: true }).click();
  const initial = await order();
  await heart.click();
  await heart.click();
  assert.equal(await count.textContent(), '6');
  assert.deepEqual(await order(), initial);
  release();
  await page.getByText(/暂时无法确认点赞结果/).waitFor();
  assert.deepEqual(writes.map(op => op.delta), [1, 1, 1]);
  assert.notEqual(writes[0].operationId, writes[1].operationId);
  assert.deepEqual(writes[1], writes[2]);
  assert.deepEqual(await saved(), []);
  assert.deepEqual(await order(), initial);
  await page.reload({ waitUntil: 'networkidle' });
  assert.equal(await count.textContent(), '8');
  await heart.click();
  await page.waitForFunction(() => localStorage.getItem('camarts_liked_photos') === '["film-0"]');
  assert.deepEqual(writes[3], writes[1]);
  assert.equal(await count.textContent(), '8');
  await heart.click();
  await count.getByText('7', { exact: true }).waitFor();
  await page.waitForFunction(() => localStorage.getItem('camarts_liked_photos') === '[]');
  assert.equal(writes[4].delta, -1);

  await card(0).click();
  await page.locator('.lightbox-download').waitFor();
  assert.deepEqual(downloads, [], 'Opening the lightbox should not fetch EXIF');
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('.lightbox-download').click()]);
  assert.equal(download.suggestedFilename(), '照片0.jpg');
  assert.deepEqual(downloads, ['/origin/2026/10/22/0.jpg']);
  await page.locator('.lightbox-details-trigger').click();
  const details = page.locator('.photo-details-sheet');
  await details.waitFor();
  assert.match(await details.innerText(), /2026年1月1日/);
  assert.match(await details.innerText(), /未记录/);
  assert.doesNotMatch(await details.innerText(), /50mm|f\/2\.8|1\/125|ISO 200/);
  await page.keyboard.press('Escape');
  await details.waitFor({ state: 'hidden' });
  await page.keyboard.press('Escape');
  await page.locator('.lightbox.active').waitFor({ state: 'hidden' });
  await page.getByRole('tab', { name: '胶片', exact: true }).click();
  for (const [index, [frame, , width, height]] of films.entries()) {
    const orientation = width >= height ? 'landscape' : 'portrait';
    await card(index).scrollIntoViewIfNeeded();
    const border = card(index).locator('.film-negative--' + orientation + '.film-negative--' + frame);
    await border.locator('img.loaded').waitFor();
    const expected = '/film-frames/' + frame + '.webp';
    assert.equal(await border.locator('svg image').first().getAttribute('href'), expected);
    await card(index).click();
    const panel = page.locator('.lightbox.active .lightbox-panel--' + frame);
    await panel.locator('.lightbox-media img').first().waitFor();
    await page.waitForFunction(() => document.querySelector('.lightbox-media img')?.naturalWidth > 0);
    assert.equal(await panel.locator('.lightbox-film-frame svg image').first().getAttribute('href'), expected);
    assert.equal(await panel.evaluate(node => node.classList.contains('lightbox-panel--film-portrait')), width < height);
    await page.keyboard.press('Escape');
    await page.locator('.lightbox.active').waitFor({ state: 'hidden' });
  }
  assert.deepEqual(errors, []);
  console.log('Gallery regressions passed for likes and retries, shuffle, original downloads, dates, EXIF and film frames.');
} finally {
  release();
  await browser.close();
}
