// Package one clean checkout after pnpm build and the Railway-only web build.
// Nothing here authenticates to a provider or reads deployment credentials.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { unzipSync } from 'fflate';
import { buildStamp } from '../../scripts/build-stamp.mjs';
import { bundledLicenses } from '../../scripts/bundled-licenses.ts';
import { digest, hashes, inventory, verify } from './runtime/verify.mjs';

const here = import.meta.dirname;
const root = resolve(here, '../..');
const site = join(root, 'dist/railway-site');
const output = join(root, 'dist/railway');
const text = (file) => fs.readFileSync(file, 'utf8');
const json = (file) => JSON.parse(text(file));
const browsers = { chrome: 'chrome-mv3', firefox: 'firefox-mv2', safari: 'safari-mv2' };

export function releaseInfo(checkout = root) {
  const stamp = { ...buildStamp(checkout), edition: 'community' };
  assert.ok(
    stamp.commit !== 'local' && stamp.time > 0,
    'Use a clean checkout at a committed revision',
  );
  const [commit, tree] = execFileSync('git', ['log', '-1', '--format=%H %T'], {
    cwd: checkout,
    encoding: 'utf8',
  })
    .trim()
    .split(' ');
  const { version } = json(join(checkout, 'apps/extension/package.json'));
  assert.match(version, /^\d+\.\d+\.\d+$/);
  assert.ok(commit.startsWith(stamp.commit), 'Checkout changed during packaging');
  return { commit, tree, version, stamp };
}

// Use the real WXT output. Community builds omit the fixed-host popup build label,
// so build.json alone would not detect a ZIP swapped in from another release.
function checkDownload(path, browser, version) {
  const built = join(root, 'apps/extension/.output', browsers[browser]);
  const entries = unzipSync(fs.readFileSync(path));
  assert.deepEqual(Object.keys(entries).toSorted(), inventory(built), 'Wrong extension files');
  for (const [key, bytes] of Object.entries(entries)) {
    assert.ok(fs.readFileSync(join(built, key)).equals(bytes), 'Extension differs from WXT output');
  }
  const manifest = JSON.parse(Buffer.from(entries['manifest.json']).toString());
  assert.equal(manifest.name, 'WatchSesh');
  assert.equal(manifest.version, version);
  assert.deepEqual(manifest.optional_host_permissions ?? manifest.optional_permissions, [
    'https://*/*',
  ]);
  assert.ok(entries.LICENSE && entries['THIRD-PARTY-LICENSES.txt'] && entries['fonts/OFL.txt']);
}

export function checkHost(html, stamp) {
  assert.ok(
    html.includes('id="railway-instance" data-revision="' + stamp.commit + '"'),
    'Missing or stale Railway host page',
  );
  assert.ok(
    /<a\b(?=[^>]*\bid="continue-host")(?=[^>]*\bhref="\/install#host")[^>]*>/.test(html),
    'Expected the Railway host installation handoff',
  );
  assert.ok(
    /<a\b(?=[^>]*\bid="guest-install")(?=[^>]*\bhref="\/install")[^>]*>/.test(html) &&
      /<a\b(?=[^>]*\bid="guest-join")(?=[^>]*\bhref="\/join")[^>]*>/.test(html),
    'Missing guest controls on the Railway server',
  );
  assert.doesNotMatch(html, /id="(?:start-host|host-prompt|direct-guide)"/);
}

function checkSite({ stamp, version }) {
  const files = inventory(site);
  const expected = inventory(join(root, 'apps/web/dist')).filter(
    (name) => !name.startsWith('assets/'),
  );
  const staticFiles = files.filter((name) => !name.startsWith('assets/'));
  assert.deepEqual(staticFiles, expected, 'Unexpected Railway site files');
  for (const path of files) {
    if (path.startsWith('assets/')) {
      assert.match(path, /^assets\/[\w.-]+\.(?:css|js|svg|png|woff2|mp4|webp)$/);
    }
    if (path.endsWith('.html')) {
      for (const [, asset] of text(join(site, path)).matchAll(/(?:src|href)="\/(assets\/[^"]+)"/g))
        assert.ok(files.includes(asset), 'Missing page asset ' + asset);
    }
  }
  for (const name of [
    'index.html',
    'owner.html',
    'join.html',
    'demo/chat.html',
    'media/tears-of-steel-e21563e57d4d.mp4',
    'THIRD-PARTY-LICENSES.txt',
    'fonts/OFL.txt',
  ]) {
    assert.ok(
      files.includes(name) && fs.statSync(join(site, name)).size,
      'Missing site file ' + name,
    );
  }
  checkHost(text(join(site, 'host.html')), stamp);
  assert.ok(!files.includes('older-versions.txt'));
  const privacy = text(join(site, 'privacy.html'));
  assert.match(privacy, /This site runs in its host’s Railway account/);
  assert.match(privacy, /Demo messages stay in this tab/);
  assert.doesNotMatch(privacy, /owner-calls|older-versions\.txt|voice and video|join voice/i);
  assert.doesNotMatch(privacy, /Cloudflare|data-standard|data-railway|data-(?:no-)?analytics/);
  for (const path of files.filter((name) => /\.(?:html|js)$/.test(name)))
    assert.ok(!text(join(site, path)).includes('/api/analytics/'), 'Analytics in ' + path);
  assert.ok(
    text(join(site, 'install.html')).includes('data-first-room="1"'),
    'Missing host install route',
  );
  const headers = text(join(site, '_headers'));
  assert.ok(
    headers.includes("connect-src 'self';") && !headers.includes('wss://'),
    'Expected portable same-origin site headers',
  );
  const downloads = join(site, 'downloads');
  assert.deepEqual(json(join(downloads, 'build.json')), stamp, 'Wrong community build stamp');
  const archives = Object.keys(browsers).map((browser) => 'watchsesh-' + browser + '.zip');
  assert.deepEqual(inventory(downloads), ['build.json', ...archives]);
  for (const file of ['build.json', ...archives]) {
    const bytes = fs.readFileSync(join(downloads, file));
    for (const dir of ['public', 'dist']) {
      assert.ok(
        bytes.equals(fs.readFileSync(join(root, 'apps/web', dir, 'downloads', file))),
        'Community downloads differ between builds',
      );
    }
  }
  for (const browser of Object.keys(browsers)) {
    checkDownload(join(downloads, 'watchsesh-' + browser + '.zip'), browser, version);
  }
}

export function standalone(config) {
  const { name, compatibility_date, assets, durable_objects, migrations, ratelimits } = config;
  assert.equal(config.main, 'apps/server/src/worker.ts');
  assert.deepEqual(config.secrets.required, ['SERVICE_ADMIN_KEY']);
  assert.equal(assets.binding, 'ASSETS');
  assert.deepEqual(
    durable_objects.bindings.map((b) => [b.name, b.class_name]),
    [
      ['SERVICE_ACCESS', 'ServiceAccess'],
      ['rooms', 'SeshRoom'],
      ['REALTIME_BUDGET', 'RealtimeBudget'],
    ],
  );
  assert.deepEqual(migrations, [
    { tag: 'v1', new_sqlite_classes: durable_objects.bindings.map((b) => b.class_name) },
  ]);
  assert.deepEqual(
    ratelimits.map((r) => [r.name, r.simple.limit, r.simple.period]),
    [
      ['ACCESS_LIMITER', 300, 60],
      ['CONNECTION_LIMITER', 20, 60],
      ['CALL_LIMITER', 300, 60],
    ],
  );
  assert.ok(ratelimits.every((r) => /^\d+$/.test(r.namespace_id)));
  assert.equal(new Set(ratelimits.map((r) => r.namespace_id)).size, 3);
  return {
    name,
    main: 'worker.mjs',
    no_bundle: true,
    compatibility_date,
    durable_objects,
    migrations,
    ratelimits,
    assets: { ...assets, directory: './site' },
    secrets_store_secrets: [
      {
        binding: 'OWNER_SECRET',
        store_id: '00000000000000000000000000000000',
        secret_name: 'SERVICE_ADMIN_KEY',
      },
    ],
  };
}

async function assemble(dir, release) {
  // Use the compiler in the frozen Workers toolchain, independent of pnpm store layout.
  const server = createRequire(join(root, 'apps/server/package.json'));
  const esbuild = createRequire(server.resolve('wrangler/package.json'))('esbuild');
  assert.equal(esbuild.version, '0.28.2');
  const result = await esbuild.build({
    absWorkingDir: root,
    entryPoints: [join(here, 'worker-entry.mjs')],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    conditions: ['workerd', 'worker', 'browser'],
    target: 'es2022',
    external: ['cloudflare:*'],
    legalComments: 'inline',
    minify: true,
    write: false,
    metafile: true,
  });
  const worker = result.outputFiles[0].contents;
  assert.ok(!Buffer.from(worker).includes(root), 'Leaked checkout path');
  const inputs = Object.keys(result.metafile.inputs).map((file) => resolve(root, file));
  // The standalone workerd binary package declares Apache-2.0 but omits its
  // text. Reuse the standard Apache 2.0 text already in our locked toolchain.
  const apache = text(join(root, 'node_modules/@playwright/test/LICENSE')).replaceAll('\r\n', '\n');
  assert.ok(
    apache.includes('Version 2.0, January 2004') && apache.includes('END OF TERMS AND CONDITIONS'),
  );
  const notices =
    bundledLicenses(inputs) +
    '\nworkerd@1.20261207.1\nhttps://github.com/cloudflare/workerd\n\n' +
    apache;
  const config = standalone(
    JSON.parse(text(join(root, 'wrangler.jsonc')).replace(/,\s*([}\]])/g, '$1')),
  );
  const write = (file, bytes) => fs.writeFileSync(join(dir, file), bytes, { flag: 'wx' });
  const writeJSON = (file, data) => write(file, JSON.stringify(data, null, 2) + '\n');
  fs.mkdirSync(join(dir, 'runtime'));
  fs.mkdirSync(join(dir, 'payload'));
  for (const name of ['start.mjs', 'verify.mjs', 'edge.mjs']) {
    write('runtime/' + name, text(join(here, 'runtime', name)));
  }
  write('LICENSE', text(join(root, 'LICENSE')));
  write('.dockerignore', text(join(here, '.dockerignore')));
  write('runtime/THIRD-PARTY-LICENSES.txt', notices);
  writeJSON('runtime/release.json', release);
  write('payload/worker.mjs', worker);
  writeJSON('payload/standalone.json', config);
  fs.cpSync(site, join(dir, 'payload/site'), { recursive: true });
  writeJSON('payload-lock.json', hashes(dir));
  const lock = digest(fs.readFileSync(join(dir, 'payload-lock.json')));
  const docker = text(join(here, 'Dockerfile'));
  const integrity = text(join(root, 'pnpm-lock.yaml'))
    .split("'@cloudflare/workerd-linux-64@1.20261207.1':")[1]
    ?.match(/integrity: sha512-([^}]+)/)?.[1];
  assert.ok(
    integrity && docker.includes(integrity) && docker.includes('workerd-linux-64-1.20261207.1.tgz'),
    'Review the workerd pin',
  );
  write(
    'Dockerfile',
    docker
      .replace('__WATCHSESH_VERSION__', release.version)
      .replace('__WATCHSESH_COMMIT__', release.commit)
      .replace('__WATCHSESH_LOCK__', lock),
  );
  assert.deepEqual(verify(dir), release);
}

if (import.meta.main) {
  const release = releaseInfo();
  checkSite(release);
  assert.ok(!fs.existsSync(output), 'Move the existing dist/railway aside before packaging');
  const dir = fs.mkdtempSync(output + '-');
  try {
    await assemble(dir, release);
    assert.deepEqual(releaseInfo(), release, 'Source changed during packaging');
    fs.renameSync(dir, output);
    console.log('Packed Railway image context', release.version, release.commit);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
