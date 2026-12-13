// Build once from the clean release checkout. Nothing in this tool ships with the Worker.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';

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
  const stamp = JSON.parse(readFileSync(join(directory, 'downloads/build.json'), 'utf8'));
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
    stamp.time !== time ||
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
        stamp,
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

const git = (...args) =>
  execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();

export function checkSource(commit, preview = false) {
  if (
    !/^[a-f0-9]{40}$/.test(commit ?? '') ||
    git('rev-parse', 'HEAD') !== commit ||
    git('status', '--porcelain') ||
    (!preview && git('rev-parse', '--verify', 'refs/tags/v' + version + '^{commit}') !== commit)
  ) {
    throw new Error('Use the pinned release from a fresh checkout');
  }
}

export async function build(commit, preview) {
  checkSource(commit, preview);
  // A retry builds the very same tree, never earlier output, .env files,
  // existing node_modules or local Wrangler settings in the user's checkout.
  const scratch = mkdtempSync(join(tmpdir(), 'watchsesh-build-'));
  const source = join(scratch, 'source');
  const out = join(scratch, 'worker');
  try {
    const env = {
      ...process.env,
      CI: 'true',
      WATCHSESH_INDEXABLE: 'false',
      ASTRO_TELEMETRY_DISABLED: '1',
      WRANGLER_SEND_METRICS: 'false',
      WRANGLER_WRITE_LOGS: 'false',
    };
    for (const key of Object.keys(env)) {
      if (/^(WATCHSESH_(?!INDEXABLE$)|SITE_URL$|CF_|CLOUDFLARE_|SERVICE_ADMIN_KEY$)/i.test(key))
        delete env[key];
    }
    execFileSync(
      'git',
      ['clone', '--quiet', '--no-hardlinks', '--no-checkout', '--local', '.', source],
      { env },
    );
    const run = (cmd, ...args) => execFileSync(cmd, args, { env, cwd: source, stdio: 'inherit' });
    run('git', 'checkout', '--quiet', '--detach', commit);
    run('pnpm', 'install', '--frozen-lockfile');
    run('pnpm', 'build');
    run('pnpm', 'run', 'deploy', '--dry-run', '--outdir', out);
    if (
      git('-C', source, 'status', '--porcelain') ||
      git('-C', source, 'rev-parse', 'HEAD') !== commit
    )
      throw new Error('Source changed while building');
    const { unzipSync } = createRequire(join(source, 'package.json'))('fflate');
    const bundle = pack(
      join(source, 'apps/web/dist'),
      readFileSync(join(out, 'worker.js')),
      commit,
      Number(git('show', '-s', '--format=%ct', 'HEAD')),
      unzipSync,
    );
    const cli = join(source, 'apps/server/node_modules/wrangler/bin/wrangler.js');
    if (
      JSON.parse(
        readFileSync(join(source, 'apps/server/node_modules/wrangler/package.json'), 'utf8'),
      ).version !== '4.172.1'
    )
      throw new Error('Unexpected Wrangler release');
    return {
      release: JSON.parse(bundle),
      digest: digest(bundle),
      cli,
      close: () => rmSync(scratch, { recursive: true, force: true }),
    };
  } catch (error) {
    rmSync(scratch, { recursive: true, force: true });
    throw error;
  }
}
