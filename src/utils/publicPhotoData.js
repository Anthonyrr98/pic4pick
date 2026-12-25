import { PHOTO_SELECT_FIELDS } from './photoFields.js';

export const PUBLIC_PHOTO_CACHE_KEY = 'pic4pick_public_photos_v1';
export const PUBLIC_PHOTO_CACHE_MAX_AGE_MS = 5 * 60_000;
export const PUBLIC_PHOTO_REFRESH_INTERVAL_MS = 60_000;
const REQUEST_TIMEOUT_MS = 15_000;
const PAGE_SIZE = 1000;
const RETRY_PAGE_SIZE = 100;
const PUBLIC_FIELDS = PHOTO_SELECT_FIELDS.split(',').filter(field => field !== 'reject_reason');

const validRows = rows => Array.isArray(rows) && rows.every(row => row &&
  typeof row.id === 'string' && row.id.length > 0 && typeof row.image_url === 'string');
const isPublic = row => row.status === 'approved' && row.hidden === false;

// Cache metadata only. Requests use the public key and the existing anonymous RLS policy.
export function createPublicPhotoSource({ url, key, storage, onSnapshot, fetcher = fetch, now = Date.now,
  timeoutMs = REQUEST_TIMEOUT_MS }) {
  const source = url.replace(/\/+$/, '');
  let memory = null;
  let pending = null;
  let controller = null;
  let generation = 0;
  const likesDuringLoad = new Map();

  const usable = record => record?.version === 1 && record.source === source &&
    Number.isFinite(record.fetchedAt) && record.fetchedAt <= now() &&
    now() - record.fetchedAt < PUBLIC_PHOTO_CACHE_MAX_AGE_MS &&
    validRows(record.rows) && record.rows.every(isPublic);

  const readCache = () => {
    if (usable(memory)) return memory;
    memory = null;
    try {
      const cached = JSON.parse(storage?.getItem(PUBLIC_PHOTO_CACHE_KEY) || 'null');
      if (usable(cached)) return cached;
      // Another project's cache is never used or deleted on a configuration switch.
      if (cached?.source === source) storage?.removeItem(PUBLIC_PHOTO_CACHE_KEY);
    } catch { /* Private browsing, full storage and corrupt JSON must not block the gallery. */ }
    return null;
  };

  const saveCache = record => {
    try { storage?.setItem(PUBLIC_PHOTO_CACHE_KEY, JSON.stringify(record)); }
    catch { /* Keep the successful in-memory result if persistence is unavailable. */ }
  };

  // A confirmed write may arrive after a page was read but before the remaining
  // pages have arrived. Keep the server's count without extending the list TTL.
  const confirmLikes = (id, likes) => {
    if (pending) likesDuringLoad.set(id, likes);
    const cached = readCache();
    if (!cached?.rows.some(row => row.id === id && row.likes !== likes)) return;
    const updated = { ...cached, rows: cached.rows.map(row => row.id === id ? { ...row, likes } : row) };
    if (memory) memory = updated;
    saveCache(updated);
  };

  const load = () => {
    if (pending) return pending;
    // The bootstrap and React mount share one result, including StrictMode remounts.
    if (usable(memory) && now() - memory.fetchedAt < PUBLIC_PHOTO_REFRESH_INTERVAL_MS) {
      return Promise.resolve(memory);
    }
    const requestGeneration = generation;
    const requestController = new AbortController();
    controller = requestController;
    let timer;
    const query = async (cursor, limit) => {
      clearTimeout(timer);
      timer = setTimeout(() => requestController.abort(), timeoutMs);
      const params = new URLSearchParams({ select: PUBLIC_FIELDS.join(','), status: 'eq.approved',
        hidden: 'eq.false', limit: String(limit), order: 'id.asc', ...(cursor ? { id: 'gt.' + cursor } : {}) });
      const response = await fetcher(`${source}/rest/v1/photos?${params}`, {
        headers: { apikey: key, 'Accept-Profile': 'public',
          ...(!cursor ? { Prefer: 'count=exact' } : {}),
          ...(!key.startsWith('sb_publishable_') ? { Authorization: `Bearer ${key}` } : {}) },
        signal: requestController.signal,
      });
      const body = await response.json();
      if (!response.ok) {
        const error = new Error(body?.message || `作品列表读取失败 (${response.status})`);
        error.code = body?.code;
        throw error;
      }
      if (!validRows(body)) throw new Error('作品列表格式无效');
      const count = response.headers?.get('Content-Range')?.match(/\/(\d+)$/)?.[1];
      return { body, count: count === undefined ? null : Number(count) };
    };

    const task = (async () => {
      try {
        // The public partial index covers id. Page by this immutable, unique key
        // even when photos have identical or missing created_at timestamps.
        const seen = new Set();
        const rows = [];
        let cursor = null, total = null, limit = PAGE_SIZE;
        for (;;) {
          let page;
          try { page = await query(cursor, limit); }
          catch (error) {
            if (requestController.signal.aborted || limit === RETRY_PAGE_SIZE ||
                !(error.code === '57014' || /statement timeout/i.test(error.message))) throw error;
            limit = RETRY_PAGE_SIZE;
            continue;
          }
          if (requestController.signal.aborted) throw new DOMException('作品列表已更新', 'AbortError');
          if (!cursor) total = page.count;
          for (const row of page.body) {
            if (seen.has(row.id)) throw new Error('作品列表分页重复，请重试');
            seen.add(row.id);
            if (isPublic(row)) rows.push(Object.fromEntries(
              PUBLIC_FIELDS.filter(field => Object.hasOwn(row, field)).map(field => [field, row[field]])
            ));
          }
          if (total === null ? page.body.length < limit : seen.size >= total) break;
          if (!page.body.length) throw new Error('作品列表分页不完整，请重试');
          cursor = page.body[page.body.length - 1].id;
        }
        // An admin write may invalidate a read that was already in flight.
        if (requestGeneration !== generation) throw new DOMException('作品列表已更新', 'AbortError');
        rows.sort((a, b) => (Date.parse(b.created_at) || 0) - (Date.parse(a.created_at) || 0));
        for (const row of rows) {
          if (likesDuringLoad.has(row.id)) row.likes = likesDuringLoad.get(row.id);
        }
        memory = { version: 1, source, fetchedAt: now(), rows };
        saveCache(memory);
        onSnapshot?.(memory);
        return memory;
      } catch (error) {
        if (requestController.signal.aborted && requestGeneration === generation) {
          throw new Error('作品列表请求超时，请检查网络后重试');
        }
        throw error;
      } finally {
        clearTimeout(timer);
        if (requestGeneration === generation) { pending = null; controller = null; likesDuringLoad.clear(); }
      }
    })();
    pending = task;
    return task;
  };

  const invalidate = ({ persist = true } = {}) => {
    generation += 1;
    controller?.abort();
    controller = null;
    pending = null;
    memory = null;
    likesDuringLoad.clear();
    if (persist) {
      onSnapshot?.(null);
      try { storage?.removeItem(PUBLIC_PHOTO_CACHE_KEY); } catch { /* Optional cache. */ }
    }
  };

  return { url: source, readCache, load, invalidate, confirmLikes };
}
