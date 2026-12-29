import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { strToU8, zipSync } from 'fflate';
import { deploymentLink } from '../apps/web/src/railway-setup.ts';
import { releaseInfo } from '../deploy/railway/build.mjs';
import { hashes } from '../deploy/railway/runtime/verify.mjs';
import {
  checkWebsite,
  describe,
  prepareWebsite,
  promote,
  railwayOrigin,
} from './official-release.mjs';

const origin = 'https://watchsesh.com';
const host = 'https://fixture.up.railway.app';
const template = deploymentLink(origin, '/host');
const code = new URL(template).pathname.split('/').at(-1);

const write = (path, bytes) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, bytes);
};
const file = (path) => readFileSync(path, 'utf8');

const ci = (commit, conclusion = 'success') => {
  const params = new URLSearchParams({
    event: 'push',
    branch: 'main',
    head_sha: commit,
    per_page: '1',
  });
  const path =
    'https://api.github.com/repos/Golps/WatchSesh/actions/workflows/community.yml/runs?' + params;
  return {
    [path]: JSON.stringify({
      workflow_runs: [
        {
          head_sha: commit,
          head_branch: 'main',
          event: 'push',
          path: '.github/workflows/community.yml',
          status: 'completed',
          conclusion,
        },
      ],
    }),
  };
};

const listing = (tree, type = 'dir') =>
  JSON.stringify([
    { path: 'deploy/railway/build.mjs', type: 'file', sha: 'c'.repeat(40) },
    { path: 'deploy/railway/dist', type, sha: tree },
  ]);

test('the release gate accepts only an HTTPS Railway test origin with no credentials or path', () => {
  assert.equal(railwayOrigin(host), host);
  for (const value of [
    undefined,
    origin,
    host.replace('https:', 'http:'),
    host + '/join',
    host + '.example.org',
    host + '#invite',
    host + '?query',
    'https://user@fixture.up.railway.app',
  ])
    assert.throws(() => railwayOrigin(value), /generated HTTPS/);
});

test('a mismatched public template, source, runtime or archive cannot stage the official website', async () => {
  const initial = process.cwd();
  const root = mkdtempSync(join(tmpdir(), 'watchsesh-release-'));
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  try {
    process.chdir(root);
    mkdirSync('apps/web', { recursive: true });
    git('init', '-q');
    write('.gitignore', 'dist/\n');
    write('apps/extension/package.json', JSON.stringify({ version: '1.5.2' }));
    git('add', '.');
    // The application commit already holds the previous release.
    write('deploy/railway/dist/Dockerfile', 'FROM previous');
    git('add', '-f', 'deploy/railway/dist/Dockerfile');
    git(
      '-c',
      'user.name=Release test',
      '-c',
      'user.email=release@example.invalid',
      '-c',
      'commit.gpgsign=false',
      'commit',
      '-qm',
      'Application',
    );
    const app = releaseInfo(root);
    const ctx = 'dist/railway',
      site = 'dist/official/site/',
      rail = ctx + '/payload/site/';
    const chrome = 'downloads/watchsesh-chrome.zip';
    const output = 'apps/web/dist';
    const meta = JSON.stringify({ commit: app.stamp.commit, time: app.stamp.time });
    write(
      site + 'host.html',
      '<link rel="canonical" href="https://watchsesh.com/host"><script type="module" src="/assets/main.js"></script>',
    );
    write(site + 'assets/main.js', code);
    write(rail + 'host.html', 'Connect this site');
    for (const name of ['join', 'install', 'owner']) write(rail + name + '.html', name);
    for (const dir of [site, rail]) {
      write(dir + 'downloads/build.json', JSON.stringify(app.stamp));
      for (const browser of ['chrome', 'firefox', 'safari'])
        write(dir + 'downloads/watchsesh-' + browser + '.zip', browser);
    }
    write(ctx + '/runtime/release.json', JSON.stringify(app));
    write(ctx + '/LICENSE', 'test');
    write(ctx + '/.dockerignore', '**');
    write(ctx + '/Dockerfile', 'FROM scratch');
    write(ctx + '/payload-lock.json', JSON.stringify(hashes(ctx)));
    const release = describe();
    assert.equal(release.branch, 'main');
    assert.equal(git('status', '--porcelain'), '');
    assert.equal(
      git('rev-parse', release.contextTree + ':.dockerignore'),
      git('hash-object', ctx + '/.dockerignore'),
    );
    write('dist/official/release.json', JSON.stringify(release));
    const api = 'https://api.github.com/repos/Golps/WatchSesh/';
    const sha = 'b'.repeat(40);
    const ref = api + 'git/ref/heads/main',
      published = api + 'contents/deploy/railway?ref=' + sha;
    const source =
      'source:$R[22]={repo:null,image:"ghcr.io/golps/watchsesh:stable",branch:null,autoUpdates:$R[23]={type:"patch",schedule:$R[24]=[' +
      Array.from({ length: 7 }, (_, d) => `$R[${25 + d}]={day:${d},endHour:14,startHour:10}`) +
      ']},rootDirectory:null}';
    const page = '<title>Deploy WatchSesh</title>code:"' + code + '",' + source;
    const good = {
      ...ci(app.commit),
      ...ci(sha),
      [template]: page,
      [ref]: JSON.stringify({ ref: 'refs/heads/main', object: { type: 'commit', sha } }),
      [published]: listing(release.contextTree),
      [host + '/api/extension/build']: meta,
      [origin + '/api/extension/build']: meta,
    };
    const fetchFixture =
      (changes = {}) =>
      async (url) => {
        if (Object.hasOwn(changes, url)) return Buffer.from(changes[url]);
        if (Object.hasOwn(good, url)) return Buffer.from(good[url]);
        const { origin: base, pathname } = new URL(url);
        assert.ok(base === host || base === origin);
        return readFileSync(
          (base === host ? rail : site) +
            pathname.slice(1) +
            (pathname.includes('.') ? '' : '.html'),
        );
      };
    const reject = async (changes, reason) => {
      await assert.rejects(promote('verify', host, fetchFixture(changes)), reason);
      assert.equal(existsSync(output), false);
    };
    for (const wrong of [
      page.replace(':stable', ':1.7.7'),
      page.replace('ghcr.io/golps/', 'ghcr.io/other/'),
      page.replace('type:"patch"', 'type:"disabled"'),
      page.replace('{day:6,endHour:14,startHour:10}', '{day:6,endHour:6,startHour:2}'),
      page.replace('rootDirectory:null', 'rootDirectory:"/"'),
      page.replace(code, 'other'),
      page + source,
      '<title>Sign in</title>',
    ])
      await reject({ [template]: wrong }, /Railway|WatchSesh/);
    await reject({ [ref]: JSON.stringify({ ref: 'refs/tags/test' }) }, /branch/);
    for (const wrong of ['[]', listing('old'), listing(release.contextTree, 'file')])
      await reject({ [published]: wrong }, /Published Railway/);
    await reject(ci(app.commit, 'failure'), /successful Community build/);
    await reject(ci(sha, 'cancelled'), /successful Community build/);
    await reject({ [host + '/api/extension/build']: '{}' }, /advertised/);
    await reject({ [host + '/host']: 'stale' }, /Served file/);
    await reject({ [host + '/' + chrome]: 'other bytes' }, /Served file/);
    await reject({ [host + '/downloads/watchsesh-firefox.zip']: 'stale' }, /Served file/);
    await reject({ [host + '/downloads/watchsesh-safari.zip']: 'stale' }, /Served file/);
    write(site + chrome, 'old archive');
    await reject({}, /Railway differs/);
    write(site + chrome, 'chrome');
    write(site + 'assets/main.js', 'other');
    await reject({}, /Wrong template/);
    write(site + 'assets/main.js', code);
    write(ctx + '/Dockerfile', 'changed');
    await reject({}, /Rebuild the changed release/);
    write(ctx + '/Dockerfile', 'FROM scratch');
    write(rail + 'owner.html', 'old');
    await reject({}, /Release files changed/);
    write(rail + 'owner.html', 'owner');
    await promote('verify', host, fetchFixture());
    assert.equal(file(output + '/host.html'), file(site + 'host.html'));
    assert.equal(file(output + '/' + chrome), 'chrome');
    await promote('live', undefined, fetchFixture());
    await assert.rejects(
      promote('live', undefined, fetchFixture({ [origin + '/' + chrome]: 'stale' })),
      /Served file/,
    );
    write(output + '/' + chrome, 'do not replace');
    await assert.rejects(promote('verify', host, fetchFixture()), /Staged website differs/);
    assert.equal(file(output + '/' + chrome), 'do not replace');
  } finally {
    process.chdir(initial);
    rmSync(root, { recursive: true, force: true });
  }
});

test('a website-only release keeps the released downloads and refuses extension or server changes', async () => {
  const initial = process.cwd();
  const root = mkdtempSync(join(tmpdir(), 'watchsesh-website-'));
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  const commit = (message) => {
    git('add', '-A');
    git('add', '-f', 'deploy');
    git(
      '-c',
      'user.name=Release test',
      '-c',
      'user.email=release@example.invalid',
      '-c',
      'commit.gpgsign=false',
      'commit',
      '-qm',
      message,
    );
    return releaseInfo(root);
  };
  const site = 'dist/official/site/';
  const output = 'apps/web/dist';
  const version = '1.7.2';
  let builds = 0;
  const archives = Object.fromEntries(
    ['chrome', 'firefox', 'safari'].map((browser) => [
      browser,
      zipSync({
        'manifest.json': strToU8(
          JSON.stringify({
            version,
            manifest_version: browser === 'chrome' ? 3 : 2,
            ...(browser === 'firefox' && {
              browser_specific_settings: { gecko: { id: 'fixture@example.invalid' } },
            }),
          }),
        ),
      }),
    ]),
  );
  const build = (env) => {
    builds++;
    assert.equal(env.WATCHSESH_PUBLIC_SITE_URL, origin);
    write(
      site + 'host.html',
      '<link rel="canonical" href="https://watchsesh.com/host"><script type="module" src="/assets/main.js"></script>',
    );
    write(site + 'index.html', file('apps/web/index.html'));
    write(site + 'assets/main.js', code);
    cpSync('apps/web/public/downloads', site + 'downloads', { recursive: true });
  };
  const clean = () => {
    for (const path of ['dist', output, 'apps/web/public'])
      rmSync(path, { recursive: true, force: true });
  };
  try {
    process.chdir(root);
    git('init', '-q');
    write('.gitignore', 'dist/\napps/web/public/downloads/\n');
    write('package.json', JSON.stringify({ scripts: {}, devDependencies: { a: '1' } }));
    write('apps/extension/package.json', JSON.stringify({ version }));
    write('apps/server/worker.ts', 'server');
    write('apps/web/index.html', 'old look');
    write('deploy/railway/build.mjs', '');
    const { stamp } = commit('Application');
    const released = 'deploy/railway/dist/payload/site/downloads/';
    write(released + 'build.json', JSON.stringify(stamp));
    for (const [browser, archive] of Object.entries(archives))
      write(released + 'watchsesh-' + browser + '.zip', archive);
    commit('Publish');
    write('apps/web/index.html', 'new look');
    write('package.json', JSON.stringify({ scripts: { b: 'b' }, devDependencies: { a: '1' } }));
    const website = commit('Website');
    const live = JSON.stringify({ commit: stamp.commit, time: stamp.time });
    const fetchFixture =
      (sha, changes = {}) =>
      async (url) => {
        const good = { ...ci(sha), [origin + '/api/extension/build']: live, ...changes };
        if (Object.hasOwn(good, url)) return Buffer.from(good[url]);
        const { pathname } = new URL(url);
        const name = pathname === '/' ? 'index' : pathname.slice(1);
        return readFileSync(site + name + (name.includes('.') ? '' : '.html'));
      };
    const reject = async (sha, changes, reason) => {
      clean();
      await assert.rejects(prepareWebsite(fetchFixture(sha, changes), build), reason);
      assert.equal(existsSync(output), false);
    };
    await reject(website.commit, ci(website.commit, 'failure'), /successful Community build/);
    await reject(website.commit, { [origin + '/api/extension/build']: '{}' }, /another release/);
    clean();
    await prepareWebsite(fetchFixture(website.commit), build);
    assert.equal(file(output + '/index.html'), 'new look');
    for (const [browser, archive] of Object.entries(archives)) {
      const path = join(output, 'downloads', `watchsesh-${browser}.zip`);
      assert.deepEqual(readFileSync(path), Buffer.from(archive));
    }
    await checkWebsite(fetchFixture(website.commit));
    await assert.rejects(
      checkWebsite(fetchFixture(website.commit, { [origin + '/']: 'old look' })),
      /Served file/,
    );
    await assert.rejects(prepareWebsite(fetchFixture(website.commit), build), /fresh release/);
    clean();
    const safari = released + 'watchsesh-safari.zip';
    write(safari, archives.firefox);
    await reject(commit('Wrong download').commit, {}, /Wrong browser package in watchsesh-safari/);
    assert.equal(builds, 1);
    write(safari, archives.safari);
    clean();
    write('package.json', JSON.stringify({ scripts: {}, devDependencies: { a: '2' } }));
    await reject(commit('Dependency').commit, {}, /Dependencies changed/);
    clean();
    write('package.json', JSON.stringify({ scripts: {}, devDependencies: { a: '1' } }));
    write('apps/server/worker.ts', 'changed');
    await reject(commit('Server').commit, {}, /extension or server changed/);
  } finally {
    process.chdir(initial);
    rmSync(root, { recursive: true, force: true });
  }
});
