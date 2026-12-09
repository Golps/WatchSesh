import assert from 'node:assert/strict';
import test from 'node:test';
import * as shared from '../packages/shared/src/index';
import { loadRuntime } from './helpers/runtime';

const { requireServiceAccess } = loadRuntime<{ requireServiceAccess(): Promise<string | null> }>(
  new URL('../apps/extension/src/utils/service-access.ts', import.meta.url),
  {
    '@watchsesh/shared': shared,
    '../storage/settings': { testerPassItem: { getValue: async () => 'test-code' } },
  },
);
for (const [label, response, code] of [
  ['offline', null, 'N01'],
  ['expired pass', new Response('', { status: 401 }), 'J18'],
  ['rate limited', new Response('', { status: 429 }), 'N03'],
  ['maintenance', new Response('', { status: 503 }), 'J19'],
  ['gateway error', new Response('<html>Error</html>', { status: 502 }), 'S02'],
  ['unexpected HTML', new Response('<html>Check your browser</html>'), 'S02'],
] as const) {
  test(`admission reports ${label} without an uncaught S01`, async (t) => {
    t.mock.method(globalThis, 'fetch', async () => {
      if (!response) throw new TypeError('Failed to fetch');
      return response.clone();
    });
    await assert.rejects(requireServiceAccess(), { code });
  });
}
test('admission keeps the tester credential private and accepts only allowed status', async (t) => {
  t.mock.method(globalThis, 'fetch', async (_url: string, options: RequestInit) => {
    assert.equal(new Headers(options.headers).get(shared.ACCESS_HEADER), 'test-code');
    return Response.json({ mode: 'private', callsEnabled: true, allowed: true });
  });
  assert.equal(await requireServiceAccess(), 'test-code');
});
