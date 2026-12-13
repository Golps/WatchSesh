import { createRequire } from 'node:module';
const { createTestHarness } = createRequire(
  new URL('../apps/server/package.json', import.meta.url),
)('wrangler');

// No script, bindings, SPA fallback, proxy or real host. Local assets only.
export function staticSite() {
  return createTestHarness({
    workers: [
      {
        config: {
          name: 'watchsesh-static-preview',
          compatibility_date: '2026-06-17',
          assets: { directory: './dist/site', not_found_handling: 'none' },
        },
      },
    ],
  });
}
