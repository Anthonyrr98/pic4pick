const MAX_IMAGE_BYTES = 100 * 1024 * 1024;
const OSS_PREFIX = 'spatial-depth/';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// fs.writeFile consumes this iterable with backpressure. Keep the original
// bytes for EXIF orientation without buffering a second copy of a large file.
export async function* downloadImage(source, allowedHosts, fetcher = fetch) {
  const parsed = new URL(source);
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || !allowedHosts.has(parsed.hostname)
    || !/^\/(origin|ore|pic4pick)\//.test(parsed.pathname)) throw new Error('Image URL is outside configured photo storage');
  const response = await fetcher(parsed, { redirect: 'error', signal: AbortSignal.timeout(60_000) });
  if (!response.ok || !response.body || !/^image\//i.test(response.headers.get('content-type') || '')) {
    await response.body?.cancel();
    throw new Error(`Photo read failed (${response.status})`);
  }
  if (Number(response.headers.get('content-length')) > MAX_IMAGE_BYTES) {
    await response.body.cancel();
    throw new Error('Photo exceeds 100 MiB');
  }
  let bytes = 0;
  for await (const chunk of response.body) {
    bytes += chunk.byteLength;
    if (bytes > MAX_IMAGE_BYTES) throw new Error('Photo exceeds 100 MiB');
    yield chunk;
  }
}

// The API may cap a page below the requested limit. A short page alone never
// proves we have all the references required to delete storage objects.
export async function readSpatialRows(db, { readyOnly = false, ids } = {}) {
  const rows = [];
  let cursor, total;
  do {
    const fields = readyOnly ? '*' : 'photo_id,generation,depth_path';
    const query = db.from('photo_spatial').select(fields, { count: 'exact' }).order('photo_id').limit(1000);
    if (readyOnly) query.eq('status', 'ready');
    if (ids) query.in('photo_id', ids);
    if (cursor) query.gt('photo_id', cursor);
    const { data, count, error } = await query;
    if (error) throw new Error(error.message);
    if (!Number.isSafeInteger(count) || !Array.isArray(data) || data.length > count || (count && !data.length)) {
      throw new Error('Incomplete spatial inventory');
    }
    total ??= count;
    if (rows.length + count !== total) throw new Error('Spatial inventory changed during scan');
    for (const row of data) {
      if (!UUID.test(row.photo_id) || !UUID.test(row.generation) || (cursor && row.photo_id <= cursor)
        || (row.depth_path !== null && typeof row.depth_path !== 'string')) throw new Error('Invalid spatial inventory');
      rows.push(row);
      cursor = row.photo_id;
    }
  } while (rows.length < total);
  return rows;
}

async function* listStorage(bucket, folder) {
  const limit = 100;
  let previous;
  for (let offset = 0;; offset += limit) {
    const { data, error } = await bucket.list(folder, { limit, offset, sortBy: { column: 'name', order: 'asc' } });
    if (error) throw new Error(error.message);
    if (!Array.isArray(data) || (data.length && data.at(-1).name === previous)) throw new Error('Invalid Storage page');
    yield* data;
    if (data.length < limit) return;
    previous = data.at(-1).name;
  }
}

export async function cleanupOldDepths({ db, spatialOss, bucket, now = Date.now() }) {
  const cutoff = now - 3600_000;
  const oss = new Set(), legacy = new Set();
  let marker;
  do {
    const page = await spatialOss.list({ prefix: OSS_PREFIX, 'max-keys': 1000, marker });
    if (!Array.isArray(page.objects) || typeof page.isTruncated !== 'boolean'
      || (page.isTruncated && (typeof page.nextMarker !== 'string' || page.nextMarker <= (marker ?? '')))) {
      throw new Error('Invalid OSS page');
    }
    for (const { name, lastModified } of page.objects) {
      if (!name.startsWith(OSS_PREFIX) || !(Date.parse(lastModified) < cutoff)) continue;
      const path = name.slice(OSS_PREFIX.length);
      const [folder, file] = path.split('/');
      if (UUID.test(folder) && file?.endsWith('.png') && UUID.test(file.slice(0, -4)) && path === `${folder}/${file}`) oss.add(path);
    }
    marker = page.isTruncated ? page.nextMarker : undefined;
  } while (marker);
  for await (const folder of listStorage(bucket, '')) {
    if (!UUID.test(folder.name)) continue;
    for await (const item of listStorage(bucket, folder.name)) {
      if (item.name.endsWith('.png') && UUID.test(item.name.slice(0, -4)) && Date.parse(item.created_at) < cutoff) {
        legacy.add(`${folder.name}/${item.name}`);
      }
    }
  }
  if (!oss.size && !legacy.size) return { oss: 0, legacy: 0 };

  // Preserve both copies during migration. Pending jobs own their generation
  // even when an upload has not yet published depth_path.
  const protect = rows => {
    for (const row of rows) {
      for (const path of [row.depth_path, `${row.photo_id}/${row.generation}.png`]) {
        oss.delete(path);
        legacy.delete(path);
      }
    }
  };
  protect(await readSpatialRows(db));
  // Recheck candidates by primary key before the first mutation, including
  // photos inserted behind the cursor. Any failed page aborts both stores.
  const ids = [...new Set([...oss, ...legacy].map(path => path.split('/')[0]))];
  for (let i = 0; i < ids.length; i += 50) {
    protect(await readSpatialRows(db, { ids: ids.slice(i, i + 50) }));
  }

  for (const path of oss) await spatialOss.delete(OSS_PREFIX + path);
  const paths = [...legacy];
  for (let i = 0; i < paths.length; i += 100) {
    const { error } = await bucket.remove(paths.slice(i, i + 100));
    if (error) throw new Error(error.message);
  }
  return { oss: oss.size, legacy: legacy.size };
}
