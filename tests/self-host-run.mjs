import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';

import { staticSite } from './static-site.mjs';
const { createTestHarness } = createRequire(
  new URL('../apps/server/package.json', import.meta.url),
)('wrangler');
async function runSuite(browser) {
  const owner = randomBytes(32).toString('base64url');
  const secondOwner = randomBytes(32).toString('base64url');
  const site = browser ? staticSite() : null;
  const local = createTestHarness({
    workers: [{ configPath: 'wrangler.jsonc', secrets: { SERVICE_ADMIN_KEY: owner } }],
  });
  const other = createTestHarness({
    workers: [
      {
        configPath: 'wrangler.jsonc',
        // These synthetic values exercise availability only. No provider API is called.
        secrets: {
          SERVICE_ADMIN_KEY: secondOwner,
          REALTIME_ACCOUNT_ID: 'local-test',
          REALTIME_ANALYTICS_TOKEN: 'local-test',
          REALTIME_SFU_APP_ID: 'local-test',
          REALTIME_SFU_APP_TOKEN: 'local-test',
          REALTIME_TURN_KEY_ID: 'local-test',
          REALTIME_TURN_KEY_TOKEN: 'local-test',
        },
      },
    ],
  });

  try {
    const [first, second] = await Promise.all([local.listen(), other.listen()]);
    const env = {
      ...process.env,
      TEST_URL: first.url.origin,
      ...(site && { TEST_STATIC_SITE: (await site.listen()).url.origin }),
      TEST_OTHER_URL: second.url.origin,
      TEST_SERVICE_ADMIN_KEY: owner,
      TEST_OTHER_SERVICE_ADMIN_KEY: secondOwner,
      TEST_COMMUNITY: '1',
    };
    async function run(command, args) {
      const child = spawn(command, args, { stdio: 'inherit', env });
      const code = await new Promise((resolve, reject) => {
        child.once('error', reject);
        child.once('exit', resolve);
      });
      if (code !== 0) throw new Error('Community instance checks failed.');
    }
    if (browser) {
      await run('pnpm', [
        'exec',
        'playwright',
        'test',
        'community-site.spec.ts',
        'official-invites.spec.ts',
        'showcase.spec.ts',
        'public-site.spec.ts',
      ]);
    } else {
      const test = process.argv.includes('--playback') ? 'integration' : 'self-host.integration';
      await run(process.execPath, ['--import', 'tsx', 'tests/' + test + '.ts']);
    }
  } finally {
    await Promise.all([local.close(), other.close(), site?.close()]);
  }
}

// The API contract checks spend 14 of the 20 owner requests per minute.
// Give the browser journeys fresh Workers with the same production limits.
await runSuite(false);
if (process.argv.includes('--browser')) await runSuite(true);
