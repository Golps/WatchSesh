import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

export const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');

// Never follow a symlink or include a hidden file in the image.
export function inventory(root) {
  assert.ok(lstatSync(root).isDirectory(), 'Expected a directory');
  const entries = readdirSync(root, { recursive: true, withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.') || !(entry.isFile() || entry.isDirectory()))
      throw Error('Unexpected file type in build');
    if (entry.isFile())
      files.push(relative(root, join(entry.parentPath, entry.name)).replaceAll('\\', '/'));
  }
  return files.toSorted();
}

export function hashes(root) {
  const paths = ['LICENSE'];
  for (const dir of ['payload', 'runtime']) {
    for (const path of inventory(join(root, dir))) paths.push(dir + '/' + path);
  }
  return Object.fromEntries(
    paths.map((file) => {
      const path = join(root, file);
      assert.ok(lstatSync(path).isFile(), 'Expected a regular file');
      return [file, digest(readFileSync(path))];
    }),
  );
}

export function verify(root = resolve(import.meta.dirname, '..')) {
  const json = (file) => JSON.parse(readFileSync(join(root, file), 'utf8'));
  assert.deepEqual(hashes(root), json('payload-lock.json'), 'Release files changed');
  const release = json('runtime/release.json');
  const { stamp, commit } = release;
  assert.ok(
    /^[0-9a-f]{40}$/.test(commit) &&
      /^[0-9a-f]{7,40}$/.test(stamp.commit) &&
      commit.startsWith(stamp.commit) &&
      stamp.edition === 'community' &&
      Number.isSafeInteger(stamp.time) &&
      stamp.time > 0,
    'Expected a stamped community release',
  );
  assert.deepEqual(json('payload/site/downloads/build.json'), stamp, 'Wrong downloads');
  return release;
}

if (import.meta.main) console.log('Verified WatchSesh release', verify().commit);
