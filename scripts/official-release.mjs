// Maintainer-only release gate. Builds and anonymous reads never publish or change a template.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { deploymentLink } from '../apps/web/src/railway-setup.ts';
import { releaseInfo } from '../deploy/railway/build.mjs';
import { digest, inventory, verify } from '../deploy/railway/runtime/verify.mjs';
import { checkBrowserDownloads } from './zip-directory.mjs';

const origin = 'https://watchsesh.com';
const repo = 'Golps/WatchSesh';
const branch = 'main';
const target = 'deploy/railway/dist';
const image = 'ghcr.io/golps/watchsesh:stable';
const context = 'dist/railway';
const staging = 'dist/official';
const prepared = staging + '/site';
const approved = 'apps/web/dist';
const receipt = staging + '/release.json';
const releasedDownloads = target + '/payload/site/downloads';
const websiteReceipt = staging + '/website.json';
// The website may move ahead of the released extension and server only while these are unchanged.
const released = [
  'apps/extension',
  'apps/server',
  'packages',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'wrangler.jsonc',
];
const read = (path) => readFileSync(path, 'utf8');
const json = (path) => JSON.parse(read(path));
const hash = (path) => digest(readFileSync(path));
const downloads = [
  'build.json',
  ...['chrome', 'firefox', 'safari'].map((name) => 'watchsesh-' + name + '.zip'),
];

// Compute the only acceptable tree for the published directory, including Dockerfile
// and .dockerignore, without staging files in the maintainer's real index.
function contextTree(directory) {
  const temp = mkdtempSync(resolve(directory, '../index-'));
  const git = (...args) =>
    execFileSync('git', args, {
      encoding: 'utf8',
      env: { ...process.env, GIT_INDEX_FILE: join(temp, 'index') },
    }).trim();
  try {
    git('read-tree', '--empty');
    git(
      '--work-tree=' + resolve(directory),
      '-c',
      'core.autocrlf=false',
      '-c',
      'core.fileMode=false',
      'add',
      '-f',
      '-A',
      '--',
      '.',
    );
    return git('write-tree');
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

function checkDownloads(site, railwaySite, stamp) {
  assert.deepEqual(inventory(join(site, 'downloads')), downloads, 'Unexpected official downloads');
  assert.deepEqual(json(join(site, 'downloads/build.json')), stamp, 'Stale official build');
  for (const file of downloads) {
    const path = 'downloads/' + file;
    assert.equal(
      hash(join(site, path)),
      hash(join(railwaySite, path)),
      'Railway differs from the website: ' + path,
    );
  }
}

function checkOfficialHost() {
  const template = deploymentLink(origin, '/host');
  assert.ok(template, 'The official deployment link is unavailable');
  const host = read(join(prepared, 'host.html'));
  assert.ok(
    host.includes('rel="canonical" href="' + origin + '/host"'),
    'Wrong official host page',
  );
  const script = host.match(/<script\b[^>]*type="module"[^>]*src="\/(assets\/[\w.-]+\.js)"/)?.[1];
  assert.ok(
    script && read(join(prepared, script)).includes(new URL(template).pathname.split('/').at(-1)),
    'Wrong template in the shipped host script',
  );
  return template;
}

export function describe() {
  const release = releaseInfo(process.cwd());
  assert.deepEqual(verify(context), release, 'Rebuild Railway from the exact application checkout');
  const template = checkOfficialHost();
  checkDownloads(prepared, join(context, 'payload/site'), release.stamp);
  return {
    ...release,
    template,
    branch,
    contextTree: contextTree(context),
    payloadLock: hash(join(context, 'payload-lock.json')),
    site: Object.fromEntries(inventory(prepared).map((path) => [path, hash(join(prepared, path))])),
  };
}

// Railway currently serializes the deploy card in the signed-out HTML. Never execute it.
// Unknown or ambiguous responses stop promotion, including a change in this representation.
function checkTemplate(html, { template }) {
  assert.ok(
    html.includes('<title>Deploy WatchSesh</title>'),
    'Expected the public WatchSesh deploy page',
  );
  const codes = Array.from(html.matchAll(/\bcode:"([^"]*)"/g), (match) => match[1]);
  assert.deepEqual(codes, [new URL(template).pathname.split('/').at(-1)], 'Wrong Railway template');
  // The page numbers its objects as $R[1]={...}. The numbers carry no meaning.
  const page = html.replaceAll(/\$R\[\d+\]=/g, '');
  assert.equal(page.match(/\bsource:\{/g)?.length, 1, 'Ambiguous Railway source');
  // Every day from 10:00 to 14:00 UTC, when few groups in the Americas or Europe watch.
  const hours = Array.from({ length: 7 }, (_, day) => `{day:${day},endHour:14,startHour:10}`);
  assert.ok(
    page.includes(
      `source:{repo:null,image:"${image}",branch:null,` +
        `autoUpdates:{type:"patch",schedule:[${hours}]},rootDirectory:null}`,
    ),
    'Railway must install the stable image with automatic updates',
  );
}

// Railway builds only the published directory, so later commits elsewhere on main are fine.
async function checkPublished(release, download) {
  const api = 'https://api.github.com/repos/' + repo;
  const { ref, object } = JSON.parse(await download(api + '/git/ref/heads/' + branch));
  assert.equal(ref, 'refs/heads/' + branch, 'Unexpected deployment branch');
  assert.equal(object.type, 'commit');
  assert.match(object.sha, /^[a-f0-9]{40}$/);
  const parent = api + '/contents/' + dirname(target) + '?ref=' + object.sha;
  const published = JSON.parse(await download(parent)).find((entry) => entry.path === target);
  assert.ok(
    published?.type === 'dir' && published.sha === release.contextTree,
    'Published Railway files differ from the release',
  );
  return object.sha;
}

// Read the newest push run on main for each exact commit. A missing or unfinished run blocks staging.
async function checkCI(sha, download) {
  const query = new URLSearchParams({ event: 'push', branch, head_sha: sha, per_page: '1' });
  const url =
    'https://api.github.com/repos/' + repo + '/actions/workflows/community.yml/runs?' + query;
  const [run] = JSON.parse(await download(url)).workflow_runs;
  assert.ok(
    run?.head_sha === sha &&
      run.head_branch === branch &&
      run.event === 'push' &&
      run.path === '.github/workflows/community.yml' &&
      run.status === 'completed' &&
      run.conclusion === 'success',
    'A successful Community build is required on ' + branch + ' at ' + sha,
  );
}

async function get(url) {
  const res = await fetch(url, {
    redirect: 'error',
    cache: 'no-store',
    signal: AbortSignal.timeout(30000),
  });
  assert.equal(res.status, 200, 'Release check failed at ' + new URL(url).pathname);
  return Buffer.from(await res.arrayBuffer());
}

export function railwayOrigin(value) {
  assert.ok(
    typeof value === 'string' &&
      /^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.up\.railway\.app$/.test(value),
    'Supply only the generated HTTPS Railway test origin',
  );
  return value;
}

async function checkServing(base, expected, stamp, download = get) {
  const { commit, time } = stamp;
  const meta = await download(base + '/api/extension/build');
  assert.deepEqual(JSON.parse(meta), { commit, time }, 'Wrong build advertised to extensions');
  for (const file of Object.keys(expected)) {
    const route = file === 'index.html' ? '/' : '/' + file.replace(/\.html$/, '');
    assert.equal(
      digest(await download(base + route)),
      expected[file],
      'Served file differs at ' + route,
    );
  }
}

function checkSite(path, expected) {
  assert.deepEqual(inventory(path), Object.keys(expected), 'Unexpected staging files');
  for (const [name, value] of Object.entries(expected))
    assert.equal(hash(join(path, name)), value, 'Staged website differs: ' + name);
}

function buildEnv() {
  const env = { ...process.env, CI: 'true' };
  for (const key of Object.keys(env)) {
    if (/^(?:WATCHSESH_|SITE_URL$|CF_|CLOUDFLARE_|SERVICE_ADMIN_KEY$)/i.test(key)) delete env[key];
  }
  return env;
}

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();

function describeWebsite() {
  const { commit } = releaseInfo(process.cwd());
  const { edition, ...stamp } = json(join(releasedDownloads, 'build.json'));
  assert.equal(edition, 'community');
  assert.match(stamp.commit, /^[a-f0-9]{7,40}$/, 'Unknown released build');
  git('merge-base', '--is-ancestor', stamp.commit, commit);
  // The root package.json also holds maintainer commands. Only its dependencies are shipped.
  const shipped = (revision) => {
    const { scripts: _, ...rest } = JSON.parse(git('show', revision + ':package.json'));
    return rest;
  };
  assert.deepEqual(
    shipped(commit),
    shipped(stamp.commit),
    'Dependencies changed: use a full release',
  );
  assert.equal(
    git('diff', '--name-only', stamp.commit, commit, '--', ...released),
    '',
    'The extension or server changed: use a full release',
  );
  checkOfficialHost();
  for (const file of downloads)
    assert.equal(
      hash(join(prepared, 'downloads', file)),
      hash(join(releasedDownloads, file)),
      'Released download changed: ' + file,
    );
  assert.deepEqual(inventory(join(prepared, 'downloads')), downloads, 'Unexpected downloads');
  return {
    commit,
    stamp,
    site: Object.fromEntries(inventory(prepared).map((path) => [path, hash(join(prepared, path))])),
  };
}

const buildWebsite = (env) => execFileSync('pnpm', ['run', 'build:web'], { stdio: 'inherit', env });

/** Builds only the website, around the extension downloads that are already released. */
export async function prepareWebsite(download = get, build = buildWebsite) {
  const { commit, version } = releaseInfo(process.cwd());
  const publicDownloads = 'apps/web/public/downloads';
  assert.ok(
    !existsSync(staging) && !existsSync(approved) && !existsSync(publicDownloads),
    'Use a fresh release checkout',
  );
  await checkCI(commit, download);
  const { edition: _, ...stamp } = json(join(releasedDownloads, 'build.json'));
  assert.deepEqual(
    JSON.parse(await download(origin + '/api/extension/build')),
    stamp,
    'WatchSesh.com serves another release: use a full release',
  );
  checkBrowserDownloads(releasedDownloads, version);
  cpSync(releasedDownloads, publicDownloads, { recursive: true });
  build({ ...buildEnv(), WATCHSESH_PUBLIC_SITE_URL: origin });
  const website = describeWebsite();
  assert.equal(website.commit, commit, 'Source changed while building');
  writeFileSync(websiteReceipt, JSON.stringify(website, null, 2) + '\n', { flag: 'wx' });
  cpSync(prepared, approved, { recursive: true });
  checkSite(approved, website.site);
  console.log('Staged website', commit, 'with the released build', website.stamp.commit);
}

export async function checkWebsite(download = get) {
  const website = describeWebsite();
  assert.deepEqual(website, json(websiteReceipt), 'Rebuild the changed website');
  const files = Object.entries(website.site).filter(([path]) => !path.startsWith('_'));
  await checkServing(origin, Object.fromEntries(files), website.stamp, download);
  console.log('Verified live website', website.commit);
}

function prepare() {
  const source = releaseInfo(process.cwd());
  assert.ok(
    !existsSync(staging) && !existsSync(context) && !existsSync(approved),
    'Use a fresh release checkout',
  );
  const env = buildEnv();
  const run = (...args) => execFileSync('pnpm', args, { stdio: 'inherit', env });
  mkdirSync(staging, { recursive: true });
  try {
    run('run', 'build:railway');
  } finally {
    if (existsSync(approved)) renameSync(approved, staging + '/portable');
  }
  env.WATCHSESH_PUBLIC_SITE_URL = origin;
  run('run', 'build:web');
  const release = describe();
  assert.equal(release.commit, source.commit, 'Source changed while building');
  writeFileSync(receipt, JSON.stringify(release, null, 2) + '\n', { flag: 'wx' });
  console.log('Prepared', release.version, release.commit, 'from one checkout.');
  console.log(
    'Replace',
    target,
    'on',
    branch,
    'with exactly',
    context,
    'as tree',
    release.contextTree,
  );
  console.log(
    'Check the template deployment with pnpm release:verify <generated HTTPS origin> before staging the official website.',
  );
}

export async function promote(mode, address, download = get) {
  assert.ok(mode === 'verify' || mode === 'live', 'Unknown release phase');
  if (mode === 'verify') railwayOrigin(address);
  const release = describe();
  assert.deepEqual(release, json(receipt), 'Rebuild the changed release');
  checkTemplate((await download(release.template)).toString(), release);
  const distribution = await checkPublished(release, download);
  if (mode === 'verify') {
    await checkCI(release.commit, download);
    await checkCI(distribution, download);
    const lock = json(context + '/payload-lock.json');
    const files = [
      'host.html',
      'join.html',
      'install.html',
      'owner.html',
      ...downloads.map((name) => 'downloads/' + name),
    ];
    await checkServing(
      address,
      Object.fromEntries(files.map((file) => [file, lock['payload/site/' + file]])),
      release.stamp,
      download,
    );
    assert.deepEqual(describe(), release, 'Release changed during verification');
    if (existsSync(approved)) checkSite(approved, release.site);
    else {
      const temp = mkdtempSync(staging + '/verified-');
      try {
        cpSync(prepared, temp, { recursive: true });
        checkSite(temp, release.site);
        renameSync(temp, approved);
      } finally {
        rmSync(temp, { recursive: true, force: true });
      }
    }
    console.log('Verified the template deployment and staged', approved, 'for the official site.');
  } else {
    const files = Object.entries(release.site).filter(([path]) => !path.startsWith('_'));
    await checkServing(origin, Object.fromEntries(files), release.stamp, download);
    console.log('Verified live website, downloads and public template.');
  }
  console.log(release.version, release.commit, 'Railway', distribution);
}

if (import.meta.main) {
  const [mode, address, ...extra] = process.argv.slice(2);
  assert.ok(
    ['prepare', 'verify', 'live', 'website', 'website-live'].includes(mode) &&
      !extra.length &&
      (mode === 'verify' || address === undefined),
    'Unexpected release arguments',
  );
  if (mode === 'prepare') prepare();
  else if (mode === 'website') await prepareWebsite();
  else if (mode === 'website-live') await checkWebsite();
  else await promote(mode, address);
}
