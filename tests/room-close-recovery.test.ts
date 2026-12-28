import assert from 'node:assert/strict';
import test from 'node:test';
import { LIFETIME } from '../packages/shared/src/index';
import { newSeat } from '../apps/server/src/seat';
import { FakeSocket, roomWith } from './helpers/fake-room';

test('an alarm retries a failed room deletion and then closes its sockets', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 100_000 });
  const retireAt = Date.now() + LIFETIME + 60_000;
  const retirement = { at: retireAt, attempts: 0, generation: 'fixture' };
  const persisted = new Map<string, unknown>([['retired-call:old', retirement]]);
  const { ask, server, socket, storage, settleAccess } = await roomWith(
    { now: async () => ({ mode: 'private', callsEnabled: true }) },
    persisted,
  );
  await ask();
  await settleAccess();
  await server.onMessage(
    socket as never,
    JSON.stringify({ id: 2, op: 'chat', args: { text: 'Good night' } }),
  );
  assert.equal(socket.sent.at(-1)?.['ok'], true);

  const setAlarm = t.mock.method(storage, 'setAlarm');
  const transaction = storage.transaction;
  storage.transaction = async () => {
    throw new Error('room storage unavailable');
  };
  t.mock.timers.tick(LIFETIME);
  await assert.rejects(server.onAlarm(), /room storage unavailable/);
  assert.ok(persisted.has('sesh'));
  assert.equal(socket.closed, null);
  assert.equal(
    socket.sent.some((frame) => frame['ev'] === 'closed'),
    false,
  );

  storage.transaction = transaction;
  await server.onAlarm();
  assert.equal(persisted.has('sesh'), false);
  assert.equal(persisted.has('chat'), false);
  assert.deepEqual(persisted.get('retired-call:old'), retirement);
  assert.equal(socket.closed, 'J08');
  assert.equal(socket.sent.filter((frame) => frame['ev'] === 'closed').length, 1);
  assert.deepEqual(setAlarm.mock.calls.at(-1)?.arguments, [retireAt]);
});

test('an unavailable socket cannot block another viewer when a room closes', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 100_000 });
  const { ask, server, socket, sockets, stored, settleAccess } = await roomWith({
    now: async () => ({ mode: 'private', callsEnabled: true }),
  });
  await ask();
  await settleAccess();
  const viewer = new FakeSocket({ ...newSeat(Date.now()), lobbyName: 'Viewer' }, 'viewer');
  const anonymous = new FakeSocket(newSeat(Date.now()), 'anonymous');
  sockets.push(viewer, anonymous);

  const failure = new Error('socket unavailable');
  const unavailable = () => {
    throw failure;
  };
  t.mock.method(socket, 'send', unavailable);
  t.mock.method(socket, 'close', unavailable);
  t.mock.timers.tick(LIFETIME);
  await server.onAlarm();

  assert.equal(stored.has('sesh'), false);
  assert.equal(viewer.closed, 'J08');
  assert.deepEqual(viewer.sent, [{ ev: 'closed' }]);
  assert.equal(anonymous.closed, 'J08');
  assert.deepEqual(anonymous.sent, []);
  const probe = new FakeSocket(newSeat(Date.now()), 'probe');
  sockets.push(probe);
  await server.onMessage(
    probe as never,
    JSON.stringify({ id: 3, op: 'watch', args: { code: 'QA234DEFGH', name: 'Viewer' } }),
  );
  assert.deepEqual(probe.sent, [{ re: 3, ok: false, code: 'J01' }]);
});
