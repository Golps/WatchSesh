import assert from 'node:assert/strict';
import test from 'node:test';
import { LIFETIME, type Room } from '../packages/shared/src/index';
import { roomWith, type Inspect } from './helpers/fake-room';
import { deferred } from './helpers/runtime';

// Longer than a room goes between routine checks of its members' access.
const PAST_RECHECK = 10 * 60_000 + 1;

const allowed: Inspect = async () => ({
  mode: 'private',
  callsEnabled: true,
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
  inspect.now = async () => ({ mode: 'maintenance', callsEnabled: false });
  t.mock.timers.tick(PAST_RECHECK);
  await ask();
  await settleAccess();
  assert.equal(socket.closed, 'J08');
});

test('a stalled access inspection cannot block playback or time replies', async () => {
  let resolve!: (value: Awaited<ReturnType<Inspect>>) => void;
  const pending = new Promise<Awaited<ReturnType<Inspect>>>((done) => {
    resolve = done;
  });
  const { ask, socket, settleAccess } = await roomWith({ now: () => pending });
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

test('a timed-out inspection is retried and its late response cannot undo maintenance', async (t) => {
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
  inspect.now = async () => ({ mode: 'maintenance', callsEnabled: false });
  t.mock.timers.tick(5_001);
  await ask();
  await settleAccess();
  assert.equal(socket.closed, 'J08');
  finishOld(await allowed());
  await Promise.resolve();
  assert.equal(socket.closed, 'J08');
});

test('a room told about maintenance closes immediately', async () => {
  const inspect = { now: allowed };
  const { ask, socket, settleAccess, tellChanged } = await roomWith(inspect);
  await ask();
  await settleAccess();
  inspect.now = async () => ({ mode: 'maintenance', callsEnabled: false });
  // No time has passed: on its own the room would not ask again yet.
  await ask();
  await settleAccess();
  assert.equal(socket.closed, null);
  assert.equal((await tellChanged()).status, 204);
  await settleAccess();
  assert.equal(socket.closed, 'J08');
});

test('an expired room closes without registering for more policy updates', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const inspect = t.mock.fn(allowed);
  const { server, stored, settleAccess } = await roomWith({ now: inspect });
  t.mock.timers.tick(LIFETIME);
  await server.onAlarm();
  await settleAccess();
  assert.equal(inspect.mock.callCount(), 0);
  assert.equal(stored.size, 0);
});

test('a late policy answer cannot recreate storage after the room closes', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const answer = deferred<Awaited<ReturnType<Inspect>>>();
  const { server, ask, stored, settleAccess } = await roomWith({ now: () => answer.promise });
  t.mock.timers.tick(LIFETIME - 1);
  await ask();
  t.mock.timers.tick(1);
  await server.onAlarm();
  assert.equal(stored.size, 0);
  answer.resolve(await allowed());
  await settleAccess();
  assert.equal(stored.size, 0);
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
  inspect.now = async () => ({ mode: 'maintenance', callsEnabled: false });
  await tellChanged();
  // The older question comes back saying all is well; the newer one must still be asked.
  finishOld(await allowed());
  await settleAccess();
  await settleAccess();
  assert.equal(socket.closed, 'J08');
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
});
