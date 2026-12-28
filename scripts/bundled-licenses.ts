import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';

// The bundler injects these helpers as virtual modules with no filesystem ID.
const fromViteProject = createRequire(new URL('../apps/web/package.json', import.meta.url));
const viteManifest = fromViteProject.resolve('vite/package.json');
const rolldownManifest = createRequire(viteManifest).resolve('rolldown/package.json');

const noticeFile =
  /^(?:licen[cs]es?|copying|copyright|notices?|third[-_ ]party[-_ ](?:licen[cs]es?|notices?))(?:[._-].*)?$/i;

// The published npm tarballs for these versions omit their repository license.
const upstreamNotices = new Map([
  ['wxt@0.21.5', 'wxt'],
  ['@wxt-dev/browser@0.1.43', 'wxt'],
  ['@wxt-dev/browser@0.2.9', 'wxt'],
  ['@webext-core/messaging@3.0.2', 'webext-core'],
  // The two releases share the upstream PartyKit ISC license.
  ['partyserver@0.5.10', 'partytracks'],
  ['partytracks@0.0.56', 'partytracks'],
]);

/** Use the modules that made it into the compiled JavaScript, including WXT's separate bundles. */
export function bundledLicenses(moduleIds: Iterable<string>): string {
  const packages = new Map<string, string>();
  const directories = new Set<string>();
  for (const id of moduleIds) {
    if (id === '\0vite/modulepreload-polyfill.js' || id === '\0vite/preload-helper.js') {
      directories.add(dirname(viteManifest));
      continue;
    }
    if (id === '\0rolldown/runtime.js') {
      directories.add(dirname(rolldownManifest));
      continue;
    }
    if (id.startsWith('\0')) continue;
    if (id.endsWith('/src/demo/words.ts')) {
      // The demo chat's word map is generated from a model, not installed.
      packages.set(
        'potion-base-2M',
        readFileSync(new URL('./licenses/potion.txt', import.meta.url), 'utf8').trim(),
      );
      continue;
    }
    const path = id.split('?')[0]!.replaceAll('\\', '/');
    const dependency = path.lastIndexOf('/node_modules/');
    if (dependency < 0) continue;
    const parts = path.slice(dependency + '/node_modules/'.length).split('/');
    const name = parts.slice(0, parts[0]!.startsWith('@') ? 2 : 1).join('/');
    directories.add(path.slice(0, dependency) + '/node_modules/' + name);
  }
  const missing: string[] = [];
  for (const directory of directories) {
    const manifest = join(directory, 'package.json');
    if (!existsSync(manifest))
      throw Error('Unidentified bundled package: ' + directory.split('/node_modules/').at(-1));
    const { name, version } = JSON.parse(readFileSync(manifest, 'utf8'));
    if (typeof name !== 'string' || typeof version !== 'string')
      throw Error('Missing package identity.');
    const key = name + '@' + version;
    if (packages.has(key)) continue;
    const files = readdirSync(directory, { withFileTypes: true })
      .filter((file) => file.isFile() && noticeFile.test(file.name))
      .map((file) => file.name)
      .toSorted();
    if (!files.length) {
      const upstream = upstreamNotices.get(key);
      if (!upstream) {
        missing.push(key);
        continue;
      }
      packages.set(
        key,
        readFileSync(new URL('./licenses/' + upstream + '.txt', import.meta.url), 'utf8').trim(),
      );
      continue;
    }
    const notices = files.map(
      (file) => file + '\n\n' + readFileSync(join(directory, file), 'utf8').trim(),
    );
    // Recipients of the minified Mozilla polyfill can obtain its unmodified source.
    if (name === 'webextension-polyfill') {
      if (version !== '0.12.0') throw Error('Review the MPL source link for ' + key);
      notices.unshift(
        'Source under MPL 2.0: https://github.com/mozilla/webextension-polyfill/tree/1649d84ad93c6ebb7225a3db44e96c33e6bbb4a7',
      );
    }
    packages.set(key, notices.join('\n\n'));
  }
  if (missing.length)
    throw Error('Review missing upstream licenses: ' + missing.toSorted().join(', '));
  if (!packages.size) throw Error('No runtime dependencies found in the final bundle.');
  return (
    'WatchSesh\n\n' +
    readFileSync(new URL('../LICENSE', import.meta.url), 'utf8').trim() +
    '\n\nBundled software licenses\n\n' +
    Array.from(packages.keys())
      .toSorted()
      .map((key) => key + '\n' + '-'.repeat(key.length) + '\n' + packages.get(key))
      .join('\n\n') +
    '\n'
  );
}
