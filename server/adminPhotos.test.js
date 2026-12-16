import assert from 'node:assert/strict';
import test from 'node:test';
import { listAdminPhotos, patchAdminPhoto } from './adminPhotos.js';
import { PHOTO_SELECT_FIELDS } from './photoFields.js';

test('admin pagination survives a lower REST row cap and equal timestamps across pages', async () => {
  const photos = Array.from({ length: 1005 }, (_, index) => ({
    id: String(index + 1).padStart(4, '0'),
    created_at: index === 1004 ? '2026-01-02T00:00:00Z' : '2026-01-01T00:00:00Z',
  }));
  const cursors = [];
  const db = async (table, params) => {
    assert.equal(table, 'photos');
    assert.equal(params.get('select'), PHOTO_SELECT_FIELDS);
    assert.equal(params.get('order'), 'id.asc');
    const cursor = params.get('id');
    cursors.push(cursor);
    const limit = Math.min(Number(params.get('limit')), 500);
    return photos.filter(photo => !cursor || photo.id > cursor.slice(3)).slice(0, limit);
  };
  const rows = await listAdminPhotos(db);
  assert.deepEqual(cursors, [null, 'gt.0500', 'gt.1000', 'gt.1005']);
  assert.deepEqual(rows, [photos.at(-1), ...photos.slice(0, -1)]);
  assert.deepEqual(await listAdminPhotos(db, '2'), [photos.at(-1), photos[0]]);
});

test('admin pagination never returns an incomplete list when a later page fails or repeats', async () => {
  for (const next of [null, {}, [{ id: 'a' }], [{}]]) {
    const db = async (_, params) => params.has('id') ? next : [{ id: 'a' }];
    await assert.rejects(listAdminPhotos(db), { status: 502 });
  }
  for (const limit of ['0', '-1', '2.5', 'abc']) {
    await assert.rejects(listAdminPhotos(assert.fail, limit), { status: 400 });
  }
});

test('review updates only the current pending row and preserves concurrent metadata edits', async () => {
  const current = { id: 'a', status: 'pending', title: '另一窗口修改的标题', hidden: true, film_stock: 'Fuji C200' };
  const db = async (table, params, options) => {
    assert.equal(table, 'photos');
    assert.equal(params.get('id'), 'eq.a');
    assert.equal(params.get('select'), PHOTO_SELECT_FIELDS);
    assert.equal(options.method, 'PATCH');
    assert.equal(options.prefer, 'return=representation');
    if (params.get('status') !== `eq.${current.status}`) return [];
    Object.assign(current, options.body);
    return [{ ...current }];
  };
  const reject = { status: 'rejected', reject_reason: '曝光不足' };
  const approve = { status: 'approved', reject_reason: null };
  const resubmit = { status: 'pending', reject_reason: null };
  const original = { ...current };
  assert.deepEqual(await patchAdminPhoto(db, 'a', reject), [{ ...original, ...reject }]);
  await assert.rejects(patchAdminPhoto(db, 'a', approve), { status: 409 });
  assert.deepEqual(current, { ...original, ...reject });
  assert.deepEqual(await patchAdminPhoto(db, 'a', resubmit), [{ ...original, ...resubmit }]);
  await assert.rejects(patchAdminPhoto(db, 'a', resubmit), { status: 409 });
  assert.deepEqual(await patchAdminPhoto(db, 'a', approve), [{ ...original, ...approve }]);
  await assert.rejects(patchAdminPhoto(db, 'a', reject), { status: 409 });
  await assert.rejects(patchAdminPhoto(async () => [original], 'a', approve), { status: 502 });
});

test('empty patches and reviews including unrelated fields fail before database access', async () => {
  for (const patch of [null, [], {}, { id: 'b' }, { status: 'invalid' }, { status: 'approved', hidden: false }]) {
    await assert.rejects(patchAdminPhoto(assert.fail, 'a', patch), { status: 400 });
  }
});

test('ordinary edits need a matching returned row and do not require a pending status', async () => {
  const edit = { title: '更新', film_stock: 'Kodak Gold 200' };
  const saved = [{ id: 'a', status: 'approved', ...edit }];
  const db = async (_, params, options) => {
    assert.equal(params.has('status'), false);
    assert.deepEqual(options.body, edit);
    return saved;
  };
  assert.deepEqual(await patchAdminPhoto(db, 'a', edit), saved);
  await assert.rejects(patchAdminPhoto(async () => [], 'a', edit), { status: 404 });
  for (const rows of [null, {}, [{ id: 'b' }], [{ id: 'a' }, { id: 'a' }]]) {
    await assert.rejects(patchAdminPhoto(async () => rows, 'a', edit), { status: 502 });
  }
});
