import { readdir, readFile, lstat } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import OSS from 'ali-oss';
import { withDeploymentLock } from './oss-frontend-lock.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const dist = path.join(root, 'dist');
const dryRun = process.argv.includes('--dry-run');
const verifyLive = process.argv.includes('--verify-live');
const bucket = process.env.OSS_FRONTEND_BUCKET;
const region = process.env.OSS_FRONTEND_REGION || 'oss-cn-beijing';

// Require a separate, explicit destination. Never infer it from the photo bucket.
if (!bucket || !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket)) {
  throw new Error('Set OSS_FRONTEND_BUCKET to the dedicated frontend bucket.');
}
if (bucket === process.env.ALIYUN_OSS_BUCKET || bucket === 'pic4pick') {
  throw new Error('The photo bucket cannot be used as the frontend destination.');
}
if (!/^oss-cn-[a-z0-9-]+$/.test(region)) {
  throw new Error('OSS_FRONTEND_REGION must be an OSS region such as oss-cn-beijing.');
}

const mimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
  '.onnx': 'application/octet-stream',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
};

async function collect(directory, prefix = '') {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const key = `${prefix}${entry.name}`;
    if (entry.name.startsWith('.') || key === 'CNAME') continue;
    if (entry.isSymbolicLink()) throw new Error(`Refusing symlink: ${key}`);
    if (entry.isDirectory()) {
      files.push(...await collect(path.join(directory, entry.name), `${key}/`));
    } else if (entry.isFile()) {
      if (!mimeTypes[path.extname(key)]) throw new Error(`Unexpected build file: ${key}`);
      files.push(key);
    }
  }
  return files;
}

if (!(await lstat(dist)).isDirectory()) throw new Error('Run npm run build first.');
const files = await collect(dist);
if (!files.includes('index.html')) throw new Error('Build is missing index.html.');
const html = await readFile(path.join(dist, 'index.html'), 'utf8');
const entryAssets = new Set([...html.matchAll(/(?:src|href)="\/(assets\/[^"?#]+)"/g)].map(match => match[1]));
for (const key of entryAssets) {
  if (!files.includes(key)) throw new Error(`Missing entry asset: ${key}`);
}

function headersFor(key) {
  // Vite hashes assets; keep old assets so open tabs survive a release.
  const immutable = /^assets\/.*-[\w-]{8,}\.[a-z0-9]+$/.test(key)
    || /^spatial-models\/onnx-community\/depth-anything-v2-small\/resolve\/[a-f0-9]{40}\//.test(key);
  return {
    'Content-Type': mimeTypes[path.extname(key)],
    'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
  };
}

console.log(`Frontend destination: oss://${bucket}/ (${region})`);
console.log(`Validated ${files.length} files. HTML will be published last.`);

async function runBrowserCheck(site) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('OSS_DEPLOY_')));
  const child = spawn(process.execPath, ['scripts/gallery-regressions-smoke.mjs'], {
    cwd: root, stdio: 'inherit', env: { ...env, UI_BASE_URL: site },
  });
  const [status, signal] = await once(child, 'exit');
  if (status !== 0) throw new Error(`Production browser check failed (${signal ?? status}).`);
}

async function publish() {
  if (dryRun) {
    console.log('Dry run complete. No cloud credentials or writes were used.');
  } else {
    const accessKeyId = process.env.OSS_DEPLOY_ACCESS_KEY_ID;
    const accessKeySecret = process.env.OSS_DEPLOY_ACCESS_KEY_SECRET;
    const securityToken = process.env.OSS_DEPLOY_SECURITY_TOKEN || undefined;
    if (!accessKeyId || !accessKeySecret) throw new Error('Set OSS_DEPLOY_ACCESS_KEY_ID and OSS_DEPLOY_ACCESS_KEY_SECRET.');
    const backend = process.env.VITE_API_BASE_URL;
    if (verifyLive && (!backend || new URL(backend).protocol !== 'https:')) {
      throw new Error('Set the production HTTPS VITE_API_BASE_URL before running live verification.');
    }
    const live = verifyLive ? await import('./oss-frontend-cdn.mjs') : null;
    const client = new OSS({
      bucket, region, accessKeyId, accessKeySecret,
      stsToken: securityToken,
      secure: true,
      timeout: 120_000,
    });
    const info = await client.getBucketInfo(bucket);
    if (info.bucket.Location !== region) throw new Error('Bucket region does not match OSS_FRONTEND_REGION.');
    const acl = info.bucket.AccessControlList?.Grant;
    if (acl === 'public-read-write') throw new Error('Refusing to deploy to a publicly writable bucket.');
    if (info.bucket.Versioning === 'Enabled' || info.bucket.Versioning === 'Suspended') {
      throw new Error('The frontend deployment lock requires a bucket without OSS versioning.');
    }

    const website = await client.getBucketWebsite(bucket);
    if (website.index !== 'index.html') throw new Error('Configure the bucket website default index as index.html first.');

    await withDeploymentLock(client, async () => {
      const assets = files.filter(key => !key.endsWith('.html'));
      let next = 0;
      // Settle all upload workers before releasing the lock, even if one fails.
      const uploads = await Promise.allSettled(Array.from({ length: Math.min(4, assets.length) }, async () => {
        while (next < assets.length) {
          const key = assets[next++];
          await client.put(key, path.join(dist, key), { headers: headersFor(key) });
        }
      }));
      const failed = uploads.find(result => result.status === 'rejected');
      if (failed) throw failed.reason;
      for (const key of files.filter(key => key.endsWith('.html') && key !== 'index.html')) {
        await client.put(key, path.join(dist, key), { headers: headersFor(key) });
      }
      await client.put('index.html', path.join(dist, 'index.html'), { headers: headersFor('index.html') });
      const deployed = await client.get('index.html');
      if (!deployed.content.equals(Buffer.from(html))) throw new Error('Uploaded index.html does not match the build.');
      console.log(`Published and verified ${files.length} files on OSS.`);
      if (live) {
        await live.refreshAndVerifyFrontend({
          credentials: { accessKeyId, accessKeySecret, securityToken }, dist, files, entryAssets, headersFor, backend,
        });
        await runBrowserCheck(live.publicSite);
      }
    });
    if (!live) console.log('Refresh CDN / and /index.html after publishing.');
  }
}

await publish().catch(error => {
  // SDK errors can contain signed URLs and request headers. Do not print them.
  console.error(error.code ? `Frontend deployment failed (${error.code}, HTTP ${error.status || 'unknown'}).` : error.message);
  process.exitCode = 1;
});
