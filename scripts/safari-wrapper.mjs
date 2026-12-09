import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const resources = resolve(root, 'apps/extension/.output/safari-mv2');
const destination = resolve(root, 'apps/safari');
if (!existsSync(resolve(resources, 'manifest.json')))
  throw new Error('Build Safari resources first: pnpm build:safari');
if (existsSync(destination))
  throw new Error(
    'apps/safari already exists. Update its extension resources in Xcode; do not overwrite the editable wrapper.',
  );
const manifest = JSON.parse(readFileSync(resolve(resources, 'manifest.json'), 'utf8'));
if (manifest.manifest_version !== 2) throw new Error('Expected the Safari MV2 resource build.');
// A local community build must not replace an existing friends-only Safari app.
const community = manifest.optional_permissions?.includes('https://*/*') === true;
const bundleId = community ? 'com.watchsesh.community' : 'com.watchsesh.app';
const result = spawnSync(
  'xcrun',
  [
    'safari-web-extension-converter',
    resources,
    '--project-location',
    destination,
    '--app-name',
    'WatchSesh',
    '--bundle-identifier',
    bundleId,
    '--swift',
    '--macos-only',
    '--copy-resources',
    '--no-open',
    '--no-prompt',
  ],
  { cwd: root, stdio: 'inherit' },
);
if (result.error || result.status !== 0) {
  console.error(
    'Safari packaging needs full Xcode selected as the developer directory. The resource build remains available.',
  );
  process.exit(result.status ?? 1);
}
console.log(
  'Safari Xcode project generated in apps/safari. Build, sign, and test the app on Safari 18+ before distribution.',
);
