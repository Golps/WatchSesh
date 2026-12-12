import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CLOCK_TRUST,
  CUE_LIMIT,
  DROP_OUT_AFTER,
  PLAYER_LIMIT,
  RECONNECT_GRACE,
  START_LEAD,
  WAIT_LIMIT,
  clampPosition,
  hostOf,
  mayControl,
  member,
  memberByKey,
  nextDeadline,
  openRoom,
  playbackSource,
  positionAt,
  step,
  viewOf,
  type RoomInput,
} from '../packages/shared/src/index';

function playing(count: number) {
  let room = openRoom(
    'QA234DEFGH',
    {
      service: 'netflix',
      mediaId: '81234567',
      title: 'Movie',
      pos: 40,
      playing: true,
      control: 'everyone',
    },
    0,
  );
  for (let i = 0; i < count; i++) {
    const id = String(i);
    room = step(room, { kind: 'join', id, name: id, key: id }, 0);
  }
  return room;
}

test('an existing dropout holds the last viewer when a second connection goes down', () => {
  let room = step(playing(3), { kind: 'lost', id: '0' }, 0);
  room = step(room, { kind: 'tick' }, DROP_OUT_AFTER);
  assert.equal(room.timeline.rate, 1);
  const now = DROP_OUT_AFTER + 500;
  room = step(room, { kind: 'lost', id: '1' }, now);
  assert.equal(room.timeline.hold, true);
  assert.equal(room.timeline.by, '0');
  assert.equal(room.timeline.pos, 40 + now / 1000);
  const back = step(room, { kind: 'join', id: '1', name: '1', key: 'again' }, now + 100);
  assert.equal(back.timeline.rate, 1);
  assert.equal(back.timeline.pos, room.timeline.pos);
});

test('the first viewer back after a group outage waits for company', () => {
  let room = playing(2);
  for (const id of ['0', '1']) room = step(room, { kind: 'lost', id }, 0);
  room = step(room, { kind: 'tick' }, DROP_OUT_AFTER);
  const back = step(room, { kind: 'join', id: '0', name: '0', key: 'again' }, DROP_OUT_AFTER + 1);
  assert.equal(back.timeline.hold, true);
  assert.equal(back.timeline.by, '1');
  assert.equal(step(back, { kind: 'tick' }, RECONNECT_GRACE).timeline.rate, 0);
});

// A seed always produces the same event order, independent of wall time or other tests.
function run(seed: number) {
  let state = seed;
  function random(limit: number) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state / 2 ** 32) * limit);
  }
  const pick = <T>(choices: readonly T[]) => choices[random(choices.length)]!;
  let room = playing(10);
  assert.equal(room.members.length, 10);
  let now = 0;
  let pausedAt: number | null = null;
  let index = 0;
  let last: RoomInput | undefined;

  function send(input: RoomInput) {
    last = input;
    const before = room;
    room = step(before, input, now);
    const line = room.timeline;
    assert.ok(line.seq >= before.timeline.seq);
    if (line.seq === before.timeline.seq) {
      assert.equal(line.rate, before.timeline.rate);
      assert.equal(line.pos, before.timeline.pos);
      assert.equal(line.at, before.timeline.at);
    }
    if (input.kind === 'intent') {
      assert.equal(line.seq, before.timeline.seq + 1);
      const wish = input.intent;
      pausedAt = wish.playing ? null : wish.pos;
      if (wish.playing) {
        assert.ok(line.hold || line.rate === 1);
        if (line.rate === 1) assert.ok(line.at >= now + START_LEAD.min);
        const observed = now - wish.at <= CLOCK_TRUST ? wish.at : now;
        const elapsed = wish.rolling ? (line.at - observed) / 1000 : 0;
        assert.equal(line.pos, clampPosition(wish.pos + elapsed));
      }
    }
    if (pausedAt !== null) {
      assert.equal(line.rate, 0, 'a deliberate pause was undone');
      assert.equal(line.pos, pausedAt);
      assert.equal(line.hold, false);
    }
    if (input.kind === 'join' && input.usedKey) {
      assert.equal(memberByKey(room, input.usedKey)?.id, input.id);
      assert.equal(memberByKey(room, input.key)?.id, input.id);
      assert.equal(member(room, input.id)?.goneSince, null);
      assert.equal(room.members.length, before.members.length);
    }
    const live = room.members.filter((m) => m.goneSince === null);
    assert.ok(room.members.length <= PLAYER_LIMIT);
    assert.equal(new Set(room.members.map((m) => m.id)).size, room.members.length);
    assert.ok(nextDeadline(room) > now, 'overdue alarm');
    const first = room.members.find((m) => !m.dropped);
    for (const m of room.members) {
      if (m.goneSince !== null) {
        assert.ok(now - m.goneSince < RECONNECT_GRACE);
        assert.equal(m.dropped, now - m.goneSince >= DROP_OUT_AFTER);
        assert.equal(m.wait, null);
      } else {
        assert.equal(mayControl(room, m.id), room.control === 'everyone' || m === first);
      }
      if (m.wait) {
        assert.ok(m.waitSince !== null && now - m.waitSince < WAIT_LIMIT[m.wait]);
        assert.equal(m.waitSpent, false);
      }
    }
    if (room.cue) {
      assert.equal(room.cue.seq, line.seq);
      assert.ok(room.cue.until > now && room.cue.until <= now + CUE_LIMIT.media);
    }
    const blocked =
      room.cue !== null ||
      (live.length > 1 && live.some((m) => m.wait !== null)) ||
      (live.length === 1 && room.members.some((m) => m.dropped));
    if (blocked) assert.equal(line.rate, 0, 'running through a hold');
    if (line.hold && live.length) assert.ok(blocked, 'held without a reason');
    if (line.hold) assert.equal(line.rate, 0);
    assert.ok(line.pos >= 0 && Number.isFinite(line.pos));
    assert.ok(line.at <= now + START_LEAD.max);
  }

  // Process alarms at their own timestamp, including ones scheduled by a prior alarm.
  function advance(ms: number) {
    const end = now + ms;
    while (nextDeadline(room) <= end) {
      now = nextDeadline(room);
      send({ kind: 'tick' });
    }
    now = end;
  }

  try {
    for (; index < 320; index++) {
      advance(pick([0, 1, 16, 100, 225, 900, 2_999, 4_000, 10_000, 20_000]));
      const live = room.members.filter((m) => m.goneSince === null);
      const away = room.members.filter((m) => m.goneSince !== null);
      const actor = live.length ? pick(live) : undefined;
      const op = random(16);
      if (!actor || op === 0 || op === 1) {
        const returning = away.length ? pick(away) : undefined;
        const id = returning?.id ?? 'new-' + index;
        send({
          kind: 'join',
          id,
          name: id,
          key: 'key-' + index,
          ...(returning ? { usedKey: returning.key } : {}),
        });
      } else if (op < 5) {
        send({ kind: 'wait', id: actor.id, wait: pick(['ad', 'buffering', null] as const) });
      } else if (op === 5 || op === 6) {
        send({ kind: 'lost', id: actor.id });
      } else if (op === 7) {
        send({ kind: 'measure', id: actor.id, roundTrip: random(3_000) });
      } else if (op === 8) {
        const stale = random(3) === 0;
        const before = room;
        send({ kind: 'ready', id: actor.id, seq: room.timeline.seq - Number(stale) });
        if (stale) assert.equal(room, before);
      } else if (op === 9) {
        send({ kind: 'control', control: room.control === 'host' ? 'everyone' : 'host' });
      } else if (op === 10 && live.length > 1) {
        // A burst of losses exercises the transition from a full room to one watcher.
        for (const other of live) {
          if (other !== actor) send({ kind: 'lost', id: other.id });
        }
      } else {
        const id = room.control === 'host' ? hostOf(room) : actor.id;
        if (!id || !live.some((m) => m.id === id)) continue;
        assert.ok(mayControl(room, id));
        const pos = op === 11 ? positionAt(room.timeline, now) : random(6_000);
        send({
          kind: 'intent',
          id,
          intent: {
            mediaId: op === 12 ? String(80000000 + index) : room.timeline.mediaId,
            source: playbackSource(room),
            pos,
            playing: op !== 13,
            rolling: op === 14,
            at: now - pick([0, 100, CLOCK_TRUST, CLOCK_TRUST + 1]),
          },
        });
      }
    }

    // No further input. Even if nobody reports ready, every temporary hold must settle.
    if (room.members.every((m) => m.goneSince !== null))
      send({ kind: 'join', id: room.members[0]?.id ?? 'last', name: 'last', key: 'last' });
    advance(Math.max(RECONNECT_GRACE, WAIT_LIMIT.ad, WAIT_LIMIT.buffering, CUE_LIMIT.media));
    const settled = room;
    assert.equal(settled.cue, null);
    assert.equal(settled.timeline.hold, false);
    assert.ok(settled.members.every((m) => m.wait === null && m.goneSince === null));
    // Fill vacant seats again and cue one last seek. No ready signals arrive.
    for (let i = room.members.length; i < 10; i++) {
      const id = 'final-' + i;
      send({ kind: 'join', id, name: id, key: id });
    }
    const pos = Math.floor(positionAt(room.timeline, now)) + 60;
    send({
      kind: 'intent',
      id: hostOf(room)!,
      intent: { mediaId: room.timeline.mediaId, pos, playing: true, rolling: false, at: now },
    });
    assert.equal(room.cue?.until, now + CUE_LIMIT.seek);
    advance(CUE_LIMIT.seek + START_LEAD.max);
    assert.equal(room.timeline.rate, 1);
    assert.equal(room.timeline.pos, pos);
    // Clients receiving their final snapshot at staggered times agree at the same room time.
    const target = now + 5_000;
    for (const [i] of room.members.entries()) {
      const view = viewOf(room, index, now + i * 100);
      assert.equal(view.members.length, 10);
      assert.equal(positionAt(view.timeline, target), positionAt(room.timeline, target));
    }
  } catch (cause) {
    const replay = `WATCHSESH_ROOM_SEED=${seed} pnpm exec tsx --test tests/playback-stress.test.ts`;
    throw new Error(`${replay} at event ${index}, ${now}ms, ${JSON.stringify(last)}`, { cause });
  }
}

test('ten viewers converge across playback changes, clock skew, waits and reconnects', () => {
  const requested = process.env['WATCHSESH_ROOM_SEED'];
  const start = Number(requested ?? 1);
  const count = Number(process.env['WATCHSESH_ROOM_SEEDS'] ?? (requested ? 1 : 24));
  assert.ok(Number.isSafeInteger(start) && Number.isSafeInteger(count) && count > 0);
  for (let i = 0; i < count; i++) run(start + i);
});
