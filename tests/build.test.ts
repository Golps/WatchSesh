import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildStamp } from '../scripts/build-stamp.mjs';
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
