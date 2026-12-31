import assert from 'node:assert/strict';
import test from 'node:test';
import {
  LIFETIME,
  openRoom,
  PLAYER_LIMIT,
  RECONNECT_GRACE,
  step,
  type Room,
} from '../packages/shared/src/index';
import { roomWith } from './helpers/fake-room';

// Durable Object multi-key operations accept at most 128 entries per call.
function capBatches(storage: Awaited<ReturnType<typeof roomWith>>['storage']) {
  const { put, delete: remove } = storage;
  storage.put = async (key, value) => {
    if (typeof key !== 'string') assert.ok(Object.keys(key).length <= 128, 'oversized write');
    await put(key, value);
  };
  storage.delete = async (keys) => {
    if (Array.isArray(keys)) assert.ok(keys.length <= 128, 'oversized delete');
    await remove(keys);
  };
}

// A member can allocate up to 20 sessions across reconnects.
const sessions = (id: string) => Array.from({ length: 15 }, (_, i) => id + '-' + i);

test('simultaneous expired seats share one call-session scan', async (t) => {
  const now = 100_000;
  t.mock.timers.enable({ apis: ['Date'], now });
  const guests = Array.from({ length: PLAYER_LIMIT - 1 }, (_, i) => `guest-${i}`);
  let room = openRoom(
    'QA234DEFGH',
    { service: 'netflix', mediaId: '1', title: '', pos: 0, playing: false, control: 'everyone' },
    now,
  );
  for (const id of ['sam', ...guests]) {
    room = step(room, { kind: 'join', id, name: id, key: id }, now);
  }
  room = step(room, { kind: 'lostMany', ids: guests }, now);
  const persisted = new Map<string, unknown>([['sesh', { room, rev: 1 }]]);
  for (const id of ['sam', ...guests])
    for (const session of sessions(id)) persisted.set('call-session:' + session, id);
  const { ask, server, storage, settleAccess } = await roomWith(
    { now: async () => ({ mode: 'private', callsEnabled: true }) },
    persisted,
  );
  await ask();
  await settleAccess();
  capBatches(storage);
  const list = t.mock.method(storage, 'list');

  t.mock.timers.tick(RECONNECT_GRACE);
  await server.onAlarm();

  assert.deepEqual(
    (persisted.get('sesh') as { room: Room }).room.members.map(({ id }) => id),
    ['sam'],
  );
  for (const session of sessions('sam'))
    assert.equal(persisted.has('retired-call:' + session), false);
  for (const session of guests.flatMap(sessions))
    assert.ok(persisted.has('retired-call:' + session), session);
  const scans = list.mock.calls.filter((call) => call.arguments[0]?.prefix === 'call-session:');
  assert.equal(scans.length, 1);
});

test('closing a room with many old sessions deletes room data and retains all cleanup', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const { server, storage, stored } = await roomWith({
    now: async () => ({ mode: 'private', callsEnabled: true }),
  });
  capBatches(storage);
  stored.set('chat', [{ text: 'Goodbye' }]);
  for (let i = 0; i < PLAYER_LIMIT; i++) {
    const id = 'member-' + i;
    for (const session of sessions(id)) stored.set('call-session:' + session, id);
  }
  t.mock.timers.tick(LIFETIME);
  await server.onAlarm();
  assert.equal(stored.size, PLAYER_LIMIT * sessions('member').length);
  for (const key of stored.keys()) assert.ok(key.startsWith('retired-call:'), key);
});
