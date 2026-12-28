import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Readable } from 'node:stream';
import test from 'node:test';
import { checkHost, standalone } from './build.mjs';
import { checkSettings, relayLog, safeLine, shutdownLimitMs } from './runtime/start.mjs';
import { route } from './runtime/edge.mjs';

test('the Railway page must carry the same revision and start local host setup', () => {
  const stamp = { commit: 'abcd1234567' };
  const html =
    '<div id="railway-instance" data-revision="abcd1234567"><a href="/install#host" id="continue-host">Install</a><a id="guest-install" href="/install">Get the extension</a><a id="guest-join" href="/join">Join</a></div>';
  checkHost(html, stamp);
  assert.throws(() => checkHost(html, { commit: 'abcd123' }));
  assert.throws(() => checkHost(html.replace('/install#host', '/install'), stamp));
  assert.throws(() => checkHost(html.replace('railway-instance', 'guest'), stamp));
  assert.throws(() => checkHost(html.replace('guest-install', 'missing'), stamp));
  assert.throws(() => checkHost(html.replace('/join', '/owner'), stamp));
  assert.throws(() => checkHost(html + '<textarea id="host-prompt"></textarea>', stamp));
});

test('standalone keeps the same storage, rate limits and site binding without a stored secret', () => {
  const config = JSON.parse(
    readFileSync(new URL('../../wrangler.jsonc', import.meta.url), 'utf8').replace(
      /,\s*([}\]])/g,
      '$1',
    ),
  );
  const projected = standalone(config);
  for (const key of ['durable_objects', 'migrations', 'ratelimits'])
    assert.deepEqual(projected[key], config[key]);
  assert.deepEqual(projected.assets, { ...config.assets, directory: './site' });
  assert.equal(projected.secrets_store_secrets[0].secret_name, 'SERVICE_ADMIN_KEY');
  assert.equal(projected.vars, undefined);
  assert.throws(() => standalone({ ...config, ratelimits: config.ratelimits.slice(1) }));
  assert.throws(() => standalone({ ...config, migrations: [] }));
});

const host = 'watchsesh-fixture.up.railway.app';
test('startup requires reviewed single-service ingress, private admin setup and a writable mount', () => {
  const env = {
    RAILWAY_PUBLIC_DOMAIN: host,
    PORT: '8080',
    WATCHSESH_EDGE_REVIEW: 'verified-single-service-v1',
    RAILWAY_VOLUME_MOUNT_PATH: '/data',
    RAILWAY_VOLUME_NAME: 'fixture',
    SERVICE_ADMIN_KEY: 'fixture0123456789'.repeat(3),
  };
  const mount = '10 8 1:0 / /data rw,relatime - ext4 /dev/fixture rw';
  assert.deepEqual(checkSettings(env, mount), { host, port: 8080 });
  for (const key of ['SERVICE_ADMIN_KEY', 'RAILWAY_VOLUME_NAME', 'WATCHSESH_EDGE_REVIEW']) {
    assert.throws(() => checkSettings({ ...env, [key]: '' }, mount));
  }
  assert.throws(() => checkSettings(env, mount.replace('rw,', 'ro,')));
  assert.throws(() => checkSettings({ ...env, RAILWAY_TCP_PROXY_PORT: '1234' }, mount));
});

test('health probes get only readiness and missing public ingress headers fail closed', () => {
  const probe = {
    headersDistinct: { host: ['healthcheck.railway.app'] },
    method: 'GET',
    url: '/_railway/ready',
  };
  const upstream = 'http://127.0.0.1:1234';
  assert.deepEqual(route(probe, host, upstream), { probe: true });
  assert.equal(route({ ...probe, url: '/api/admin/access' }, host, upstream), null);
  assert.equal(route({ ...probe, headersDistinct: { host: [host] } }, host, upstream), null);
});

test('logs keep the reason and lose keys, room codes, tokens, links and addresses', () => {
  const owner = 'fixture0123456789'.repeat(3);
  assert.equal(
    safeLine(
      `disk I/O error SQLITE_FULL; url = http://127.0.0.1:80/parties/rooms/QA234DEFGH room QA234DEFGH ` +
        `Bearer abc ${owner} 192.0.2.1 2001:db8::1 6f1f0c1e-7a4e-4a57-9d3c-0123456789ab ${'ab'.repeat(32)}`,
      owner,
    ),
    'disk I/O error SQLITE_FULL; url = [url] room [room] [key] [key] [address] [address] [id] [id]',
  );
  assert.equal(
    safeLine('worker.c++:2491: info: 12:30:05 ok'),
    'worker.c++:2491: info: 12:30:05 ok',
  );
});

test('a server that repeats itself cannot flood the log', async () => {
  const written = [];
  const stream = Readable.from(['same\n'.repeat(500)]);
  relayLog(stream, '', (line) => written.push(line));
  await new Promise((resolve) => stream.once('close', () => setImmediate(resolve)));
  assert.equal(written.length, 61);
});

const spec = JSON.parse(readFileSync(new URL('./template-spec.json', import.meta.url), 'utf8'));

test('the template review stays closed and carries the one-service Free constraints', () => {
  const { source, service } = spec;
  assert.equal(spec.status, 'review-only');
  assert.equal(source.repository, 'https://github.com/Golps/WatchSesh');
  assert.equal(source.branch, 'main');
  assert.equal(source.contextDirectory, '/deploy/railway/dist');
  assert.equal(source.image, 'ghcr.io/golps/watchsesh:stable');
  assert.equal(source.autoUpdates.choice, 'Update to the latest tag');
  assert.deepEqual([source.autoUpdates.startHourUTC, source.autoUpdates.endHourUTC], [10, 14]);
  assert.equal(source.applicationCommit, null);
  assert.equal(source.contextTree, null);
  assert.equal(source.payloadLockSha256, null);
  assert.equal(source.requireAnonymousPull, true);
  assert.equal(source.platform, 'linux/amd64');
  assert.equal(service.name, 'WatchSesh');
  assert.equal(service.count, 1);
  assert.equal(service.replicas, 1);
  assert.equal(service.regions, 1);
  assert.deepEqual(service.volume, { mountPath: '/data', sizeGB: 0.5 });
  assert.equal(service.sleep, true);
  assert.equal(service.networking.healthcheck, '/_railway/ready');
  assert.equal(service.networking.livenessChecks, false);
  assert.equal(service.variables.RAILWAY_HEALTHCHECK_TIMEOUT_SEC, '45');
  assert.equal(
    service.variables.RAILWAY_HEALTHCHECK_TIMEOUT_SEC,
    String(service.networking.timeoutSeconds),
  );
  assert.equal(service.variables.PORT, String(service.networking.port));
  assert.equal(service.variables.WATCHSESH_EDGE_REVIEW, null);
  assert.equal(
    service.variables.SERVICE_ADMIN_KEY,
    '${{secret(64, "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789")}}',
  );
});

test('Railway service variables allow graceful shutdown with no deployment overlap', () => {
  const { variables } = spec.service;
  assert.equal(variables.RAILWAY_DEPLOYMENT_DRAINING_SECONDS, '30');
  assert.equal(variables.RAILWAY_DEPLOYMENT_OVERLAP_SECONDS, '0');
  assert.ok(Number(variables.RAILWAY_DEPLOYMENT_DRAINING_SECONDS) * 1000 > shutdownLimitMs);
});

test('ingress preserves separate client buckets and drops caller forwarding headers', () => {
  const request = {
    headersDistinct: {
      host: [host],
      'x-forwarded-host': [host],
      'x-forwarded-proto': ['https'],
      'x-real-ip': ['192.0.2.1'],
      'x-forwarded-for': ['192.0.2.2'],
      'cf-connecting-ip': ['192.0.2.3'],
      origin: ['https://' + host],
    },
    method: 'GET',
    url: '/api/instance',
  };
  const internal = 'http://127.0.0.1:1234';
  const routed = (headers) =>
    route(
      { ...request, headersDistinct: { ...request.headersDistinct, ...headers } },
      host,
      internal,
    );
  const first = routed({});
  assert.equal(first.headers['cf-connecting-ip'], '192.0.2.1');
  assert.equal(first.headers['x-forwarded-for'], undefined);
  assert.equal(first.headers.origin, internal);
  assert.equal(routed({ 'x-real-ip': ['192.0.2.4'] }).headers['cf-connecting-ip'], '192.0.2.4');
  assert.equal(routed({ 'x-real-ip': ['192.0.2.4', '192.0.2.5'] }), null);
  assert.equal(routed({ 'x-real-ip': [] }), null);
  assert.equal(routed({ 'x-forwarded-proto': ['http'] }), null);
  assert.equal(routed({ origin: ['https://other.example'] }), null);
});
