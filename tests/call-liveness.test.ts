import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CALL_HEARTBEAT_MS,
  CALL_STALE_AFTER,
  openRoom,
  step,
  type Room,
} from '../packages/shared/src/index';
import { CallLiveness } from '../apps/server/src/call-liveness';

const CALL = { audio: { sessionId: 's', trackName: 't' }, video: null, muted: false };

function roomInCall(...ids: string[]): Room {
  let room = openRoom(
    'ABCD2345EF',
    {
      service: 'netflix',
      mediaId: '81234567',
      title: '',
      pos: 0,
      playing: false,
      control: 'everyone',
    },
    0,
  );
  for (const id of ids) {
    room = step(room, { kind: 'join', id, name: id, key: id }, 0);
    room = step(room, { kind: 'call', id, call: CALL }, 0);
  }
  return room;
}

test('a call page that stops repeating its state goes stale; one that repeats never does', () => {
  // Missing two repeats is a vanished page, not a slow one.
  assert.ok(CALL_STALE_AFTER > 2 * CALL_HEARTBEAT_MS);
  const room = roomInCall('sam', 'ana');
  const live = new CallLiveness();
  live.heard('sam', true, 0);
  live.heard('ana', true, 0);
  for (let at = CALL_HEARTBEAT_MS; at < 3 * CALL_STALE_AFTER; at += CALL_HEARTBEAT_MS) {
    live.heard('ana', true, at);
    const stale = live.stale(room, at);
    assert.deepEqual(stale, at >= CALL_STALE_AFTER ? ['sam'] : []);
  }
  assert.equal(live.nextDeadline(room, 0), CALL_STALE_AFTER);
});

test('after the room wakes from storage, calls it never heard get a full window', () => {
  const room = roomInCall('sam');
  const restored = new CallLiveness({});
  assert.deepEqual(restored.stale(room, 1_000_000), []);
  assert.deepEqual(restored.stale(room, 1_000_000 + CALL_STALE_AFTER), ['sam']);
  // What the room stores is what it starts from.
  const saved = new CallLiveness(restored.saved());
  assert.deepEqual(saved.stale(room, 1_000_000 + CALL_STALE_AFTER), ['sam']);
});

test('hanging up or leaving forgets the page', () => {
  const live = new CallLiveness();
  live.heard('sam', true, 0);
  live.heard('sam', false, 1);
  assert.deepEqual(live.saved(), {});
  live.heard('ana', true, 0);
  live.stale(roomInCall('sam'), 10);
  assert.deepEqual(Object.keys(live.saved()), ['sam']);
});
