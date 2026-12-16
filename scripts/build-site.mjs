// Build a separate static distribution only. It must never become the assets
// directory of the community server or a fallback for its /api/instance.
import { execFileSync } from 'node:child_process';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { unzipSync } from 'fflate';
import { buildStamp } from './build-stamp.mjs';

// The legacy Cloudflare setup helper tracks its own historical published tag.
const { version } = JSON.parse(
  readFileSync(new URL('../apps/extension/package.json', import.meta.url), 'utf8'),
);
if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Missing extension version.');

const downloads = 'apps/web/public/downloads/';
const stamp = JSON.parse(readFileSync(downloads + 'build.json', 'utf8'));
const head = buildStamp();
if (
  stamp.commit !== head.commit ||
  stamp.time !== head.time ||
  stamp.edition !== 'community' ||
  stamp.origin
)
  throw new Error('Run pnpm build at the same revision before building the static website.');
for (const name of ['chrome', 'firefox', 'safari']) {
  const entries = unzipSync(readFileSync(downloads + 'watchsesh-' + name + '.zip'), {
    filter: (entry) => entry.name === 'manifest.json',
  });
  if (JSON.parse(Buffer.from(entries['manifest.json']).toString()).version !== version)
    throw new Error('Extension downloads do not match the release.');
}
execFileSync('pnpm', ['--filter', '@watchsesh/web', 'build'], {
  stdio: 'inherit',
  env: {
    ...process.env,
    WATCHSESH_EDITION: 'community',
    WATCHSESH_RAILWAY: '0',
    WATCHSESH_STATIC_SITE: '1',
    WATCHSESH_INDEXABLE: 'true',
  },
});
const root = 'dist/site/';
mkdirSync(root + 'api/extension', { recursive: true });
copyFileSync(root + 'downloads/build.json', root + 'api/extension/build');
appendFileSync(
  root + '_headers',
  '\n/api/extension/build\n  Content-Type: application/json; charset=utf-8\n  Cache-Control: public, max-age=60\n\n/downloads/*\n  Cache-Control: no-cache\n',
);
if (
  existsSync(root + 'api/instance') ||
  existsSync(root + 'owner.html') ||
  readFileSync(root + 'index.html', 'utf8').includes('id="owner-key"')
)
  throw new Error('Dashboard present in static distribution.');
console.log('Prepared the static website in dist/site. Serve missing routes as 404.');
