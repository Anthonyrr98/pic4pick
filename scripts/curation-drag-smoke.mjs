import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { chromium } from 'playwright';

// Use the real panel in a full-height map viewport without fetching any tiles.
const styles = await Promise.all(['App.css', 'themes/themes.css', 'pages/gallery/components/CurationPanel.css']
  .map(path => readFile(new URL('../src/' + path, import.meta.url), 'utf8')));
const { outputFiles } = await build({
  stdin: { resolveDir: process.cwd(), loader: 'jsx', contents: `
    import React, { StrictMode, useState } from 'react';
    import { createRoot } from 'react-dom/client';
    import { CurationPanel } from './src/pages/gallery/components/CurationPanel';
    const groups = Array.from({ length: 12 }, (_, i) => ({
      id: String(i), title: 'Region ' + i, items: [{ id: 'city-' + i, label: 'City', photos: [], photoCount: 1 }]
    }));
    function MapView() {
      const [collapsed, setCollapsed] = useState(false);
      const [active, setActive] = useState(true);
      window.setMapActive = setActive;
      return <main className="explore-fullscreen" hidden={!active}>
        <section id="explore-view">
          <CurationPanel isActive={active} isLoading={false} groups={groups}
            expandedCategories={{}} onToggleCategory={() => {}} onCityClick={() => {}}
            onPhotoClick={() => {}} activeCitySelection={null} isPanelCollapsed={collapsed}
            onTogglePanelCollapse={() => setCollapsed(value => !value)} />
        </section>
      </main>;
    }
    createRoot(document.getElementById('fixture')).render(<StrictMode><MapView /></StrictMode>);
  ` },
  bundle: true, write: false, format: 'esm', loader: { '.css': 'empty' },
  define: { 'process.env.NODE_ENV': '"development"', 'import.meta.env': '{}' },
});

const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(5000);
  await page.route('**/*', route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/panel.js') return route.fulfill({ contentType: 'text/javascript', body: outputFiles[0].text });
    if (path !== '/') return route.abort();
    return route.fulfill({ contentType: 'text/html', body: `<!doctype html>
      <html data-theme="paper"><head><meta name="viewport" content="width=device-width,initial-scale=1">
      <style>*{box-sizing:border-box}body{margin:0}[hidden]{display:none!important}
      ${styles.join('\n')}</style></head><body><div id="fixture" class="app-shell explore-mode"></div>
      <script type="module" src="/panel.js"></script></body></html>` });
  });
  await page.goto('https://curation-fixture.invalid/');
  const panel = page.locator('.curation-panel');
  const handle = page.locator('.curation-panel-toggle');
  const cdp = await page.context().newCDPSession(page);
  let point;
  // Explicit input timestamps keep the flick test independent of host load.
  let timestamp;
  const touch = (type, dy = 0, elapsed = 16) => {
    timestamp += elapsed / 1000;
    return cdp.send('Input.dispatchTouchEvent', { type, timestamp,
      touchPoints: type === 'touchEnd' || type === 'touchCancel' ? [] : [{ x: point.x, y: point.y + dy }] });
  };
  const start = async () => {
    const box = await handle.boundingBox();
    point = { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) };
    timestamp = Date.now() / 1000;
    await touch('touchStart', 0, 0);
  };
  const settle = async state => {
    await page.waitForFunction(expected => {
      const data = document.querySelector('.curation-panel')?.dataset;
      return data?.sheetState === expected && !data.dragging && data.focusTop !== undefined;
    }, state);
    const landing = Number(await panel.getAttribute('data-focus-top'));
    await page.waitForFunction(expected => {
      const sheet = document.querySelector('.curation-panel');
      return sheet?.dataset.sheetState === expected && !sheet.dataset.animating && !sheet.dataset.dragging
        && Math.abs(Number(sheet.dataset.focusTop) - sheet.getBoundingClientRect().top) < 1;
    }, state);
    const box = await panel.boundingBox();
    assert.ok(Math.abs(box.y - landing) < 1, `Map camera expected the settled ${state} top at ${landing}, got ${box.y}`);
    assert.ok(Math.abs(box.height - { peek: 78, compact: 380, expanded: 844 * 0.78 }[state]) < 1,
      `Wrong height for ${state}: ${box.height}`);
    return box;
  };
  const track = async (origin, dy) => {
    await touch('touchMove', dy, 200);
    await page.waitForFunction(top => {
      const sheet = document.querySelector('.curation-panel');
      return sheet.dataset.dragging === 'true' && Math.abs(sheet.getBoundingClientRect().top - top) < 2;
    }, origin.y + dy);
    const box = await panel.boundingBox();
    assert.ok(Math.abs(box.y + box.height - origin.y - origin.height) < 2, 'Sheet bottom stays anchored');
  };

  const compact = await settle('compact');
  const scroller = panel.locator('.curation-panel-scroll');
  const scrollEnd = await scroller.evaluate(el => {
    el.scrollTop = el.scrollHeight;
    return el.scrollTop;
  });
  assert.ok(scrollEnd > 0, 'The list has a scrollable range');
  await start();
  await track(compact, -24);
  assert.equal(await scroller.evaluate(el => el.scrollTop), scrollEnd, 'Starting a drag preserves the last visible row');
  await touch('touchEnd', 0, 180);
  await settle('compact');
  assert.equal(await scroller.evaluate(el => el.scrollTop), scrollEnd, 'Returning to compact preserves list position');
  await scroller.evaluate(el => { el.scrollTop = 0; });

  // A short flick crosses the velocity threshold without crossing the distance threshold.
  await start();
  await touch('touchMove', -18, 16);
  await touch('touchMove', -32, 16);
  await touch('touchEnd', 0, 8);
  const expanded = await settle('expanded');
  await start();
  await touch('touchMove', -70);
  await page.waitForFunction(top => document.querySelector('.curation-panel').getBoundingClientRect().top < top, expanded.y);
  assert.ok((await panel.boundingBox()).y > expanded.y - 70, 'The upper limit resists overdrag');
  await touch('touchCancel');
  await settle('expanded');
  await start();
  await track(expanded, 190);
  await touch('touchEnd', 0, 180);
  await settle('compact');
  await start();
  await track(compact, 190);
  await touch('touchEnd', 0, 180);
  const peek = await settle('peek');
  await start();
  await track(peek, -190);
  await touch('touchEnd', 0, 180);
  await settle('compact');

  // Freeze a real cancellation spring between frames so a slow CI machine
  // can grab the moving handle without guessing its future coordinates.
  await start();
  await track(compact, -130);
  // Installing the clock also overrides Event.timeStamp. Keep native CDP
  // timestamps for all of the slow drag and flick assertions above.
  await page.clock.install();
  await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now() + 500)));
  await touch('touchCancel');
  await page.clock.runFor(48);
  const caught = await panel.boundingBox();
  assert.ok(caught.y < compact.y - 2 && caught.y > compact.y - 130, 'Cancel is still settling');
  await start();
  await touch('touchMove', 24);
  await page.clock.resume();
  await page.waitForFunction(() => document.querySelector('.curation-panel').dataset.dragging === 'true');
  assert.ok(Math.abs((await panel.boundingBox()).y - caught.y - 24) < 2, 'Re-grabbing preserves the rendered pose');
  await touch('touchCancel');
  await settle('compact');

  await handle.tap();
  await settle('peek');
  await handle.press('Enter');
  await settle('compact');
  await start();
  await track(compact, -82);
  await page.evaluate(() => window.setMapActive(false));
  await panel.waitFor({ state: 'hidden' });
  await touch('touchCancel');
  assert.deepEqual(await panel.evaluate(sheet => [
    sheet.hasAttribute('data-focus-top'), sheet.hasAttribute('data-animating'), sheet.hasAttribute('data-dragging'),
    sheet.style.transform, sheet.querySelector('.curation-panel-body').style.transform,
  ]), [false, false, false, '', ''], 'Hidden panels release the map anchor and both transforms');
  await page.evaluate(() => window.setMapActive(true));
  await settle('compact');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await start();
  await track(compact, -190);
  await touch('touchEnd', 0, 180);
  await settle('expanded');
  assert.deepEqual(errors, []);
  console.log('Curation drag passed: tracking, velocity, three stops, resistance, re-grab, cancellation, focus and cleanup.');
} finally { await browser.close(); }
