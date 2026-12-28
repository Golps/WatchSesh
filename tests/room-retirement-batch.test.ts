import assert from 'node:assert/strict';
import test from 'node:test';
import {
  openRoom,
  PLAYER_LIMIT,
  RECONNECT_GRACE,
  step,
  type Room,
} from '../packages/shared/src/index';
import { roomWith } from './helpers/fake-room';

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
  for (const id of ['sam', ...guests]) persisted.set('call-session:' + id, id);
  const { ask, server, storage, settleAccess } = await roomWith(
    { now: async () => ({ mode: 'private', callsEnabled: true }) },
    persisted,
  );
  await ask();
  await settleAccess();
  const list = t.mock.method(storage, 'list');

  t.mock.timers.tick(RECONNECT_GRACE);
  await server.onAlarm();

  assert.deepEqual(
    (persisted.get('sesh') as { room: Room }).room.members.map(({ id }) => id),
    ['sam'],
  );
  assert.equal(persisted.has('retired-call:sam'), false);
  for (const id of guests) assert.ok(persisted.has('retired-call:' + id), id);
  assert.equal(
    list.mock.calls.filter(({ arguments: [options] }) => options?.prefix === 'call-session:').length,
    1,
  );
});
