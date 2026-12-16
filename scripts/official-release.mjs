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
import { join, resolve } from 'node:path';
import { deploymentLink } from '../apps/web/src/railway-setup.ts';
import { releaseInfo } from '../deploy/railway/build.mjs';
import { digest, inventory, verify } from '../deploy/railway/runtime/verify.mjs';

const origin = 'https://watchsesh.com';
const repo = 'Golps/WatchSesh';
const target = 'deploy/railway/dist';
const context = 'dist/railway';
const staging = 'dist/official';
const prepared = staging + '/site';
const approved = 'apps/web/dist';
const receipt = staging + '/release.json';
const read = (path) => readFileSync(path, 'utf8');
const json = (path) => JSON.parse(read(path));
const hash = (path) => digest(readFileSync(path));
const downloads = [
  'build.json',
  ...['chrome', 'firefox', 'safari'].map((name) => 'watchsesh-' + name + '.zip'),
];

// Compute the only acceptable distribution tree, including Dockerfile and .dockerignore,
// without staging files in the maintainer's real index or trusting a branch name.
function distributionTrees(directory, commit) {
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
    const contextTree = git('write-tree');
    git('read-tree', commit);
    git('read-tree', '--prefix=' + target + '/', contextTree);
    return { contextTree, distributionTree: git('write-tree') };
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

export function describe() {
  const release = releaseInfo(process.cwd());
  assert.deepEqual(verify(context), release, 'Rebuild Railway from the exact application checkout');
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
  checkDownloads(prepared, join(context, 'payload/site'), release.stamp);
  return {
    ...release,
    template,
    branch: 'railway-' + release.version + '-' + release.stamp.commit,
    ...distributionTrees(context, release.commit),
    payloadLock: hash(join(context, 'payload-lock.json')),
    site: Object.fromEntries(inventory(prepared).map((path) => [path, hash(join(prepared, path))])),
  };
}

// Railway currently serializes the deploy card in the signed-out HTML. Never execute it.
// Unknown or ambiguous responses stop promotion, including a change in this representation.
function checkTemplate(html, { template, branch }) {
  assert.ok(
    html.includes('<title>Deploy WatchSesh</title>'),
    'Expected the public WatchSesh deploy page',
  );
  const codes = Array.from(html.matchAll(/\bcode:"([^"]*)"/g), (match) => match[1]);
  assert.deepEqual(codes, [new URL(template).pathname.split('/').at(-1)], 'Wrong Railway template');
  assert.equal(html.match(/\bsource:\$R\[/g)?.length, 1, 'Ambiguous Railway source');
  const sources = Array.from(
    html.matchAll(/\bsource:\$R\[\d+\]=\{([^{}]*)\}/g),
    (match) => match[1],
  );
  assert.deepEqual(
    sources,
    ['repo:"' + repo + '",branch:"' + branch + '",rootDirectory:"/' + target + '"'],
    'Railway must point to the exact reviewed release branch and directory',
  );
}

async function checkBranch(release, download) {
  const api = 'https://api.github.com/repos/' + repo + '/git/';
  const ref = await download(api + 'ref/heads/' + release.branch);
  const { ref: name, object } = JSON.parse(ref);
  assert.equal(name, 'refs/heads/' + release.branch, 'Unexpected deployment branch');
  assert.equal(object.type, 'commit');
  assert.match(object.sha, /^[a-f0-9]{40}$/);
  const head = JSON.parse(await download(api + 'commits/' + object.sha));
  assert.equal(head.sha, object.sha);
  assert.deepEqual(
    head.parents.map((parent) => parent.sha),
    [release.commit],
    'Wrong application parent',
  );
  assert.equal(
    head.tree.sha,
    release.distributionTree,
    'Published Railway files differ from the release',
  );
  return head.sha;
}

// Read the newest push run for each exact branch and commit. A missing or unfinished run blocks staging.
async function checkCI(branch, sha, download) {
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

function prepare() {
  const source = releaseInfo(process.cwd());
  assert.ok(
    !existsSync(staging) && !existsSync(context) && !existsSync(approved),
    'Use a fresh release checkout',
  );
  const env = { ...process.env, CI: 'true' };
  for (const key of Object.keys(env)) {
    if (/^(?:WATCHSESH_|SITE_URL$|CF_|CLOUDFLARE_|SERVICE_ADMIN_KEY$)/i.test(key)) delete env[key];
  }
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
    'Publish only',
    context,
    'at',
    target,
    'on',
    release.branch,
    'with tree',
    release.distributionTree,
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
  const distribution = await checkBranch(release, download);
  if (mode === 'verify') {
    await checkCI('main', release.commit, download);
    await checkCI(release.branch, distribution, download);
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
    ['prepare', 'verify', 'live'].includes(mode) &&
      !extra.length &&
      (mode === 'verify' || address === undefined),
    'Unexpected release arguments',
  );
  if (mode === 'prepare') prepare();
  else await promote(mode, address);
}
