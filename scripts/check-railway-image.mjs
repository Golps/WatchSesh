// Starts a built Railway image the way Railway does, on a disposable volume, and checks the
// release it serves. It then stops the image and starts it again on the same volume.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';

const [image, context = 'deploy/railway/dist', ...extra] = process.argv.slice(2);
assert.ok(image && !extra.length, 'Usage: check-railway-image.mjs <image> [context]');
const release = JSON.parse(readFileSync(context + '/runtime/release.json', 'utf8'));
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8' }).trim();
const id = 'watchsesh-check-' + randomBytes(4).toString('hex');
const host = 'watchsesh-check.up.railway.app';
const key = randomBytes(32).toString('hex');

function get(port, path, headers) {
  return new Promise((resolve, reject) => {
    http
      .get({ host: '127.0.0.1', port, path, headers, timeout: 5000 }, async (res) => {
        try {
          resolve({ status: res.statusCode, body: Buffer.concat(await res.toArray()).toString() });
        } catch (error) {
          reject(error);
        }
      })
      .on('timeout', function () {
        this.destroy(new Error('No answer from ' + path));
      })
      .on('error', reject);
  });
}

async function run(name) {
  const settings = {
    PORT: '8080',
    RAILWAY_PUBLIC_DOMAIN: host,
    RAILWAY_VOLUME_MOUNT_PATH: '/data',
    RAILWAY_VOLUME_NAME: id,
    SERVICE_ADMIN_KEY: key,
    WATCHSESH_EDGE_REVIEW: 'verified-single-service-v1',
  };
  docker(
    'run',
    '--detach',
    '--name=' + name,
    '--volume=' + id + ':/data',
    '--publish=127.0.0.1::8080',
    ...Object.entries(settings).map(([setting, value]) => '--env=' + setting + '=' + value),
    image,
  );
  const port = Number(docker('port', name, '8080/tcp').split(':').at(-1));
  let probe;
  for (let n = 0; n < 45 && probe?.status !== 200; n++) {
    await delay(1000);
    probe = await get(port, '/_railway/ready', { host: 'healthcheck.railway.app' }).catch(() => {});
  }
  assert.equal(probe?.status, 200, 'The image did not become ready');
  const visitor = {
    host,
    'x-forwarded-host': host,
    'x-forwarded-proto': 'https',
    'x-real-ip': '192.0.2.1',
  };
  const { commit, time } = release.stamp;
  const build = await get(port, '/api/extension/build', visitor);
  assert.deepEqual(JSON.parse(build.body), { commit, time }, 'Wrong release in the image');
  const unlock = (value) =>
    get(port, '/api/admin/access', { ...visitor, authorization: 'Bearer ' + value });
  assert.equal((await unlock(key)).status, 200, 'The owner key was refused');
  assert.equal((await unlock(key.replace(/./, 'z'))).status, 401, 'A wrong key was accepted');
  docker('stop', '--time=30', name);
  const { stdout, stderr } = spawnSync('docker', ['logs', name], { encoding: 'utf8' });
  assert.ok((stdout + stderr).includes('WatchSesh stopped cleanly after SIGTERM'), 'Unclean stop');
}

const names = [id + '-1', id + '-2'];
docker('volume', 'create', id);
try {
  const { Labels: labels } = JSON.parse(docker('inspect', '--format={{json .Config}}', image));
  assert.equal(labels['org.opencontainers.image.version'], release.version);
  assert.equal(labels['org.opencontainers.image.revision'], release.commit);
  for (const name of names) await run(name);
  console.log('Checked image', release.version, release.commit);
} catch (error) {
  for (const name of names) spawnSync('docker', ['logs', name], { stdio: 'inherit' });
  throw error;
} finally {
  for (const name of names) spawnSync('docker', ['rm', '--force', name], { stdio: 'ignore' });
  spawnSync('docker', ['volume', 'rm', id], { stdio: 'ignore' });
}
