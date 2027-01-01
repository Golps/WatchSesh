import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildStamp } from '../scripts/build-stamp.mjs';
import { checkBrowserDownloads } from '../scripts/zip-directory.mjs';
import { buildStampSchema } from '../packages/shared/src/index';

test('the build stamp names a commit and nothing else', () => {
  assert.equal(buildStampSchema.safeParse({ commit: 'abc1234', time: 1 }).success, true);
  assert.equal(buildStampSchema.safeParse({ commit: '<script>', time: 1 }).success, false);
  assert.equal(buildStampSchema.safeParse({ commit: 'abc1234', time: -1 }).success, false);
});

test('uncommitted source cannot claim the same build as a published commit', () => {
  const directory = mkdtempSync(join(tmpdir(), 'watchsesh-build-test-'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: directory, stdio: 'pipe' });
  try {
    git('init', '-q');
    git('config', 'user.name', 'Build test');
    git('config', 'user.email', 'build@example.invalid');
    git('config', 'commit.gpgsign', 'false');
    writeFileSync(join(directory, '.gitignore'), 'private-note.txt\n');
    writeFileSync(join(directory, 'app.txt'), 'released');
    git('add', '.');
    git('commit', '-qm', 'Fixture');
    const released = buildStamp(directory);
    assert.match(released.commit, /^[0-9a-f]{7,40}$/);
    writeFileSync(join(directory, 'private-note.txt'), 'ignored fixture');
    assert.deepEqual(buildStamp(directory), released);
    writeFileSync(join(directory, 'app.txt'), 'changed');
    assert.deepEqual(buildStamp(directory), { commit: 'local', time: 0 });
    git('add', 'app.txt');
    assert.deepEqual(buildStamp(directory), { commit: 'local', time: 0 });
    git('commit', '-qm', 'Update fixture');
    writeFileSync(join(directory, 'new.txt'), 'new source');
    assert.deepEqual(buildStamp(directory), { commit: 'local', time: 0 });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('the Firefox linter can parse an extension popup', async () => {
  const fromExtension = createRequire(new URL('../apps/extension/package.json', import.meta.url));
  const { cmd } = fromExtension('web-ext');
  const directory = mkdtempSync(join(tmpdir(), 'watchsesh-firefox-lint-'));
  try {
    writeFileSync(
      join(directory, 'manifest.json'),
      JSON.stringify({
        manifest_version: 2,
        name: 'WatchSesh',
        version: '1.0',
        browser_action: { default_popup: 'popup.html' },
      }),
    );
    // The selector adapter is only exercised when the linter reads an HTML file.
    writeFileSync(
      join(directory, 'popup.html'),
      '<!doctype html><title>WatchSesh</title><button>Join</button>',
    );
    const report = await cmd.lint(
      { sourceDir: directory, output: 'none' },
      { shouldExitProgram: false },
    );
    assert.equal(report.summary.errors, 0);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('static builds reject same-version downloads for the wrong browser', () => {
  const bundle = new URL('../deploy/railway/dist/', import.meta.url);
  const releases = new URL('payload/site/downloads/', bundle);
  const { version } = JSON.parse(readFileSync(new URL('runtime/release.json', bundle), 'utf8'));
  const directory = mkdtempSync(join(tmpdir(), 'watchsesh-download-test-'));
  const check = () => checkBrowserDownloads(directory, version);
  try {
    for (const browser of ['chrome', 'firefox', 'safari']) {
      const file = 'watchsesh-' + browser + '.zip';
      copyFileSync(new URL(file, releases), join(directory, file));
    }
    assert.doesNotThrow(check);
    for (const browser of ['chrome', 'firefox']) {
      const actual = 'watchsesh-' + browser + '.zip';
      copyFileSync(new URL(actual, releases), join(directory, 'watchsesh-safari.zip'));
      assert.throws(check, /Wrong browser package in watchsesh-safari/);
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
