import assert from 'node:assert/strict';
import test from 'node:test';
import { DemoScenarios, type DemoAction } from '../apps/web/src/demo/scenarios';
import {
  CUE_LIMIT,
  DROP_OUT_AFTER,
  RECONNECT_GRACE,
  START_LEAD,
  WAIT_LIMIT,
  openRoom,
  step,
  viewOf,
} from '../packages/shared/src/index';

function fixture(ids = ['pip', 'bun', 'mo']) {
  let room = openRoom(
    'SUNSET',
    {
      service: 'youtube',
      control: 'host',
      mediaId: 'film',
      title: 'Film',
      pos: 477,
      playing: true,
    },
    0,
  );
  for (const id of ids) room = step(room, { kind: 'join', name: id, id, key: id }, 0);
  const demo = new DemoScenarios();
  let view = viewOf(room, 1, 0);
  function apply(action: DemoAction, now: number, position = view.timeline.pos) {
    view = demo.apply(view, action, now, position);
    return view;
  }
  return { demo, apply, view };
}

const tick = { kind: 'tick' } as const;
const lost = { kind: 'lost', id: 'bun' } as const;
const rejoin = { kind: 'rejoin', id: 'bun' } as const;
const buffer = { kind: 'wait', id: 'bun', wait: 'buffering' } as const;
const recover = { kind: 'wait', id: 'bun', wait: null } as const;
const intent = (playing: boolean, pos: number) =>
  ({ kind: 'intent', id: 'pip', playing, pos }) as const;

test('an overlapping ad and buffer hold the decoded frame until the last recovery', () => {
  const { demo, apply } = fixture();
  const held = apply(buffer, 5_000, 478);
  assert.equal(held.timeline.pos, 478);
  assert.equal(held.timeline.hold, true);
  assert.equal(held.rev, 2);
  assert.equal(apply(buffer, 6_000), held);
  apply({ kind: 'wait', id: 'mo', wait: 'ad' }, 7_000);
  assert.equal(demo.nextDeadline, 5_000 + WAIT_LIMIT.buffering);
  assert.equal(apply(recover, 8_000).timeline.rate, 0);
  assert.equal(demo.nextDeadline, 7_000 + WAIT_LIMIT.ad);
  const { timeline } = apply({ kind: 'wait', id: 'mo', wait: null }, 9_000);
  assert.equal(timeline.rate, 1);
  assert.equal(timeline.at, 9_000 + START_LEAD.min);
  assert.equal(timeline.pos, 478);
  assert.equal(demo.nextDeadline, Infinity);
});

test('a fresh pause cancels automatic resume and play still respects a wait', () => {
  const { apply } = fixture();
  apply(buffer, 0);
  apply(intent(false, 480), 100);
  const paused = apply(recover, 200);
  assert.equal(paused.timeline.rate, 0);
  assert.equal(paused.timeline.hold, false);
  assert.equal(paused.timeline.pos, 480);
  apply(buffer, 300);
  assert.equal(apply(intent(true, 480), 400).timeline.hold, true);
  assert.equal(apply(recover, 500).timeline.rate, 1);
});

test('only the latest seek can start the film, after both readiness and recovery', () => {
  const { apply, demo } = fixture();
  apply(buffer, 0);
  const first = apply(intent(true, 492), 100);
  const last = apply(intent(true, 501), 200);
  assert.equal(apply({ kind: 'ready', seq: first.timeline.seq }, 300), last);
  assert.equal(apply(recover, 400).timeline.rate, 0);
  assert.equal(demo.nextDeadline, 200 + CUE_LIMIT.seek);
  const started = apply({ kind: 'ready', seq: last.timeline.seq }, 500);
  assert.equal(started.timeline.pos, 501);
  assert.equal(started.timeline.at, 500 + START_LEAD.min);
  assert.equal(started.timeline.rate, 1);
  assert.equal(demo.nextDeadline, Infinity);
});

test('a cue times out without overriding an ad, and a spent wait needs a recovery', () => {
  const { apply, demo } = fixture();
  apply({ ...buffer, wait: 'ad' }, 0);
  apply(intent(true, 492), 100);
  assert.equal(apply(tick, 100 + CUE_LIMIT.seek).timeline.hold, true);
  assert.equal(demo.nextDeadline, WAIT_LIMIT.ad);
  const running = apply(tick, WAIT_LIMIT.ad);
  assert.equal(running.timeline.rate, 1);
  assert.equal(running.timeline.pos, 492);
  assert.equal(running.members[1]?.behind, true);
  assert.equal(apply(buffer, WAIT_LIMIT.ad + 1), running);
  apply(recover, WAIT_LIMIT.ad + 2);
  assert.equal(apply(buffer, WAIT_LIMIT.ad + 3).timeline.hold, true);
});

test('a disconnect clears its wait and two remaining viewers keep watching', () => {
  const { demo, apply } = fixture();
  apply(buffer, 0);
  const away = apply(lost, 100);
  assert.equal(away.timeline.rate, 1);
  assert.equal(away.members[1]?.wait, null);
  assert.equal(apply(buffer, 200), away);
  assert.equal(demo.nextDeadline, 100 + DROP_OUT_AFTER);
  assert.equal(apply(tick, 99 + DROP_OUT_AFTER), away);
  const dropped = apply(tick, 100 + DROP_OUT_AFTER, 486);
  assert.equal(dropped.members[1]?.dropped, true);
  assert.equal(dropped.timeline.rate, 1);
  assert.equal(demo.nextDeadline, 100 + RECONNECT_GRACE);
  demo.reset();
  assert.equal(demo.nextDeadline, Infinity);
});

test('a lone viewer waits for rejoin, retaining the guest photo and live call', () => {
  const { demo, view } = fixture(['pip', 'bun']);
  const guest = view.members[1]!;
  guest.avatar = 'data:image/jpeg;base64,/9j/';
  guest.call = { audio: { sessionId: 'bun', trackName: 'mic' }, video: null, muted: false };
  const away = demo.apply(view, lost, 0, 477);
  const held = demo.apply(away, tick, DROP_OUT_AFTER, 487);
  assert.equal(held.timeline.hold, true);
  const back = demo.apply(held, rejoin, DROP_OUT_AFTER + 100, 487);
  assert.deepEqual(back.members[1], guest);
  assert.equal(back.timeline.rate, 1);
  assert.equal(back.timeline.pos, 487);
  assert.equal(demo.nextDeadline, Infinity);
});

test('an expired seat cannot revive the dropped guest or auto-play for a lone viewer', () => {
  const { apply } = fixture(['pip', 'bun']);
  apply(lost, 0);
  apply(tick, DROP_OUT_AFTER, 487);
  const expired = apply(rejoin, RECONNECT_GRACE);
  assert.equal(expired.members.length, 1);
  assert.equal(expired.timeline.rate, 0);
  assert.equal(expired.timeline.hold, false);
  assert.equal(apply(intent(true, 487), RECONNECT_GRACE + 1).timeline.rate, 1);
});

test('a brief loss never drops a viewer or resets an unrelated wait', () => {
  const { demo, apply } = fixture();
  apply({ kind: 'wait', id: 'mo', wait: 'buffering' }, 0);
  apply(lost, 100);
  const back = apply(rejoin, 500);
  assert.equal(back.members[1]?.dropped, false);
  assert.equal(back.timeline.hold, true);
  assert.equal(demo.nextDeadline, WAIT_LIMIT.buffering);
  const timeout = apply(tick, WAIT_LIMIT.buffering);
  assert.equal(timeout.timeline.rate, 1);
  assert.equal(timeout.members[2]?.behind, true);
});

test('a host pause supersedes a cued start even after a late ready or timeout', () => {
  const { demo, apply, view } = fixture();
  assert.equal(apply({ ...intent(false, 477), id: 'bun' }, 0), view);
  const seek = apply(intent(true, 495), 100);
  const paused = apply(intent(false, 496), 200);
  assert.equal(apply({ kind: 'ready', seq: seek.timeline.seq }, 300), paused);
  assert.equal(apply(tick, 100 + CUE_LIMIT.seek), paused);
  assert.equal(paused.timeline.pos, 496);
  assert.equal(paused.timeline.rate, 0);
  assert.equal(demo.nextDeadline, Infinity);
});
