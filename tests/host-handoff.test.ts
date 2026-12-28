import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DROP_OUT_AFTER,
  RECONNECT_GRACE,
  hostOf,
  mayControl,
  openRoom,
  step,
  type Room,
} from '../packages/shared/src/index';
import { checkSequences } from './helpers/sequences';

function join(room: Room, id: string, now: number) {
  return step(room, { kind: 'join', id, name: id, key: id + now }, now);
}

for (const control of ['host', 'everyone'] as const) {
  test(`a queued press needs uninterrupted control across handoffs (${control})`, async () => {
    const setup = { service: 'netflix', mediaId: '1', title: '', pos: 0, playing: true } as const;
    let initial = openRoom('QA234DEFGH', { ...setup, control }, 0);
    for (const id of ['A', 'B', 'C']) initial = join(initial, id, 0);
    initial = step(initial, { kind: 'lost', id: 'A' }, 0);
    initial = step(initial, { kind: 'tick' }, DROP_OUT_AFTER);
    const pause = {
      mediaId: '1',
      pos: 10,
      playing: false,
      rolling: false,
      at: DROP_OUT_AFTER,
      pressId: 'pause',
    };
    initial = step(initial, { kind: 'intent', id: 'B', intent: pause }, DROP_OUT_AFTER);
    const play = { ...pause, playing: true, pressId: 'play', afterSeq: initial.timeline.seq };

    // A holds the first seat until leaving or expiry. B queues play on the
    // acknowledgement of pause while filling in as host.
    const advance = {
      beforeDrop: DROP_OUT_AFTER - 1,
      beforeExpiry: RECONNECT_GRACE - DROP_OUT_AFTER - 1,
      '1ms': 1,
    };
    const events = ['join', 'lose', 'leave', 'beforeDrop', 'beforeExpiry', '1ms'] as const;
    await checkSequences(events, 4, (trace) => {
      let now = DROP_OUT_AFTER;
      let room = initial;
      let firstSeat = true;
      let offlineAt: number | null = 0;
      let uninterrupted = true;
      for (const event of trace) {
        if (event === 'join') {
          room = join(room, 'A', now);
          offlineAt = null;
        } else if (event === 'lose') {
          room = step(room, { kind: 'lost', id: 'A' }, now);
          offlineAt ??= now;
        } else if (event === 'leave') {
          room = step(room, { kind: 'leave', id: 'A' }, now);
          firstSeat = false;
        } else {
          now += advance[event];
          room = step(room, { kind: 'tick' }, now);
          if (offlineAt !== null && now - offlineAt >= RECONNECT_GRACE) firstSeat = false;
        }

        const host: string =
          firstSeat && (offlineAt === null || now - offlineAt < DROP_OUT_AFTER) ? 'A' : 'B';
        const allowed = control === 'everyone' || host === 'B';
        uninterrupted &&= allowed;
        assert.equal(hostOf(room), host, 'first eligible member is host');
        assert.equal(mayControl(room, 'B'), allowed, 'current playback permission');
        assert.equal(room.timeline.seq, play.afterSeq, 'handoff preserves playback revision');
        // Probe every prefix without changing the room for the next event.
        const sent = step(room, { kind: 'intent', id: 'B', intent: play }, now);
        if (uninterrupted) assert.equal(sent.timeline.rate, 1, 'valid queued play starts playback');
        else assert.ok(sent === room, 'stale queued play must be ignored');
      }
    });
  });
}
