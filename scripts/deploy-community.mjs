import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

// Both editions use the same assets directory. A previous private build must
// never become the website or extension download of a new community instance.
let stamp;
try {
  stamp = JSON.parse(
    readFileSync(new URL('../apps/web/dist/downloads/build.json', import.meta.url)),
  );
} catch {
  throw new Error('Build the self-hosted site and extensions with pnpm build first.');
}
if (stamp.edition !== 'community' || stamp.origin)
  throw new Error('This site belongs to another edition. Run pnpm build before deploying.');
const result = spawnSync(
  'pnpm',
  [
    '--filter',
    '@watchsesh/server',
    'exec',
    'wrangler',
    'deploy',
    '--config',
    '../../wrangler.jsonc',
    ...process.argv.slice(2),
  ],
  { stdio: 'inherit' },
);
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
