export type LikeOperation = { operationId: string; delta: 1 | -1; createdAt: number };
type Outcome = { kind: 'confirmed'; likes: number } | { kind: 'rejected' | 'uncertain' };

export function createLikeId(random: Crypto = crypto): string {
  if (random.randomUUID) return random.randomUUID();
  // LAN previews over HTTP have getRandomValues but no randomUUID.
  const bytes = random.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  return Array.from(bytes, (byte, index) =>
    ([4, 6, 8, 10].includes(index) ? '-' : '') + byte.toString(16).padStart(2, '0')).join('');
}

// A lost response may mean the operation already committed. Reuse the same
// ID, well inside the server's 30-day deduplication window.
export function pendingLike(value: unknown): LikeOperation | null {
  const op = value as LikeOperation | null;
  if (!op || ![1, -1].includes(op.delta) || !Number.isFinite(op.createdAt) || typeof op.operationId !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(op.operationId)) return null;
  const age = Date.now() - op.createdAt;
  return age >= 0 && age < 7 * 86400_000 ? op : null;
}

export async function sendLike(url: string, photoId: string, operation: LikeOperation,
  resuming: boolean, fetcher = fetch): Promise<Outcome> {
  const { delta, operationId } = operation;
  for (let attempt = 0; attempt < 2; attempt++) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12_000);
    try {
      const response = await fetcher(url, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ delta, operationId }), signal: controller.signal,
      });
      if (response.status === 429) {
        // A rate-limited retry cannot tell us whether the first request succeeded.
        return { kind: attempt || resuming ? 'uncertain' : 'rejected' };
      }
      if ([400, 404, 409].includes(response.status)) return { kind: 'rejected' };
      if (response.ok) {
        const { success, data } = await response.json();
        if (success && data?.id === photoId && Number.isSafeInteger(data.likes) && data.likes >= 0) {
          return { kind: 'confirmed', likes: data.likes };
        }
      }
    } catch { /* Retry the same operation once after a timeout or lost response. */ }
    finally { clearTimeout(timeout); }
  }
  return { kind: 'uncertain' };
}
