import assert from 'node:assert/strict';
import test from 'node:test';
import { ownerUpdateAvailable } from '../apps/web/src/owner';
import { updateAvailable } from '../deploy/railway/updates';

const at = (time: number) => Response.json({ commit: 'abcdef1', time, edition: 'community' });
const site = (time: number) => ({ fetch: async () => at(time) });

test('dashboard update checks keep the key on the local endpoint and ignore failed replies', async (t) => {
  let status = 500;
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, '/api/admin/update');
    assert.equal(init.mode, 'same-origin');
    assert.equal(init.redirect, 'error');
    assert.equal(init.credentials, 'omit');
    assert.equal(new Headers(init.headers).get('Authorization'), 'Bearer fixture');
    return Response.json({ available: true }, { status });
  });
  assert.equal(await ownerUpdateAvailable('fixture'), false);
  status = 200;
  assert.equal(await ownerUpdateAvailable('fixture'), true);
});

test('a Railway site reports only a newer official release', async () => {
  const asked: unknown[] = [];
  const official = (async (url: string, init: RequestInit) => {
    asked.push(url, init.headers, init.body);
    return at(200);
  }) as unknown as typeof fetch;
  assert.equal(await updateAvailable(site(100), official), true);
  assert.equal(await updateAvailable(site(200), official), false);
  assert.equal(await updateAvailable(site(300), official), false);
  assert.deepEqual(asked.slice(0, 3), [
    'https://watchsesh.com/api/extension/build',
    undefined,
    undefined,
  ]);
});

test('an unanswered or odd reply is not an update', async () => {
  for (const answer of [
    () => Promise.reject(new Error('offline')),
    async () => new Response(null, { status: 302 }),
    async () => new Response('<!doctype html>'),
    async () => Response.json({ time: 900 }),
  ])
    assert.equal(await updateAvailable(site(100), answer as typeof fetch), false);
});
