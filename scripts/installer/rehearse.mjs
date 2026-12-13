import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { verify, random } from './cloudflare.mjs';
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { digest, commit } from './release.mjs';
import { checked } from './preview.mjs';

const cwd = mkdtempSync(join(tmpdir(), 'private-installer-'));
const run = (cmd, ...args) => execFileSync(cmd, args, { cwd, encoding: 'utf8' });
run('git', 'init', '-q');
run('git', 'fetch', '--depth=1', 'https://github.com/Golps/WatchSesh.git', commit);
run('git', 'checkout', '--detach', 'FETCH_HEAD');
const log = run(process.execPath, resolve('scripts/installer/release.mjs'));
const line = log.match(/Prepared release (.+?release.json) ([0-9a-f]{64})/);
if (!line) throw new Error('Missing package');
const data = readFileSync(line[1]);
const artifact = checked(data, line[2]);
console.log('Private installer rehearsal', artifact.commit, digest(data));
console.log('Worker bytes', Buffer.from(artifact.module, 'base64').length);
console.log('Asset count', Object.keys(artifact.assets).length);
console.log('Package bytes', data.length);

// Package and rehearse only locally, in a fresh disposable checkout.
const { createTestHarness } = createRequire(join(cwd, 'apps/server/package.json'))('wrangler');
const local = createTestHarness({
  workers: [{ configPath: join(cwd, 'wrangler.jsonc'), secrets: { SERVICE_ADMIN_KEY: random() } }],
});
try {
  const address = await local.listen();
  const send = (url, init) => fetch(address.url.origin + new URL(url).pathname, init);
  await verify(send, AbortSignal.timeout(35000), 'watchsesh.sandbox.workers.dev');
  console.log('Local WatchSesh 1.3.1 passed the instance readiness gate');
  for (const browser of ['chrome', 'firefox', 'safari']) {
    const path = '/downloads/watchsesh-' + browser + '.zip';
    const entry = artifact.contents[artifact.assets[path].hash];
    const bytes = Buffer.from(entry.data, 'base64');
    const res = await fetch(address.url.origin + path);
    if (!res.ok || digest(bytes) !== digest(new Uint8Array(await res.arrayBuffer()))) {
      throw new Error('Download mismatch');
    }
    const { unzipSync } = createRequire(join(cwd, 'package.json'))('fflate');
    const archive = unzipSync(bytes);
    const manifest = JSON.parse(new TextDecoder().decode(archive['manifest.json']));
    if (manifest.version !== '1.3.1') throw new Error('Unexpected manifest version');
    console.log('Local archive', browser, manifest.version, digest(bytes));
  }
  const walk = readdirSync(join(cwd, 'apps/web/dist'), { recursive: true, withFileTypes: true });
  const files = walk.filter((entry) => entry.isFile() && entry.name !== '_headers');
  if (files.length !== Object.keys(artifact.assets).length) {
    throw new Error('Mismatched file count');
  }
  console.log('All built static files in manifest', files.length);
} finally {
  await local.close();
}
