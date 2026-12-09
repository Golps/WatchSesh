import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { zipSync } from 'fflate';

/** Store only project-relative names and bytes, independent of the build workstation. */
export function zipDirectory(directory, target) {
  const entries = {};
  function visit(relative) {
    const children = readdirSync(join(directory, relative), { withFileTypes: true });
    children.sort((left, right) => left.name.localeCompare(right.name, 'en'));
    for (const file of children) {
      if (file.name === '.DS_Store') continue;
      const name = relative ? relative + '/' + file.name : file.name;
      if (file.isDirectory()) visit(name);
      else if (file.isFile()) entries[name] = readFileSync(join(directory, name));
      else throw new Error('Unexpected file type in distribution: ' + name);
    }
  }
  visit('');
  writeFileSync(target, zipSync(entries, { level: 6, mtime: new Date(2000, 0, 1) }));
}
