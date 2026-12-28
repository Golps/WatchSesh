import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { unzipSync, zipSync } from 'fflate';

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

/** Check that the static installer sends each browser its own package. */
export function checkBrowserDownloads(directory, version) {
  for (const [browser, manifestVersion] of Object.entries({ chrome: 3, firefox: 2, safari: 2 })) {
    const file = 'watchsesh-' + browser + '.zip';
    const entries = unzipSync(readFileSync(join(directory, file)), {
      filter: (entry) => entry.name === 'manifest.json',
    });
    if (!entries['manifest.json']) throw new Error('Missing extension manifest in ' + file);
    const manifest = JSON.parse(Buffer.from(entries['manifest.json']).toString());
    if (manifest.version !== version)
      throw new Error('Extension download does not match the release: ' + file);
    if (
      manifest.manifest_version !== manifestVersion ||
      Boolean(manifest.browser_specific_settings?.gecko) !== (browser === 'firefox')
    )
      throw new Error('Wrong browser package in ' + file);
  }
}
