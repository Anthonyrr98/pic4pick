import { PHOTO_SELECT_FIELDS } from './photoFields.js';

const fail = (status, message) => Object.assign(new Error(message), { status });

// Both admin clients search and paginate locally. A database page can be
// shorter than the requested size when the project has a lower REST row cap.
export async function listAdminPhotos(db, requestedLimit) {
  const limit = Number(requestedLimit);
  if (requestedLimit !== undefined && (!Number.isSafeInteger(limit) || limit < 1)) {
    throw fail(400, '作品数量限制必须是正整数');
  }
  const rows = [];
  let cursor;
  for (;;) {
    const params = new URLSearchParams({
      select: PHOTO_SELECT_FIELDS, order: 'id.asc', limit: '1000',
    });
    if (cursor) params.set('id', `gt.${cursor}`);
    const page = await db('photos', params);
    if (!Array.isArray(page)) throw fail(502, '作品列表返回格式错误');
    if (!page.length) break;
    for (const row of page) {
      if (typeof row?.id !== 'string' || !row.id || (cursor && row.id <= cursor)) {
        throw fail(502, '作品列表分页顺序错误，请重试');
      }
      rows.push(row);
      cursor = row.id;
    }
  }
  // Preserve the newest-first UI and stable ID order for equal timestamps.
  rows.sort((a, b) => (Date.parse(b.created_at) || 0) - (Date.parse(a.created_at) || 0));
  return requestedLimit === undefined ? rows : rows.slice(0, limit);
}

export async function patchAdminPhoto(db, id, patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch) || !Object.keys(patch).length) {
    throw fail(400, '请提供需要更新的作品信息');
  }
  if (Object.hasOwn(patch, 'id')) throw fail(400, '不能修改作品 ID');
  const params = new URLSearchParams({ id: `eq.${id}`, select: PHOTO_SELECT_FIELDS });
  const review = Object.hasOwn(patch, 'status');
  if (review) {
    if (!['pending', 'approved', 'rejected'].includes(patch.status)
        || Object.keys(patch).some(key => key !== 'status' && key !== 'reject_reason')) {
      throw fail(400, '审核时只能更新状态和拒绝原因');
    }
    // Match the expected state atomically with the write. A review can never
    // create a missing row or overwrite a decision made in another session.
    params.set('status', patch.status === 'pending' ? 'eq.rejected' : 'eq.pending');
  }
  const rows = await db('photos', params, {
    method: 'PATCH', body: patch, prefer: 'return=representation',
  });
  if (Array.isArray(rows) && !rows.length) {
    if (review) throw fail(409, '作品已删除或审核状态已变化，请刷新列表');
    throw fail(404, '作品不存在或已删除，请刷新列表');
  }
  if (!Array.isArray(rows) || rows.length !== 1 || rows[0]?.id !== id.toLowerCase()
      || (review && rows[0].status !== patch.status)) {
    throw fail(502, '无法确认作品更新结果，请刷新列表');
  }
  return rows;
}
