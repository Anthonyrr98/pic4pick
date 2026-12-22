import { randomUUID } from 'node:crypto';

const lockKey = '_deploy/frontend-lock.ndjson';

async function readLock(client) {
  try {
    const { content } = await client.get(lockKey);
    const record = JSON.parse(content.toString().trimEnd().split('\n').at(-1));
    return { position: content.length, held: record.status !== 'released' };
  } catch (error) {
    if (error.code === 'NoSuchKey' || (!error.code && error.status === 404)) return { position: 0, held: false };
    throw error;
  }
}

export async function withDeploymentLock(client, deploy) {
  const { position, held } = await readLock(client);
  const busy = () => new Error(`A frontend deployment already holds ${lockKey}. Retry after it finishes.`);
  if (held) throw busy();

  const id = randomUUID();
  const source = process.env.GITHUB_RUN_ID ? `github-actions/${process.env.GITHUB_RUN_ID}` : 'local';
  const append = (status, at) => client.append(lockKey,
    Buffer.from(`${JSON.stringify({ id, source, status, at: new Date().toISOString() })}\n`),
    { position: at, headers: { 'Cache-Control': 'no-store' } });

  let acquired;
  try {
    // OSS accepts an append only at the current object length. Concurrent
    // readers of a released lock cannot both acquire it at the same position.
    acquired = await append('held', position);
  } catch (error) {
    if (error.code === 'PositionNotEqualToLength') throw busy();
    throw error;
  }
  try {
    await deploy();
  } finally {
    await append('released', acquired.nextAppendPosition);
  }
}
