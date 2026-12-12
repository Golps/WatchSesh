// Build once from the clean release checkout. Nothing in this tool ships with the Worker.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';

export const commit = 'd1dff6db7a2edb1ded8c247859f7487e40d1159d';
export const stamp = { commit: 'd1dff6d', time: 1797117124, edition: 'community' };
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

export function pack(directory, module) {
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
    required.push('downloads/watchsesh-' + browser + '.zip');
  }
  if (
    build.commit !== stamp.commit ||
    build.time !== stamp.time ||
    build.edition !== stamp.edition ||
    build.origin ||
    !headers.includes("connect-src 'self';") ||
    headers.includes('wss://') ||
    !headers.includes('X-Robots-Tag: noindex') ||
    required.some((key) => !assets['/' + key]?.size) ||
    !module.length
  ) {
    throw new Error('Expected the complete portable WatchSesh 1.3.1 release');
  }
  return JSON.stringify({ commit, assets, contents, headers, module: module.toString('base64') });
}

if (import.meta.main) {
  const env = { ...process.env, WATCHSESH_INDEXABLE: 'false', WRANGLER_SEND_METRICS: 'false' };
  delete env.WATCHSESH_PUBLIC_SITE_URL;
  const run = (cmd, ...args) => execFileSync(cmd, args, { env, stdio: 'inherit' });
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
  if (git('rev-parse', 'HEAD') !== commit || git('status', '--porcelain', '--ignored')) {
    throw new Error('Use a fresh, empty checkout of ' + commit);
  }
  const out = mkdtempSync(join(tmpdir(), 'watchsesh-release-'));
  run('pnpm', 'install', '--frozen-lockfile');
  run('pnpm', 'build');
  run('pnpm', 'run', 'deploy', '--dry-run', '--outdir', out);
  if (git('status', '--porcelain')) throw new Error('Source changed while building');
  const bundle = pack(resolve('apps/web/dist'), readFileSync(join(out, 'worker.js')));
  writeFileSync(join(out, 'release.json'), bundle, { flag: 'wx' });
  console.log('Prepared release', join(out, 'release.json'), digest(bundle));
}
