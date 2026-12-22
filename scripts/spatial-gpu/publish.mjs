import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, open, readFile, realpath, rm, rmdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseEnv, promisify } from 'node:util';
import { createClient } from '@supabase/supabase-js';
import { createSpatialOssClient, spatialDepthKey } from '../../server/spatialDepthStorage.js';

const run = promisify(execFile);
const root = fileURLToPath(new URL('../../', import.meta.url));
const workerDirectory = path.join(root, '.artifacts/spatial-worker');
const releaseLock = path.join(workerDirectory, 'publish.lock');
const project = 'iwlwbnvhgxlnqozduhrp';
const productionUrl = `https://${project}.supabase.co`;
const modelMigration = '20261221202800_record_spatial_model_on_completion.sql';
const sqlLiteral = (value) => "'" + value.replaceAll("'", "''") + "'";

async function databaseQuery(scratch, sql) {
  const file = path.join(scratch, 'publish.sql');
  await writeFile(file, sql, 'utf8');
  const cli = path.join(root, 'node_modules/supabase/dist/supabase.js');
  try {
    const { stdout } = await run(process.execPath, [
      cli, 'db', 'query', '--linked', '--project-ref', project, '--output', 'json', '--file', file,
    ], { cwd: scratch, windowsHide: true, timeout: 90_000 });
    return JSON.parse(stdout).rows;
  } catch (error) {
    const detail = error.stderr?.split(/\r?\n/).find(line => /^(ERROR:|failed to execute query:|Access token not provided)/i.test(line));
    throw new Error(detail || 'Supabase SQL command failed. Check the local Supabase CLI login and database access.');
  }
}

async function verifyMigrations(scratch, migrationFiles) {
  for (const { name, version, sql } of migrationFiles) {
    const lookup = `select name from supabase_migrations.schema_migrations where version = '${version}';`;
    const [applied] = await databaseQuery(scratch, lookup);
    if (!applied) {
      console.log(`Applying Supabase migration ${version} (${name}).`);
      // The version's primary key prevents a duplicate apply. The insert rolls
      // back with the migration if any statement fails.
      await databaseQuery(scratch, `
        begin;
        set local lock_timeout = '5s';
        insert into supabase_migrations.schema_migrations(version, name, statements)
          values ('${version}', '${name}', array[${sqlLiteral(sql)}]);
        ${sql}
        ;
        notify pgrst, 'reload schema';
        commit;
      `);
    }
    const [record] = applied ? [applied] : await databaseQuery(scratch, lookup);
    if (record?.name !== name) throw new Error(`Unexpected Supabase migration record for ${version}.`);
    console.log(`Supabase migration ${version} verified${applied ? ' (already applied)' : ''}.`);
  }
}

async function waitFor(label, timeout, check) {
  const stop = Date.now() + timeout;
  while (Date.now() < stop) {
    const result = await check();
    if (result) return result;
    await delay(3000);
  }
  throw new Error(`Timed out waiting for ${label}.`);
}

async function workerLog() {
  const log = await readFile(path.join(workerDirectory, 'worker.log'), 'utf8');
  // Only complete lines are safe to parse while the worker is writing.
  return log.split(/\r?\n/).slice(0, -1).map(line => JSON.parse(line));
}

async function restartWorker(env) {
  const logPath = path.join(workerDirectory, 'publish-launcher.log');
  // Redirect to a file so the background worker cannot keep a captured pipe open.
  const log = await open(logPath, 'w');
  try {
    const launcher = spawn('powershell.exe', ['-NoProfile', '-File', path.join(root, 'scripts/spatial-gpu/start.ps1'), '-Restart'],
      { cwd: root, env, windowsHide: true, stdio: ['ignore', log.fd, log.fd] });
    try {
      const [status] = await once(launcher, 'exit', { signal: AbortSignal.timeout(100_000) });
      if (status !== 0) throw new Error(`Spatial launcher failed. See ${logPath}.`);
    } catch (error) {
      launcher.kill();
      throw error;
    }
  } finally {
    await log.close();
  }
  const pid = Number((await readFile(logPath, 'utf8')).match(/Spatial worker started: (\d+)/)?.[1]);
  if (!pid) throw new Error(`The spatial launcher did not report a new PID. See ${logPath}.`);
  return pid;
}

async function verifyWithPhoto(db, oss, source, model, pid) {
  const id = randomUUID();
  const title = `Spatial release verification ${id}`;
  console.log(`Queueing private verification photo ${id}.`);
  const inserted = await db.from('photos').insert({ id, title, image_url: source, status: 'pending', hidden: true });
  if (inserted.error) throw new Error(`Could not queue verification photo (${inserted.error.code}).`);

  try {
    const depth = await waitFor('a new depth result from the GPU worker', 300_000, async () => {
      process.kill(pid, 0);
      const { data, error } = await db.from('photo_spatial')
        .select('generation,status,model,storage_backend,depth_path,width,height').eq('photo_id', id).single();
      if (error) throw new Error(`Could not read verification result (${error.code}).`);
      if (data.status === 'failed') throw new Error('The production worker marked the verification photo as failed.');
      if (data.status !== 'ready') return null;
      if (data.model !== model || data.storage_backend !== 'oss') {
        throw new Error(`Unexpected model or storage in the production result (${data.model}, ${data.storage_backend}).`);
      }
      const logged = (await workerLog()).find(entry => entry.message === 'Spatial photo ready' && entry.photoId === id);
      return logged?.model === model ? data : null;
    });

    const key = spatialDepthKey(id, depth.generation, depth.depth_path);
    const { content } = await oss.get(key);
    if (content.length < 24 || content.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a'
      || content.readUInt32BE(16) !== depth.width || content.readUInt32BE(20) !== depth.height) {
      throw new Error('The OSS depth PNG does not match its Supabase record.');
    }
    console.log(`Verified production result: ${depth.status}, ${depth.model}, ${depth.width}x${depth.height} OSS PNG.`);

    const deleted = await db.from('photos').delete().eq('id', id).eq('title', title)
      .eq('status', 'pending').eq('hidden', true).select('id').single();
    if (deleted.error || deleted.data?.id !== id) throw new Error('Could not clean up the private verification row.');
    await oss.delete(key);
    console.log('Removed the temporary verification row and depth image.');
  } catch (error) {
    // Preserve the fixture on a processing error so the job can finish or be
    // diagnosed, and keep the ID available if cleanup itself was interrupted.
    throw new Error(`Verification photo ${id}: ${error.code || error.message}`);
  }
}

async function publish(scratch) {
  const env = { ...parseEnv(await readFile(path.join(root, 'server/.env'), 'utf8')), ...process.env };
  if (new URL(env.SUPABASE_URL).origin !== productionUrl || !env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error('Configure the worker credentials for the pic4pick production Supabase project.');
  }
  const db = createClient(productionUrl, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: (url, options) => fetch(url, { ...options, signal: AbortSignal.timeout(15_000) }) },
  });
  const oss = createSpatialOssClient(env);
  const inference = await readFile(path.join(root, 'scripts/spatial-gpu/inference.py'), 'utf8');
  const model = inference.match(/^model\s*=\s*['"]([a-z0-9-]+)['"]\s*$/m)?.[1];
  if (!model) throw new Error('Could not find the target model ID in inference.py.');

  const migrationFiles = [];
  for (const file of [...new Set([modelMigration, ...process.argv.slice(2)])].sort()) {
    const match = /^(\d{14})_([a-z0-9_]+)\.sql$/.exec(file);
    if (!match) throw new Error('Supply migration filenames from supabase/migrations.');
    const [, version, name] = match;
    const sql = await readFile(path.join(root, 'supabase/migrations', file), 'utf8');
    migrationFiles.push({ version, name, sql });
  }
  await verifyMigrations(scratch, migrationFiles);

  const missing = '00000000-0000-0000-0000-000000000000';
  await waitFor('the model-aware PostgREST completion RPC', 45_000, async () => {
    const { data, error } = await db.rpc('complete_spatial_job_oss', {
      p_photo_id: missing, p_generation: missing, p_lease_token: missing, p_width: 784, p_height: 523, p_model: model,
    });
    if (error?.code === 'PGRST202') return false;
    if (error || data !== false) throw new Error(`Completion RPC verification failed (${error?.code || 'unexpected response'}).`);
    return true;
  });

  const photoHost = new URL(oss.generateObjectUrl('origin/')).hostname;
  const { data: photos, error } = await db.from('photos').select('image_url')
    .eq('status', 'approved').eq('hidden', false).like('image_url', `https://${photoHost}/%`).order('id').limit(100);
  if (error) throw new Error(`Could not find a verification source (${error.code}).`);
  const source = photos.find(({ image_url }) => /^\/(origin|ore|pic4pick)\/[^?#]+\.jpe?g$/i.test(new URL(image_url).pathname))?.image_url;
  if (!source) throw new Error('No published JPEG in the configured photo bucket is available for verification.');

  await waitFor('the current worker to finish active jobs', 120_000, async () => {
    const { data: leases, error: leaseError } = await db.from('spatial_jobs')
      .select('photo_id').gt('lease_until', new Date().toISOString()).limit(1);
    if (leaseError) throw new Error(`Could not check active spatial jobs (${leaseError.code}).`);
    return leases.length === 0;
  });
  const pid = await restartWorker(env);
  console.log(`Restarted production GPU worker (PID ${pid}).`);
  await waitFor('the new worker to initialize', 20_000, async () => {
    process.kill(pid, 0);
    return (await workerLog()).some(entry => entry.message === 'Spatial worker started' && entry.pid === pid);
  });
  await verifyWithPhoto(db, oss, source, model, pid);
}

async function main() {
  if (process.platform !== 'win32') throw new Error('Run this command on the Windows GPU worker host.');
  await mkdir(workerDirectory, { recursive: true });
  try {
    await mkdir(releaseLock);
  } catch (error) {
    if (error.code === 'EEXIST') throw new Error(`A spatial deployment already holds ${releaseLock}.`);
    throw error;
  }
  let scratch;
  try {
    const tempRoot = await realpath(tmpdir());
    scratch = await mkdtemp(path.join(tempRoot, 'pic4pick-spatial-'));
    try {
      await publish(scratch);
    } finally {
      if (path.dirname(scratch) === tempRoot && path.basename(scratch).startsWith('pic4pick-spatial-')) {
        await rm(scratch, { recursive: true, force: true });
      }
    }
  } finally {
    await rmdir(releaseLock);
  }
}

await main().catch(error => {
  console.error(`Spatial deployment failed: ${error.message}`);
  process.exitCode = 1;
});
