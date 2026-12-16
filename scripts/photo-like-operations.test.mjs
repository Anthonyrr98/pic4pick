import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { build } from 'esbuild';

const bundle = await build({ entryPoints: ['src/utils/photoLikeOperations.ts'], bundle: true, write: false, format: 'esm' });
const { createLikeId, pendingLike, sendLike } = await import('data:text/javascript;base64,' +
  Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
const operation = { operationId: randomUUID(), delta: 1, createdAt: Date.now() };
const url = '/api/v2/photos/one/likes';
const rateLimited = () => new Response(null, { status: 429 });

test('a LAN browser without randomUUID can still generate a reusable v4 operation ID', () => {
  const operationId = createLikeId({ getRandomValues: bytes => bytes.fill(255) });
  assert.equal(operationId, 'ffffffff-ffff-4fff-bfff-ffffffffffff');
  assert.ok(pendingLike({ ...operation, operationId }));
});

test('only reuse recent, valid pending likes', () => {
  assert.deepEqual(pendingLike(operation), operation);
  for (const invalid of [null, {}, { ...operation, createdAt: Date.now() - 7 * 86400_000 },
    { ...operation, delta: 0 }, { ...operation, operationId: 'broken' }]) {
    assert.equal(pendingLike(invalid), null);
  }
});

test('a rejected first request can roll back while a throttled replay stays pending', async () => {
  let count = 0;
  const result = await sendLike(url, 'one', operation, false, () => { count++; return rateLimited(); });
  assert.equal(result.kind, 'rejected');
  assert.equal(count, 1);
  assert.equal((await sendLike(url, 'one', operation, true, rateLimited)).kind, 'uncertain');
  let lost = false;
  assert.equal((await sendLike(url, 'one', operation, false, () => {
    if (lost) return rateLimited();
    lost = true;
    throw new Error('lost response');
  })).kind, 'uncertain');
});

test('lost acknowledgement replays the same PATCH once and returns the authoritative count', async () => {
  const requests = [];
  const result = await sendLike(url, 'one', operation, false, (target, options) => {
    assert.equal(target, url);
    assert.equal(options.method, 'PATCH');
    requests.push(JSON.parse(options.body));
    if (requests.length === 1) throw new Error('lost response');
    return Response.json({ success: true, data: { id: 'one', likes: 17 } });
  });
  const body = { delta: 1, operationId: operation.operationId };
  assert.deepEqual(requests, [body, body]);
  assert.deepEqual(result, { kind: 'confirmed', likes: 17 });
});

test('missing or mismatched acknowledgements never confirm a like or retry indefinitely', async () => {
  for (const data of [null, { id: 'two', likes: 8 }, { id: 'one', likes: -1 }, { id: 'one', likes: 1.1 }]) {
    let attempts = 0;
    const result = await sendLike(url, 'one', operation, false, () => {
      attempts++;
      return Response.json({ success: true, data });
    });
    assert.equal(result.kind, 'uncertain');
    assert.equal(attempts, 2);
  }
});
