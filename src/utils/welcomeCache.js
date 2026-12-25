// One prepared image per orientation. Only the small lookup key goes in
// localStorage. Keep the compressed bytes in IndexedDB, outside the gallery list.
const slot = portrait => portrait ? 'pic4pick_welcome_portrait' : 'pic4pick_welcome_landscape';
const identity = (source, row) => JSON.stringify([source, row.id, row.image_url, row.thumbnail_url]);

function withPhotos(mode, operation) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('pic4pick-welcome', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('photos');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      try {
        const tx = db.transaction('photos', mode);
        const request = operation(tx.objectStore('photos'));
        tx.oncomplete = () => resolve(request.result);
        tx.onabort = () => reject(tx.error);
      } catch (error) {
        reject(error);
      } finally {
        db.close();
      }
    };
  });
}

// Reconcile the next cover whenever the gallery receives a fresh public list.
// Admin writes also invalidate pending covers, including in other tabs.
export function reconcileWelcomePhotos(snapshot) {
  try {
    for (const portrait of [false, true]) {
      const key = slot(portrait);
      const saved = localStorage.getItem(key);
      if (!saved || snapshot?.rows.some(row => identity(snapshot.source, row) === saved)) continue;
      localStorage.removeItem(key);
      withPhotos('readwrite', store => store.delete(key)).catch(() => {});
    }
  } catch { /* Storage is optional. */ }
}

export async function readWelcomePhoto(portrait, source) {
  const key = slot(portrait);
  const saved = localStorage.getItem(key);
  if (!saved) return null;
  const [project, id] = JSON.parse(saved);
  if (project !== source) return null;
  const record = await withPhotos('readonly', store => store.get(key));
  if (record?.identity !== saved || localStorage.getItem(key) !== saved) return null;
  return { blob: new Blob([record.bytes], { type: record.type }), id };
}

export async function storeWelcomePhoto(portrait, source, row, blob) {
  const saved = identity(source.url, row);
  const record = { identity: saved, bytes: await blob.arrayBuffer(), type: blob.type };
  await withPhotos('readwrite', store => store.put(record, slot(portrait)));
  // Don't republish a photo removed while the download or disk write was running.
  const snapshot = source.readCache();
  if (snapshot?.rows.some(item => identity(snapshot.source, item) === saved)) {
    localStorage.setItem(slot(portrait), saved);
  }
}
