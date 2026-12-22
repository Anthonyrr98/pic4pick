import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import cdn from '@alicloud/cdn20180510';
import openApi from '@alicloud/openapi-core';

const { default: CdnClient, DescribeRefreshTasksRequest, RefreshObjectCachesRequest } = cdn;
const { $OpenApiUtil } = openApi;
export const publicSite = 'https://pic.rlzhao.com';

function publicUrl(key) {
  return `${publicSite}/${key.split('/').map(encodeURIComponent).join('/')}`;
}

async function refreshBatch(client, urls) {
  const result = await client.refreshObjectCaches(new RefreshObjectCachesRequest({
    objectPath: urls.join('\n'), objectType: 'File',
  }));
  const taskId = result.body?.refreshTaskId;
  if (!taskId) throw new Error('CDN did not return a refresh task ID.');
  console.log(`CDN task ${taskId}: refreshing ${urls.length} URLs.`);

  const deadline = Date.now() + 8 * 60_000;
  const domainName = new URL(publicSite).hostname;
  while (Date.now() < deadline) {
    const result = await client.describeRefreshTasks(new DescribeRefreshTasksRequest({
      taskId, domainName, objectType: 'file', pageSize: 100,
    }));
    const statuses = new Map(result.body?.tasks?.CDNTask?.map(task => [task.objectPath, task.status]));
    const failed = urls.find(url => ['Failed', 'Timeout', 'Canceled'].includes(statuses.get(url)));
    if (failed) throw new Error(`CDN task ${taskId} reported ${statuses.get(failed)} for ${failed}.`);
    if (urls.every(url => statuses.get(url) === 'Complete')) {
      console.log(`CDN task ${taskId}: all ${urls.length} URLs refreshed.`);
      return;
    }
    await delay(12_000);
  }
  throw new Error(`CDN task ${taskId} did not finish within eight minutes.`);
}

async function checkUrl(url, check, options = {}) {
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const response = await fetch(url, { ...options, signal: AbortSignal.timeout(20_000), redirect: 'error' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      await check(response);
      return;
    } catch (error) {
      if (attempt === 4) throw new Error(`Production check failed for ${url}: ${error.message}`);
      await delay(2_000);
    }
  }
}

export async function refreshAndVerifyFrontend({ credentials, dist, files, entryAssets, headersFor, backend }) {
  const client = new CdnClient(new $OpenApiUtil.Config({
    ...credentials, endpoint: 'cdn.aliyuncs.com', protocol: 'https', connectTimeout: 15_000, readTimeout: 15_000,
  }));
  const urls = [publicUrl(''), ...files.filter(key => headersFor(key)['Cache-Control'] === 'no-cache').map(publicUrl)];
  for (let start = 0; start < urls.length; start += 100) {
    await refreshBatch(client, urls.slice(start, start + 100));
  }

  const filmFrames = files.filter(key => key.startsWith('film-frames/') && key.endsWith('.webp'));
  const paths = new Map([['', 'index.html'], ['index.html', 'index.html'],
    ...[...entryAssets, ...filmFrames].map(key => [key, key])]);
  for (const [urlPath, file] of paths) {
    const expected = await readFile(path.join(dist, file));
    await checkUrl(publicUrl(urlPath), async response => {
      const [expectedType] = headersFor(file)['Content-Type'].split(';');
      const [actualType] = (response.headers.get('content-type') ?? '').split(';');
      if (actualType !== expectedType) throw new Error(`Expected ${expectedType}, received ${actualType || 'no type'}.`);
      if (!Buffer.from(await response.arrayBuffer()).equals(expected)) throw new Error('Response differs from the build.');
    });
  }
  console.log(`Verified both homepage URLs, ${entryAssets.size} entry assets and ${filmFrames.length} film artwork files.`);

  await checkUrl(new URL('/api/health', backend), async response => { await response.json(); });
  await checkUrl(new URL('/api/auth/login', backend), response => {
    if (response.headers.get('access-control-allow-origin') !== publicSite) {
      throw new Error('Login CORS does not allow the production site.');
    }
  }, { method: 'OPTIONS', headers: {
    Origin: publicSite, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type',
  } });
  console.log('Verified backend health and production login CORS preflight.');
}
