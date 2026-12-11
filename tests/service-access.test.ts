import assert from 'node:assert/strict';
import test from 'node:test';
import * as shared from '../packages/shared/src/index';
import { callAllowance } from '../apps/server/src/call-usage';
import { loadRuntime } from './helpers/runtime';

test('private access policy does not reduce or configure the existing allowance', () => {
  assert.deepEqual(shared.PRIVATE_POLICY, { mode: 'private', callsEnabled: true });
  assert.equal(
    shared.servicePolicySchema.safeParse({ ...shared.PRIVATE_POLICY, videoGB: 10 }).success,
    false,
  );
  const now = Date.now();
  assert.equal(callAllowance({ at: now, bytes: 100_000_000_000 }, [], now), 'video');
});

test('only supported owner operations are accepted', () => {
  assert.ok(shared.communityAdminSchema.safeParse({ do: 'createRoom' }).success);
  for (const data of [
    { do: 'createRoom', code: 'AAAAAAAAAA' },
    { do: 'issue', label: 'test', days: 1 },
    { do: 'revoke', id: crypto.randomUUID() },
  ])
    assert.equal(shared.communityAdminSchema.safeParse(data).success, false);
});

test('room grants are instance- and room-scoped, one-use, bounded and expire', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  type Control = import('../apps/server/src/service-access').ServiceAccess;
  class DurableObject {
    constructor(
      readonly ctx: unknown,
      readonly env: unknown,
    ) {}
  }
  const { ServiceAccess } = loadRuntime<{
    ServiceAccess: new (ctx: object, env: object) => Control;
  }>(new URL('../apps/server/src/service-access.ts', import.meta.url), {
    'cloudflare:workers': { DurableObject },
    '@watchsesh/shared': shared,
  });
  function instance() {
    const data = new Map<string, unknown>();
    const storage = {
      get: async (key: string) => data.get(key),
      put: async (key: string, val: unknown) => void data.set(key, val),
      delete: async (key: string) => data.delete(key),
      transaction: async (fn: (tx: object) => unknown) => fn(storage),
    };
    return new ServiceAccess({ storage, waitUntil() {} }, {});
  }
  const host = instance();
  const other = instance();
  const create = async () => {
    const grant = await host.issueRoomGrant();
    assert.ok('proof' in grant && grant.proof);
    return { code: grant.code!, proof: grant.proof };
  };
  const first = await create();
  assert.equal(shared.isSeshCode(first.code), true);
  assert.equal(await other.consumeRoomGrant(first.code, first.proof), 'J18');
  assert.equal(await host.consumeRoomGrant(shared.newSeshCode(), first.proof), 'J18');
  assert.equal(await host.consumeRoomGrant(first.code, 'instance-member'), 'J18');
  assert.equal(await host.consumeRoomGrant(first.code, first.proof), null);
  assert.equal(await host.consumeRoomGrant(first.code, first.proof), 'J18');
  const expired = await create();
  t.mock.timers.tick(121_000);
  assert.equal(await host.consumeRoomGrant(expired.code, expired.proof), 'J18');
  const stale = await create();
  await host.configure({ mode: 'maintenance', callsEnabled: false });
  assert.deepEqual(await host.issueRoomGrant(), { error: 'J19' });
  assert.equal(await host.consumeRoomGrant(stale.code, stale.proof), 'J19');
  await host.configure({ mode: 'private', callsEnabled: false });
  assert.equal(await host.consumeRoomGrant(stale.code, stale.proof), 'J18');
  for (let i = 0; i < 40; i++) await create();
  assert.deepEqual(await host.issueRoomGrant(), { error: 'N03' });
  t.mock.timers.tick(121_000);
  await create();
});

test('the owner key length limits match the setup instructions', async () => {
  const { adminMatches } = loadRuntime<typeof import('../apps/server/src/service-access')>(
    new URL('../apps/server/src/service-access.ts', import.meta.url),
    { 'cloudflare:workers': { DurableObject: Object }, '@watchsesh/shared': shared },
  );
  for (const length of [31, 32, 256, 257]) {
    const key = 'x'.repeat(length);
    assert.equal(await adminMatches(key, key), length >= 32 && length <= 256);
  }
});
