import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { deploymentLink } from '../apps/web/src/railway-setup.ts';
import { releaseInfo } from '../deploy/railway/build.mjs';
import { hashes } from '../deploy/railway/runtime/verify.mjs';
import { describe, promote, railwayOrigin } from './official-release.mjs';

const origin = 'https://watchsesh.com';
const host = 'https://fixture.up.railway.app';
const template = deploymentLink(origin, '/host');
const code = new URL(template).pathname.split('/').at(-1);

const write = (path, bytes) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, bytes);
};
const file = (path) => readFileSync(path, 'utf8');

const ci = (branch, commit, conclusion = 'success') => {
  const params = new URLSearchParams({
    event: 'push',
    branch,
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
          head_branch: branch,
          event: 'push',
          path: '.github/workflows/community.yml',
          status: 'completed',
          conclusion,
        },
      ],
    }),
  };
};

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
    assert.equal(release.branch, 'railway-1.5.2-' + app.stamp.commit);
    assert.equal(git('status', '--porcelain'), '');
    assert.equal(
      git('rev-parse', release.distributionTree + ':deploy/railway/dist/.dockerignore'),
      git('hash-object', ctx + '/.dockerignore'),
    );
    write('dist/official/release.json', JSON.stringify(release));
    const api = 'https://api.github.com/repos/Golps/WatchSesh/git/';
    const sha = 'b'.repeat(40);
    const branch = 'refs/heads/' + release.branch;
    const ref = api + 'ref/heads/' + release.branch,
      head = api + 'commits/' + sha;
    const revision = {
      sha,
      parents: [{ sha: app.commit }],
      tree: { sha: release.distributionTree },
    };
    const source =
      'source:$R[22]={repo:"Golps/WatchSesh",branch:"' +
      release.branch +
      '",rootDirectory:"/deploy/railway/dist"}';
    const page = '<title>Deploy WatchSesh</title>code:"' + code + '",' + source;
    const good = {
      ...ci('main', app.commit),
      ...ci(release.branch, sha),
      [template]: page,
      [ref]: JSON.stringify({ ref: branch, object: { type: 'commit', sha } }),
      [head]: JSON.stringify(revision),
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
      page.replace(release.branch, 'railway-1.5.0-a4f05d9'),
      page.replace(app.stamp.commit, 'wrong-sha'),
      page.replace('Golps/', 'other/'),
      page.replace('/deploy/railway/dist', '/'),
      page.replace(code, 'other'),
      page + source,
      '<title>Sign in</title>',
    ])
      await reject({ [template]: wrong }, /Railway|WatchSesh/);
    await reject({ [ref]: JSON.stringify({ ref: 'refs/tags/test' }) }, /branch/);
    await reject({ [head]: JSON.stringify({ ...revision, parents: [] }) }, /parent/);
    await reject(
      { [head]: JSON.stringify({ ...revision, tree: { sha: 'old' } }) },
      /Published Railway/,
    );
    await reject(ci('main', app.commit, 'failure'), /successful Community build/);
    await reject(ci(release.branch, sha, 'cancelled'), /successful Community build/);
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
