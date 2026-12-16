import assert from 'node:assert/strict';
import test from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { createSpatialOssClient } from '../server/spatialDepthStorage.js';
import { cleanupOldDepths, downloadImage, readSpatialRows } from './spatial-gpu/worker-storage.mjs';

const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const path = (id, version = 1) => `${uuid(id)}/${uuid(version)}.png`;
const entry = id => ({ photo_id: uuid(id), generation: uuid(1), depth_path: path(id), status: 'ready' });
const now = Date.parse('2026-05-01T00:00:00Z');
const old = new Date(now - 7200_000).toISOString();
const recent = new Date(now - 1000).toISOString();

// Use the real query builder with an in-memory, page-capped PostgREST response.
function inventory(rows, cap = 1000, override = () => {}) {
  const fetch = async (input, options) => {
    const params = new URL(input).searchParams;
    assert.equal(params.get('order'), 'photo_id.asc');
    assert.match(options.headers.get('prefer'), /count=exact/);
    const result = override(params);
    if (result) return result;
    let page = rows;
    if (params.get('status') === 'eq.ready') page = page.filter(r => r.status === 'ready');
    for (const filter of params.getAll('photo_id')) {
      if (filter.startsWith('gt.')) page = page.filter(r => r.photo_id > filter.slice(3));
      if (filter.startsWith('in.')) page = page.filter(r => filter.includes(r.photo_id));
    }
    const count = page.length;
    page = page.slice(0, Math.min(cap, Number(params.get('limit'))));
    const range = page.length ? `0-${page.length - 1}` : '*';
    return Response.json(page, { headers: { 'Content-Range': `${range}/${count}` } });
  };
  return createClient('https://fixture.invalid', 'fixture', { global: { fetch }, auth: { persistSession: false } });
}

function stores(db, objects, legacy = []) {
  const deleted = { oss: [], legacy: [] };
  const folders = new Map();
  for (const key of legacy) {
    const [folder, name] = key.split('/');
    if (!folders.has(folder)) folders.set(folder, []);
    folders.get(folder).push({ name, created_at: old });
  }
  const spatialOss = {
    async list({ marker, prefix, 'max-keys': limit }) {
      const start = Number(marker || 0);
      const page = objects.slice(start, start + limit).map(([key, lastModified = old]) => ({ name: prefix + key, lastModified }));
      return { objects: page, isTruncated: objects.length > start + limit, nextMarker: String(start + limit) };
    },
    async delete(key) { deleted.oss.push(key); },
  };
  const bucket = {
    async list(folder, { offset, limit }) {
      const items = folder ? folders.get(folder) : [...folders.keys()].map(name => ({ name }));
      return { data: items.slice(offset, offset + limit) };
    },
    async remove(paths) { deleted.legacy.push(...paths); return {}; },
  };
  return { deleted, db, spatialOss, bucket, now };
}

test('sweep protects the 1001st reference, active generations and recent uploads in both stores', async () => {
  const rows = Array.from({ length: 1001 }, (_, i) => entry(i + 1));
  rows.push({ ...entry(1002), depth_path: null, status: 'processing' });
  const objects = [...rows.map((_, i) => [path(i + 1)]), [path(1003), recent], [path(1004)], ['other/file.png']];
  const legacy = [...rows.map((_, i) => path(i + 1)), path(1004)];
  const f = stores(inventory(rows), objects, legacy);
  assert.deepEqual(await cleanupOldDepths(f), { oss: 1, legacy: 1 });
  assert.deepEqual(f.deleted, { oss: ['spatial-depth/' + path(1004)], legacy: [path(1004)] });
  assert.equal((await readSpatialRows(f.db, { readyOnly: true })).length, 1001);
});

test('OSS SDK empty, single-object and multi-page listings are supported without network access', async () => {
  const sdk = createSpatialOssClient({ ALIYUN_OSS_REGION: 'cn-beijing', ALIYUN_OSS_BUCKET: 'fixture',
    ALIYUN_OSS_ACCESS_KEY_ID: 'fixture', ALIYUN_OSS_ACCESS_KEY_SECRET: 'fixture' });
  const prefix = 'spatial-depth/';
  const first = prefix + path(1);
  const second = prefix + path(2);
  const object = key => ({ Key: key, LastModified: old, Owner: {} });
  const replies = [
    { IsTruncated: 'false' },
    { IsTruncated: 'true', Contents: object(first), NextMarker: first },
    { IsTruncated: 'false', Contents: [object(second), object(prefix + 'unknown.png')] },
  ];
  const markers = [];
  sdk.request = async ({ method, query }) => {
    assert.equal(method, 'GET');
    assert.equal(query.prefix, prefix);
    markers.push(query.marker);
    return { data: replies.shift() };
  };
  const f = stores(inventory([entry(1)]), []);
  f.spatialOss.list = sdk.list.bind(sdk);
  assert.deepEqual(await cleanupOldDepths(f), { oss: 0, legacy: 0 });
  assert.deepEqual(await cleanupOldDepths(f), { oss: 1, legacy: 0 });
  assert.deepEqual(f.deleted.oss, [second]);
  assert.deepEqual(markers, [undefined, undefined, first]);
  assert.equal(replies.length, 0);
});

test('missing or repeated OSS markers leave both stores untouched', async () => {
  for (const nextMarker of [null, '', 'repeated']) {
    const f = stores(inventory([]), [], [path(1)]);
    f.spatialOss.list = async () => ({ isTruncated: true, nextMarker,
      objects: [{ name: 'spatial-depth/' + path(1), lastModified: old }] });
    await assert.rejects(cleanupOldDepths(f), /Invalid OSS page/);
    assert.deepEqual(f.deleted, { oss: [], legacy: [] });
  }
});

test('sweep scans every legacy generation and rechecks newly referenced candidates', async () => {
  const rows = [entry(2)];
  const db = inventory(rows, 1, params => {
    if (params.get('photo_id')?.startsWith('in.')) rows.unshift(entry(1));
  });
  const legacy = Array.from({ length: 101 }, (_, i) => path(2, i + 1));
  const f = stores(db, [[path(1)], [path(2, 2)]], [path(1), ...legacy]);
  await cleanupOldDepths(f);
  assert.deepEqual(f.deleted.oss, ['spatial-depth/' + path(2, 2)]);
  assert.deepEqual(f.deleted.legacy, legacy.slice(1));
});

test('failed pages, missing counts and failed rechecks abort both stores before deletion', async () => {
  for (const override of [
    p => p.get('photo_id')?.startsWith('gt.') && Response.json({ message: 'failure' }, { status: 400 }),
    () => Response.json([]),
    p => p.get('photo_id')?.startsWith('in.') && Response.json([], { headers: { 'Content-Range': '*/1' } }),
  ]) {
    const f = stores(inventory([entry(1), entry(2)], 1, override), [[path(3)]], [path(3)]);
    await assert.rejects(cleanupOldDepths(f), /failure|Incomplete spatial inventory/);
    assert.deepEqual(f.deleted, { oss: [], legacy: [] });
  }
});

test('a changing reference count between pages cancels the entire sweep', async () => {
  const rows = [entry(1), entry(2)];
  const db = inventory(rows, 1, params => {
    if (params.get('photo_id')?.startsWith('gt.')) rows.push(entry(3));
  });
  const f = stores(db, [[path(4)]], [path(4)]);
  await assert.rejects(cleanupOldDepths(f), /inventory changed/);
  assert.deepEqual(f.deleted, { oss: [], legacy: [] });
});

test('a broken storage listing cannot trigger a partial sweep', async () => {
  const f = stores(inventory([entry(1)]), [[path(2)]], [path(2)]);
  f.bucket.list = async () => ({ error: { message: 'list failed' } });
  await assert.rejects(cleanupOldDepths(f), /list failed/);
  assert.deepEqual(f.deleted, { oss: [], legacy: [] });
});

const MiB = 1024 * 1024;
const photo = 'https://fixture.invalid/origin/photo.png';
const allowed = new Set(['fixture.invalid']);
async function download(size, declared) {
  const chunk = new Uint8Array(MiB);
  let remaining = size, total = 0;
  const fetch = async (url, options) => {
    assert.equal(url.href, photo);
    assert.equal(options.redirect, 'error');
    const headers = { 'Content-Type': 'image/png' };
    if (declared !== undefined) headers['Content-Length'] = String(declared);
    return new Response(new ReadableStream({
      pull(controller) {
        if (remaining === 0) return controller.close();
        const part = chunk.subarray(0, remaining);
        remaining -= part.byteLength;
        controller.enqueue(part);
      },
    }), { headers });
  };
  for await (const bytes of downloadImage(photo, allowed, fetch)) total += bytes.byteLength;
  return total;
}

test('original image downloads stream through the 100 MiB upload limit', async () => {
  assert.equal(await download(60 * MiB, 60 * MiB), 60 * MiB);
  assert.equal(await download(100 * MiB), 100 * MiB);
  await assert.rejects(download(1, 100 * MiB + 1), /exceeds 100 MiB/);
  await assert.rejects(download(100 * MiB + 1), /exceeds 100 MiB/);
  await assert.rejects(download(100 * MiB + 1, 1), /exceeds 100 MiB/);
});
