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

type Control = import('../apps/server/src/service-access').ServiceAccess;

/** One server's control plane over in-memory storage. */
function instance(data = new Map<string, unknown>(), onRead?: (key: string) => void): Control {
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
  const storage = {
    get: async (key: string) => {
      onRead?.(key);
      return data.get(key);
    },
    put: async (key: string, val: unknown) => void data.set(key, val),
    delete: async (keys: string | string[]) => [keys].flat().map((key) => data.delete(key)),
    list: async ({ prefix }: { prefix: string }) =>
      new Map([...data].filter(([key]) => key.startsWith(prefix))),
    transaction: async (fn: (tx: object) => unknown) => fn(storage),
  };
  return new ServiceAccess({ storage, waitUntil() {} }, {});
}

test('only codes the owner was given are known, until their room must have closed', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const data = new Map<string, unknown>();
  const host = instance(data);
  const known = async (code: string) => (await host.admits(code)).known;
  assert.equal(await known(shared.newSeshCode()), false);
  const grant = await host.issueRoomGrant();
  assert.ok('proof' in grant && grant.proof);
  assert.equal(await known(grant.code), true);
  assert.equal(await host.consumeRoomGrant(grant.code, grant.proof), null);
  t.mock.timers.tick(shared.LIFETIME - 1);
  assert.equal(await known(grant.code), true);
  t.mock.timers.tick(1);
  assert.equal(await known(grant.code), false);
  // An unused code is forgotten with its grant.
  const unused = await host.issueRoomGrant();
  assert.ok('proof' in unused && unused.proof);
  t.mock.timers.tick(120_000);
  assert.equal(await known(unused.code), false);
  // The next room clears what expired.
  const next = await host.issueRoomGrant();
  assert.ok('proof' in next && next.proof);
  await host.consumeRoomGrant(next.code, next.proof);
  assert.deepEqual(
    [...data.keys()].filter((key) => key.startsWith('opened:')),
    ['opened:' + next.code],
  );
});

test('admitting current rooms does not read the legacy room registry', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const reads: string[] = [];
  const data = new Map<string, unknown>([['rooms', { QA234DEFGH: Date.now() + 30_000 }]]);
  const host = instance(data, (key) => reads.push(key));
  const grant = await host.issueRoomGrant();
  assert.ok('proof' in grant && grant.proof);
  reads.length = 0;
  assert.equal((await host.admits(grant.code)).known, true);
  assert.equal(reads.includes('rooms'), false);

  await host.consumeRoomGrant(grant.code, grant.proof);
  reads.length = 0;
  assert.equal((await host.admits(grant.code)).known, true);
  assert.equal(reads.includes('rooms'), false);

  // The saved migration time covers legacy rooms without rereading the registry.
  assert.equal((await host.admits('QA234DEFGH')).known, true);
  assert.equal(reads.includes('rooms'), false);
});

test('a policy inspection near the end of a room never extends its lifetime', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const host = instance();
  const grant = await host.issueRoomGrant();
  assert.ok('proof' in grant && grant.proof);
  await host.consumeRoomGrant(grant.code, grant.proof);
  t.mock.timers.tick(shared.LIFETIME - 1);
  await host.inspect(grant.code);
  assert.equal((await host.admits(grant.code)).known, true);
  t.mock.timers.tick(1);
  assert.equal((await host.admits(grant.code)).known, false);
  // Consuming another grant prunes the expired opening record.
  const next = await host.issueRoomGrant();
  assert.ok('proof' in next && next.proof);
  await host.consumeRoomGrant(next.code, next.proof);
  assert.equal((await host.admits(grant.code)).known, false);
});

test('rooms opened before an update stay reachable for as long as they can last', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  // Written by the previous version, whose entry for a quiet room runs out first.
  const data = new Map<string, unknown>([['rooms', { QA234DEFGH: Date.now() - 1 }]]);
  const host = instance(data);
  assert.equal((await host.admits('QA234DEFGH')).known, true);
  t.mock.timers.tick(shared.LIFETIME - 1);
  assert.equal((await host.admits('QA234DEFGH')).known, true);
  t.mock.timers.tick(1);
  assert.equal((await host.admits('QA234DEFGH')).known, false);
});

test('room grants are instance- and room-scoped, one-use, bounded and expire', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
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

test('a grant remembers whether its room may be counted, and by default it may not', async () => {
  const host = instance();
  for (const [mark, answer] of [
    [undefined, null],
    [false, null],
    [true, 'counted'],
  ] as const) {
    const grant = await host.issueRoomGrant(mark);
    assert.ok('code' in grant);
    assert.equal(await host.consumeRoomGrant(grant.code, grant.proof), answer);
    assert.equal(await host.consumeRoomGrant(grant.code, grant.proof), 'J18');
  }
});
