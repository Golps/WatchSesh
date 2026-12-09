import assert from 'node:assert/strict';
import test from 'node:test';
import type { Room } from '../packages/shared/src/index';
import { newSeat } from '../apps/server/src/seat';
import { FakeSocket, roomWith, type Inspect } from './helpers/fake-room';

// Longer than a room goes between routine checks of its members' access.
const PAST_RECHECK = 10 * 60_000 + 1;

const allowed: Inspect = async () => ({
  policy: { mode: 'private', callsEnabled: true },
  valid: ['tester-1'],
});
const unreachable: Inspect = async () => {
  throw new Error('control plane unreachable');
};

test('a room that cannot reach the control plane after waking keeps its members', async () => {
  const { ask, socket, stored, settleAccess } = await roomWith({ now: unreachable });
  assert.equal((await ask())?.['ok'], true);
  await settleAccess();
  assert.equal(socket.closed, null);
  assert.equal((stored.get('sesh') as { room: Room }).room.members.length, 1);
});

test('a room keeps enforcing its last answer while the control plane is unreachable', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const inspect = { now: allowed };
  const { ask, socket, stored, settleAccess } = await roomWith(inspect);
  assert.equal((await ask())?.['ok'], true);
  await settleAccess();
  inspect.now = unreachable;
  t.mock.timers.tick(PAST_RECHECK);
  assert.equal((await ask())?.['ok'], true);
  await settleAccess();
  assert.equal(socket.closed, null);
  assert.equal((stored.get('sesh') as { room: Room }).room.members.length, 1);
});

test('only an explicit maintenance answer closes a room', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const inspect = { now: allowed };
  const { ask, socket, settleAccess } = await roomWith(inspect);
  await ask();
  await settleAccess();
  inspect.now = async () => ({ policy: { mode: 'maintenance', callsEnabled: false }, valid: [] });
  t.mock.timers.tick(PAST_RECHECK);
  await ask();
  await settleAccess();
  assert.equal(socket.closed, 'J08');
});

test('a tester whose access ended is still removed once the control plane answers', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const inspect = { now: unreachable };
  const { ask, socket, settleAccess } = await roomWith(inspect);
  await ask();
  await settleAccess();
  assert.equal(socket.closed, null);
  inspect.now = async () => ({ policy: { mode: 'private', callsEnabled: true }, valid: [] });
  t.mock.timers.tick(6_000);
  await ask();
  await settleAccess();
  assert.equal(socket.closed, 'J18');
});

test('a stalled access inspection cannot block playback or time replies', async () => {
  let resolve!: (value: Awaited<ReturnType<Inspect>>) => void;
  const deferred = new Promise<Awaited<ReturnType<Inspect>>>((done) => {
    resolve = done;
  });
  const { ask, socket, settleAccess } = await roomWith({ now: () => deferred });
  const reply = await Promise.race([
    ask(),
    new Promise((done) => setTimeout(() => done('blocked'), 100)),
  ]);
  assert.notEqual(reply, 'blocked');
  assert.equal(socket.closed, null);
  assert.equal((await ask())?.['ok'], true);
  resolve(await allowed());
  await settleAccess();
});

test('a newly admitted tester is not judged against an older inspection snapshot', async () => {
  const inspect = { now: allowed };
  const { ask, sockets, settleAccess } = await roomWith(inspect);
  await ask();
  await settleAccess();
  inspect.now = unreachable;
  const newcomer = new FakeSocket({ ...newSeat(Date.now()), accessId: 'tester-2' });
  sockets.push(newcomer);
  await ask();
  await settleAccess();
  assert.equal(newcomer.closed, null);
});

test('a timed-out inspection is retried and its late response cannot undo revocation', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() });
  let finishOld!: (value: Awaited<ReturnType<Inspect>>) => void;
  const inspect = {
    now: () =>
      new Promise<Awaited<ReturnType<Inspect>>>((done) => {
        finishOld = done;
      }),
  };
  const { ask, socket, settleAccess } = await roomWith(inspect);
  await ask();
  t.mock.timers.tick(5_001);
  await settleAccess();
  assert.equal(socket.closed, null);
  inspect.now = async () => ({ policy: { mode: 'private', callsEnabled: true }, valid: [] });
  t.mock.timers.tick(5_001);
  await ask();
  await settleAccess();
  assert.equal(socket.closed, 'J18');
  finishOld(await allowed());
  await Promise.resolve();
  assert.equal(socket.closed, 'J18');
});

test('a room told that access changed removes a revoked tester at once', async () => {
  const inspect = { now: allowed };
  const { ask, socket, settleAccess, tellChanged } = await roomWith(inspect);
  await ask();
  await settleAccess();
  inspect.now = async () => ({ policy: { mode: 'private', callsEnabled: true }, valid: [] });
  // No time has passed: on its own the room would not ask again yet.
  await ask();
  await settleAccess();
  assert.equal(socket.closed, null);
  assert.equal((await tellChanged()).status, 204);
  await settleAccess();
  assert.equal(socket.closed, 'J18');
});

test('a change told while an older question is still out is asked about again', async () => {
  let finishOld!: (value: Awaited<ReturnType<Inspect>>) => void;
  const inspect: { now: Inspect } = {
    now: () =>
      new Promise((done) => {
        finishOld = done;
      }),
  };
  const { ask, socket, settleAccess, tellChanged } = await roomWith(inspect);
  await ask();
  inspect.now = async () => ({ policy: { mode: 'private', callsEnabled: true }, valid: [] });
  await tellChanged();
  // The older question comes back saying all is well; the newer one must still be asked.
  finishOld(await allowed());
  await settleAccess();
  await settleAccess();
  assert.equal(socket.closed, 'J18');
});

test('a room back from hibernation keeps its saved answer instead of asking again', async () => {
  let asked = 0;
  const inspect: { now: Inspect } = {
    now: async () => {
      asked += 1;
      return allowed();
    },
  };
  const first = await roomWith(inspect);
  await first.ask();
  await first.settleAccess();
  assert.equal(asked, 1);
  // A new object over the same storage is what waking from hibernation is.
  const woken = await roomWith(inspect, first.stored);
  assert.equal((await woken.ask())?.['ok'], true);
  await woken.settleAccess();
  assert.equal(asked, 1);
  // The saved answer is still enforced: a tester it never covered is asked about.
  const stranger = new FakeSocket({ ...newSeat(Date.now()), accessId: 'tester-9' });
  woken.sockets.push(stranger);
  await woken.ask();
  await woken.settleAccess();
  assert.equal(asked, 2);
  assert.equal(stranger.closed, 'J18');
});

test('a deploy that changes the owner codes makes a room ask again', async () => {
  let asked = 0;
  const inspect: { now: Inspect } = {
    now: async () => {
      asked += 1;
      return allowed();
    },
  };
  const first = await roomWith(inspect, undefined, { TESTER_CODES: 'ALPHA-ONE' });
  await first.ask();
  await first.settleAccess();
  const woken = await roomWith(inspect, first.stored, { TESTER_CODES: 'BETA-TWO' });
  await woken.ask();
  await woken.settleAccess();
  assert.equal(asked, 2);
});
