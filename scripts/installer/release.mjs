// Build once from the clean release checkout. Nothing in this tool ships with the Worker.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';

export const version = '1.4.0';
export function pinned(release, commit) {
  const { stamp } = release;
  if (
    typeof commit !== 'string' ||
    !/^[0-9a-f]{40}$/.test(commit) ||
    release.commit !== commit ||
    release.version !== version ||
    !/^[0-9a-f]{7,40}$/.test(stamp?.commit ?? '') ||
    !commit.startsWith(stamp.commit) ||
    !Number.isSafeInteger(stamp.time) ||
    stamp.time <= 0 ||
    stamp.edition !== 'community' ||
    stamp.origin
  )
    throw new Error('Wrong release');
  return release;
}
export const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');

const types = {
  css: 'text/css',
  html: 'text/html',
  ico: 'image/x-icon',
  jpeg: 'image/jpeg',
  jpg: 'image/jpeg',
  js: 'text/javascript',
  json: 'application/json',
  mp4: 'video/mp4',
  png: 'image/png',
  svg: 'image/svg+xml',
  txt: 'text/plain',
  webm: 'video/webm',
  webp: 'image/webp',
  woff2: 'font/woff2',
  xml: 'application/xml',
  zip: 'application/zip',
};

export function pack(directory, module, commit, time, unzipSync) {
  const assets = {};
  const contents = {};
  const files = readdirSync(directory, { recursive: true, withFileTypes: true });
  for (const file of files) {
    if (file.isDirectory()) continue;
    if (!file.isFile()) throw new Error('Unexpected build entry');
    const path = join(file.parentPath, file.name);
    const key = path.slice(directory.length).replaceAll('\\', '/');
    if (key === '/_headers') continue;
    const type = types[extname(path).slice(1)];
    if (!type || !key.startsWith('/') || key.includes('/.')) {
      throw new Error('Unknown asset ' + key);
    }
    const bytes = readFileSync(path);
    const data = bytes.toString('base64');
    const hash = digest(type + ':' + data).slice(0, 32);
    assets[key] = { hash, size: bytes.length };
    contents[hash] = { type, data };
  }
  const headers = readFileSync(join(directory, '_headers'), 'utf8');
  const build = JSON.parse(readFileSync(join(directory, 'downloads/build.json'), 'utf8'));
  const required = ['index.html', 'owner.html', 'join.html', 'install.html', 'demo/chat.html'];
  for (const browser of ['chrome', 'firefox', 'safari']) {
    const archive = 'downloads/watchsesh-' + browser + '.zip';
    required.push(archive);
    const entries = unzipSync(readFileSync(join(directory, archive)), {
      filter: (f) => f.name === 'manifest.json',
    });
    const manifest = JSON.parse(Buffer.from(entries['manifest.json']).toString());
    if (manifest.version !== version) throw new Error('Mismatched extension release');
  }
  if (
    build.time !== time ||
    !readFileSync(join(directory, 'install.html'), 'utf8').includes('data-first-room="1"') ||
    !headers.includes("connect-src 'self';") ||
    headers.includes('wss://') ||
    !headers.includes('X-Robots-Tag: noindex') ||
    required.some((key) => !assets['/' + key]?.size) ||
    !module.length
  ) {
    throw new Error('Expected the complete portable WatchSesh release with first-room setup');
  }
  return JSON.stringify(
    pinned(
      {
        commit,
        stamp: build,
        version,
        assets,
        contents,
        headers,
        module: module.toString('base64'),
      },
      commit,
    ),
  );
}

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();

if (import.meta.main) {
  const commit = process.argv[2];
  if (!commit || !/^[0-9a-f]{40}$/.test(commit))
    throw new Error('Supply the reviewed full release commit');
  const env = { ...process.env, WATCHSESH_INDEXABLE: 'false', WRANGLER_SEND_METRICS: 'false' };
  delete env.WATCHSESH_PUBLIC_SITE_URL;
  delete env.WATCHSESH_INSTALLER_ORIGIN;
  // A portable self-host package must not inherit a maintainer's store links or fork.
  for (const key of [
    'WATCHSESH_CHROME_STORE_URL',
    'WATCHSESH_FIREFOX_STORE_URL',
    'WATCHSESH_SAFARI_STORE_URL',
    'WATCHSESH_TEMPLATE_URL',
  ])
    delete env[key];
  const run = (cmd, ...args) => execFileSync(cmd, args, { env, stdio: 'inherit' });
  if (git('rev-parse', 'HEAD') !== commit || git('status', '--porcelain', '--ignored')) {
    throw new Error('Use a fresh, empty checkout of ' + commit);
  }
  const out = mkdtempSync(join(tmpdir(), 'watchsesh-release-'));
  run('pnpm', 'install', '--frozen-lockfile');
  run('pnpm', 'build');
  run('pnpm', 'run', 'deploy', '--dry-run', '--outdir', out);
  if (git('status', '--porcelain') || git('rev-parse', 'HEAD') !== commit)
    throw new Error('Source changed while building');
  const { unzipSync } = await import('fflate');
  const bundle = pack(
    resolve('apps/web/dist'),
    readFileSync(join(out, 'worker.js')),
    commit,
    Number(git('show', '-s', '--format=%ct', 'HEAD')),
    unzipSync,
  );
  writeFileSync(join(out, 'release.json'), bundle, { flag: 'wx' });
  console.log('Prepared release', join(out, 'release.json'), digest(bundle));
}
