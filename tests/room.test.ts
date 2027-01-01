import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CLOCK_TRUST,
  CUE_LIMIT,
  DROP_OUT_AFTER,
  LIFETIME,
  OPEN_FOR,
  PLAYER_LIMIT,
  RECONNECT_GRACE,
  START_LEAD,
  STOP_PAUSE_WINDOW,
  WAIT_LIMIT,
  WAIT_REPEAT_WINDOW,
  hostOf,
  isOver,
  mayControl,
  member,
  memberByKey,
  nextDeadline,
  openRoom,
  playbackSource,
  positionAt,
  startLead,
  step,
  viewOf,
  waitsForStart,
  type Intent,
  type Room,
} from '../packages/shared/src/index';

const MOVIE = '81234567';

/** A room playing from 40 s since t=0, with the given members joined at t=0. */
function playingRoom(...ids: string[]): Room {
  let room = openRoom(
    'ABCD2345EF',
    {
      service: 'netflix',
      mediaId: MOVIE,
      title: 'Test',
      pos: 40,
      playing: true,
      control: 'everyone',
    },
    0,
  );
  for (const id of ids) room = step(room, { kind: 'join', id, name: id, key: `key-${id}` }, 0);
  return room;
}

function intent(wish: Partial<Intent> & Pick<Intent, 'pos' | 'playing' | 'at'>): Intent {
  return { mediaId: MOVIE, rolling: false, ...wish };
}

test('the host and nine guests share ten places, including a reconnecting guest', () => {
  assert.equal(PLAYER_LIMIT, 10);
  const guests = Array.from({ length: 9 }, (_, i) => `guest-${i}`);
  const full = playingRoom('host', ...guests);
  assert.equal(hostOf(full), 'host');
  assert.equal(full.members.length, 10);
  const extra = { kind: 'join', id: 'extra', name: 'Extra', key: 'new' } as const;
  const lost = step(full, { kind: 'lost', id: 'guest-8' }, 100);
  assert.equal(step(lost, extra, 200), lost);
  const back = step(lost, { ...extra, id: 'guest-8', name: 'Returning' }, 300);
  assert.equal(back.members.length, 10);
  assert.equal(member(back, 'guest-8')?.goneSince, null);
  assert.equal(step(back, extra, 400), back);
  const expired = step(lost, { kind: 'tick' }, 100 + RECONNECT_GRACE);
  const admitted = step(expired, extra, 101 + RECONNECT_GRACE);
  assert.equal(admitted.members.length, 10);
  assert.equal(member(admitted, 'extra')?.name, 'Extra');
});

test('a late joiner sees where the line is now, counted once', () => {
  const room = playingRoom();
  assert.equal(viewOf(room, 1, 5_000).timeline.pos, 45);
  assert.equal(positionAt(viewOf(room, 1, 5_000).timeline, 8_000), 48);
  const paused = step(
    room,
    { kind: 'intent', id: 'a', intent: intent({ pos: 12, playing: false, at: 9_950 }) },
    10_000,
  );
  assert.equal(viewOf(paused, 2, 90_000).timeline.pos, 12);
});

test('a start lands on one shared instant, projected for a player already rolling', () => {
  const room = playingRoom('a');
  // Seen at 9 800 on the room clock, arriving at 10 000.
  const started = step(
    room,
    {
      kind: 'intent',
      id: 'a',
      intent: intent({ pos: 100, playing: true, rolling: true, at: 9_800 }),
    },
    10_000,
  );
  const lead = startLead(room);
  assert.equal(started.timeline.at, 10_000 + lead);
  assert.equal(started.timeline.pos, 100 + (200 + lead) / 1000);
  // Until the start, a paused player waits at the start position.
  assert.ok(waitsForStart(started.timeline, 10_000 + lead - 1));
  assert.equal(viewOf(started, 2, started.timeline.at - 1).timeline, started.timeline);
  assert.equal(positionAt(started.timeline, started.timeline.at + 2_000), started.timeline.pos + 2);
  // A remote start begins exactly where it was asked to.
  const remote = step(
    room,
    { kind: 'intent', id: 'a', intent: intent({ pos: 100, playing: true, at: 9_800 }) },
    10_000,
  );
  assert.equal(remote.timeline.pos, 100);
  // A sender clock that is far off is not trusted.
  const skewed = step(
    room,
    {
      kind: 'intent',
      id: 'a',
      intent: intent({ pos: 100, playing: true, rolling: true, at: 10_000 - CLOCK_TRUST - 1 }),
    },
    10_000,
  );
  assert.equal(skewed.timeline.pos, 100 + lead / 1000);
});

test('the start lead follows the slowest connected player', () => {
  const room = playingRoom('a', 'b');
  // Unmeasured players assume an ordinary link.
  assert.equal(startLead(room), START_LEAD.min);
  const slow = step(room, { kind: 'measure', id: 'b', roundTrip: 1_800 }, 0);
  assert.equal(startLead(slow), 1_350);
  assert.equal(
    startLead(step(slow, { kind: 'measure', id: 'a', roundTrip: 9_000 }, 0)),
    START_LEAD.max,
  );
  // A player that has gone doesn't slow anyone down.
  assert.equal(startLead(step(slow, { kind: 'lost', id: 'b' }, 0)), START_LEAD.min);
});

test('a start that needs a seek waits until everyone has seeked', () => {
  let room = step(
    playingRoom('a', 'b', 'c'),
    { kind: 'intent', id: 'a', intent: intent({ pos: 50, playing: false, at: 0 }) },
    0,
  );
  // Starting from the same spot needs no seek, so it is just scheduled.
  const plain = step(
    room,
    { kind: 'intent', id: 'b', intent: intent({ pos: 50, playing: true, at: 1_000 }) },
    1_000,
  );
  assert.equal(plain.timeline.rate, 1);
  assert.equal(plain.timeline.at, 1_000 + startLead(room));
  assert.equal(plain.cue, null);

  // A jump cues: everyone holds at the start point until they're there.
  room = step(
    room,
    { kind: 'intent', id: 'b', intent: intent({ pos: 600, playing: true, at: 1_000 }) },
    1_000,
  );
  const seq = room.timeline.seq;
  assert.equal(room.timeline.rate, 0);
  assert.equal(room.timeline.hold, true);
  assert.equal(room.timeline.pos, 600);
  assert.equal(nextDeadline(room), 1_000 + CUE_LIMIT.seek);
  room = step(room, { kind: 'ready', id: 'a', seq }, 1_400);
  // A stale ready changes nothing.
  assert.equal(step(room, { kind: 'ready', id: 'c', seq: seq - 1 }, 1_500), room);
  room = step(room, { kind: 'ready', id: 'b', seq }, 1_600);
  assert.equal(room.timeline.rate, 0);
  // The last one ready starts everyone on a shared instant from the start point.
  const started = step(room, { kind: 'ready', id: 'c', seq }, 1_800);
  assert.equal(started.timeline.rate, 1);
  assert.equal(started.timeline.pos, 600);
  assert.equal(started.timeline.at, 1_800 + startLead(started));
  assert.equal(started.timeline.by, 'b');
  assert.equal(started.cue, null);
  // A slow player can't stall the start for long, and one who leaves isn't waited for.
  assert.equal(step(room, { kind: 'tick' }, 1_000 + CUE_LIMIT.seek - 1).timeline.rate, 0);
  assert.equal(step(room, { kind: 'tick' }, 1_000 + CUE_LIMIT.seek).timeline.rate, 1);
  assert.equal(step(room, { kind: 'lost', id: 'c' }, 1_900).timeline.rate, 1);
  // A pause meanwhile wins.
  const paused = step(
    room,
    { kind: 'intent', id: 'c', intent: intent({ pos: 10, playing: false, at: 1_700 }) },
    1_700,
  );
  assert.equal(paused.cue, null);
  assert.equal(step(paused, { kind: 'tick' }, 9_000).timeline.rate, 0);
  // Pausing and playing again on the way there still waits, up to the first deadline.
  const press = (from: Room, playing: boolean, now: number) =>
    step(from, { kind: 'intent', id: 'b', intent: intent({ pos: 600, playing, at: now }) }, now);
  const again = press(press(press(room, false, 1_700), false, 1_800), true, 1_900);
  assert.equal(again.timeline.rate, 0);
  assert.deepEqual(again.cue?.ready, []);
  assert.equal(nextDeadline(again), 1_000 + CUE_LIMIT.seek);
  let there = again;
  for (const id of ['a', 'b', 'c'])
    there = step(there, { kind: 'ready', id, seq: again.timeline.seq }, 2_000);
  assert.equal(there.timeline.rate, 1);
  // Once the deadline has passed, a paused room starts right away.
  const late = press(press(room, false, 1_700), true, 1_000 + CUE_LIMIT.seek);
  assert.equal(late.timeline.rate, 1);
  assert.equal(late.cue, null);
  // A viewer alone has nobody to wait for.
  const solo = step(
    playingRoom('a'),
    { kind: 'intent', id: 'a', intent: intent({ pos: 600, playing: true, at: 0 }) },
    0,
  );
  assert.equal(solo.timeline.rate, 1);
});

test('a queued transport change applies once and only to the original acknowledged timeline', () => {
  const initial = playingRoom('a', 'b');
  const pause = intent({
    source: playbackSource(initial),
    pressId: crypto.randomUUID(),
    playing: false,
    pos: 10,
  });
  const paused = step(initial, { kind: 'intent', id: 'b', intent: pause }, 100);
  assert.equal(paused.timeline.pressId, pause.pressId);
  const play = {
    ...pause,
    playing: true,
    pressId: crypto.randomUUID(),
    afterSeq: paused.timeline.seq,
  };
  const deliver = (room: Room) => step(room, { kind: 'intent', id: 'b', intent: play }, 120);
  const started = deliver(paused);
  assert.equal(started.timeline.pressId, play.pressId);
  assert.equal(started.timeline.rate, 1);
  assert.equal(deliver(started), started);
  const restricted = step(paused, { kind: 'control', control: 'host' }, 110);
  const reopened = step(restricted, { kind: 'control', control: 'everyone' }, 115);
  assert.equal(deliver(restricted), restricted);
  assert.equal(deliver(reopened), reopened);
  const another = step(paused, { kind: 'intent', id: 'a', intent: { ...pause, pos: 12 } }, 115);
  assert.equal(deliver(another), another);
  const held = step(started, { kind: 'wait', id: 'a', wait: 'ad' }, 125);
  assert.equal(held.timeline.hold, true);
  assert.equal(held.timeline.pressId, undefined);
  assert.equal(deliver(held), held);
});

test('playback captured before a title change cannot select the old video or a third one', () => {
  const initial = playingRoom('a', 'b');
  const firstVisit = playbackSource(initial);
  const press = intent({ source: firstVisit, pos: 44, playing: false, at: 100 });
  const select = (room: Room, mediaId: string, now: number) =>
    step(
      room,
      {
        kind: 'intent',
        id: 'a',
        intent: { ...press, source: playbackSource(room), mediaId, at: now },
      },
      now,
    );
  const second = select(initial, '81234568', 200);
  assert.equal(second.timeline.mediaId, '81234568');
  for (const gesture of [press, { ...press, mediaId: '81234569' }]) {
    assert.equal(step(second, { kind: 'intent', id: 'b', intent: gesture }, 250), second);
  }
  // Reopening the same title in the very same clock tick is a distinct visit.
  const back = select(second, MOVIE, 200);
  assert.equal(back.timeline.mediaId, MOVIE);
  assert.ok(playbackSource(back).since > playbackSource(second).since);
  assert.equal(step(back, { kind: 'intent', id: 'b', intent: press }, 250), back);
  const current = { ...press, source: playbackSource(back), pos: 52 };
  const resumed = step(back, { kind: 'intent', id: 'b', intent: current }, 260);
  assert.equal(resumed.timeline.pos, 52);
  assert.deepEqual(playbackSource(resumed), current.source);
  // A queued press for a previous room must also be ignored when the same title is open.
  assert.equal(
    step(
      back,
      {
        kind: 'intent',
        id: 'b',
        intent: { ...current, source: { ...current.source, code: 'QA234DEFGH' } },
      },
      265,
    ),
    back,
  );
});

test('older clients can navigate while a pause from before the switch is ignored', () => {
  const initial = playingRoom('a', 'b');
  const select = intent({ mediaId: '81234568', pos: 18, playing: false, at: 180 });
  const switched = step(initial, { kind: 'intent', id: 'a', intent: select }, 200);
  assert.equal(switched.timeline.mediaId, '81234568');
  const oldPress = intent({ pos: 44, playing: false, at: 170 });
  assert.equal(step(switched, { kind: 'intent', id: 'b', intent: oldPress }, 250), switched);
  const returned = step(
    switched,
    { kind: 'intent', id: 'b', intent: { ...oldPress, at: 300 } },
    320,
  );
  assert.equal(returned.timeline.mediaId, MOVIE);
});

test('a media change keeps a title only when it is given', () => {
  const room = playingRoom('a');
  const same = step(
    room,
    { kind: 'intent', id: 'a', intent: intent({ pos: 1, playing: false, at: 0 }) },
    0,
  );
  assert.equal(same.timeline.title, 'Test');
  const next = step(
    room,
    {
      kind: 'intent',
      id: 'a',
      intent: intent({ mediaId: '81234568', pos: 0, playing: false, at: 0 }),
    },
    0,
  );
  assert.equal(next.timeline.title, '');
  const named = step(
    room,
    {
      kind: 'intent',
      id: 'a',
      intent: intent({ mediaId: '81234568', title: ' Episode 2 ', pos: 0, playing: false, at: 0 }),
    },
    0,
  );
  assert.equal(named.timeline.title, 'Episode 2');
  assert.equal(named.timeline.seq, room.timeline.seq + 1);
});

test('the last player leaving starts the empty countdown; leaving twice changes nothing', () => {
  const room = playingRoom('p');
  const empty = step(room, { kind: 'leave', id: 'p' }, 2_000);
  assert.equal(empty.closesAt, 2_000 + OPEN_FOR.empty);
  assert.equal(empty.members.length, 0);
  assert.equal(step(empty, { kind: 'leave', id: 'p' }, 3_000), empty);
  assert.equal(playingRoom().closesAt, OPEN_FOR.lobby);
});

test('activity never keeps a room open past its lifetime', () => {
  const late = LIFETIME - 60_000;
  const room = step(playingRoom(), { kind: 'join', id: 'p', name: 'Alex', key: 'k' }, late);
  assert.equal(room.closesAt, LIFETIME);
  const played = step(
    room,
    { kind: 'intent', id: 'p', intent: intent({ pos: 10, playing: true, at: late }) },
    late,
  );
  assert.equal(played.closesAt, LIFETIME);
});

test('a member keeps their call through a reconnect', () => {
  const call = { audio: { sessionId: 's1', trackName: 't1' }, video: null, muted: false };
  const room = step(playingRoom('p'), { kind: 'call', id: 'p', call }, 1_000);
  assert.deepEqual(viewOf(room, 1, 1_000).members[0]?.call, call);
  assert.equal(step(room, { kind: 'call', id: 'nobody', call: null }, 1_000), room);
  const back = step(
    step(room, { kind: 'lost', id: 'p' }, 2_000),
    { kind: 'join', id: 'p', name: 'p', key: 'k2' },
    3_000,
  );
  assert.deepEqual(member(back, 'p')?.call, call);
  assert.equal(member(step(back, { kind: 'call', id: 'p', call: null }, 3_000), 'p')?.call, null);
});

test('a lost player keeps their spot until the reconnect grace ends', () => {
  const room = playingRoom('p');
  const gone = step(room, { kind: 'lost', id: 'p' }, 2_000);
  assert.equal(step(gone, { kind: 'lost', id: 'p' }, 3_000), gone);
  assert.equal(nextDeadline(gone), 2_000 + DROP_OUT_AFTER);
  assert.equal(memberByKey(gone, 'key-p')?.id, 'p');
  assert.equal(step(gone, { kind: 'tick' }, 1_999 + RECONNECT_GRACE).members.length, 1);

  const back = step(gone, { kind: 'join', id: 'p', name: 'p', key: 'key-p2' }, 5_000);
  assert.equal(member(back, 'p')?.goneSince, null);
  assert.equal(member(back, 'p')?.joinedAt, 0);
  // The answer to a rejoin can be lost with the connection, so the token it
  // was made with works once more; the one before that is gone.
  assert.equal(memberByKey(back, 'key-p')?.id, 'p');
  assert.equal(memberByKey(back, 'key-p2')?.id, 'p');
  const again = step(
    back,
    { kind: 'join', id: 'p', name: 'p', key: 'key-p3', usedKey: 'key-p2' },
    6_000,
  );
  assert.equal(memberByKey(again, 'key-p'), undefined);
  assert.equal(memberByKey(again, 'key-p2')?.id, 'p');
  const retried = step(
    again,
    { kind: 'join', id: 'p', name: 'p', key: 'key-p4', usedKey: 'key-p2' },
    7_000,
  );
  assert.equal(memberByKey(retried, 'key-p2')?.id, 'p');
  assert.equal(memberByKey(retried, 'key-p3'), undefined);

  assert.equal(step(gone, { kind: 'tick' }, 2_000 + RECONNECT_GRACE).members.length, 0);
  // The view never carries keys, timers or measurements.
  assert.deepEqual(Object.keys(viewOf(back, 1, 6_000).members[0]!).toSorted(), [
    'avatar',
    'avatarColor',
    'call',
    'dropped',
    'id',
    'joinedAt',
    'name',
    'wait',
  ]);
});

test('a viewer alone is never paused for their own buffering', () => {
  const room = step(playingRoom('a'), { kind: 'wait', id: 'a', wait: 'buffering' }, 5_000);
  assert.equal(room.timeline.rate, 1);
  assert.equal(room.timeline.hold, false);
});

test('the room holds for a buffering player and starts everyone together after', () => {
  let room = playingRoom('a', 'b');
  // Playing from 40 s at t=0; b stalls at t=5 s.
  room = step(room, { kind: 'wait', id: 'b', wait: 'buffering' }, 5_000);
  assert.equal(room.timeline.rate, 0);
  assert.equal(room.timeline.pos, 45);
  assert.equal(room.timeline.hold, true);
  assert.equal(viewOf(room, 1, 5_000).members[1]?.wait, 'buffering');
  // a presses play meanwhile: still held, now at a's position.
  room = step(
    room,
    { kind: 'intent', id: 'a', intent: intent({ pos: 46, playing: true, at: 6_000 }) },
    6_000,
  );
  assert.equal(room.timeline.rate, 0);
  assert.equal(room.timeline.hold, true);
  assert.equal(room.timeline.pos, 46);
  // b is ready: everyone starts from there on a shared instant, with no seek.
  room = step(room, { kind: 'wait', id: 'b', wait: null }, 8_000);
  assert.equal(room.timeline.rate, 1);
  assert.equal(room.timeline.pos, 46);
  assert.equal(room.timeline.at, 8_000 + startLead(room));
  // A pause cancels a pending resume.
  room = step(room, { kind: 'wait', id: 'a', wait: 'ad' }, 9_000);
  room = step(
    room,
    { kind: 'intent', id: 'b', intent: intent({ pos: 45, playing: false, at: 9_500 }) },
    9_500,
  );
  assert.equal(step(room, { kind: 'wait', id: 'a', wait: null }, 10_000).timeline.rate, 0);
  // A player who loses their connection can't hold the room.
  const held = step(
    step(room, { kind: 'wait', id: 'a', wait: 'ad' }, 11_000),
    { kind: 'intent', id: 'b', intent: intent({ pos: 45, playing: true, at: 11_000 }) },
    11_000,
  );
  assert.equal(held.timeline.hold, true);
  assert.equal(step(held, { kind: 'lost', id: 'a' }, 12_000).timeline.rate, 1);
});

for (const reason of ['ad', 'buffering'] as const) {
  test(`a new or returning second player holds at the start of the solo viewer's ${reason}`, () => {
    for (const reclaim of [false, true]) {
      let room = reclaim ? playingRoom('a', 'b') : playingRoom('a');
      if (reclaim) room = step(room, { kind: 'lost', id: 'b' }, 500);
      room = step(room, { kind: 'wait', id: 'a', wait: reason }, 1_000);
      if (reclaim) assert.equal(room.timeline.hold, true, 'sync still sees the reconnecting peer');
      else assert.equal(room.timeline.rate, 1, 'a solo wait never stops its own player');
      room = step(room, { kind: 'join', id: 'b', name: 'B', key: 'key-b' }, 8_000);
      assert.equal(room.timeline.hold, true);
      assert.equal(room.timeline.rate, 0);
      assert.equal(room.timeline.pos, 41, 'time spent waiting is not watched content');
      assert.equal(room.timeline.by, 'a');
      assert.equal(member(room, 'a')?.waitSince, 1_000);
      assert.equal(room.members.length, 2);
      const cleared = step(room, { kind: 'wait', id: 'a', wait: null }, 8_200);
      assert.equal(cleared.timeline.rate, 1);
      assert.equal(cleared.timeline.pos, 41);
      assert.equal(cleared.timeline.at, 8_200 + startLead(cleared));
      const left = step(room, { kind: 'leave', id: 'a' }, 8_200);
      assert.equal(left.timeline.hold, false);
      assert.equal(left.timeline.rate, 1);
    }
  });
}

test('a join never activates a timed-out, disconnected or deliberately paused solo wait', () => {
  const join = { kind: 'join', id: 'b', name: 'B', key: 'key-b' } as const;
  const waiting = step(playingRoom('a'), { kind: 'wait', id: 'a', wait: 'buffering' }, 1000);
  const timedOut = step(waiting, join, 1000 + WAIT_LIMIT.buffering);
  assert.equal(timedOut.timeline.hold, false);
  assert.equal(member(timedOut, 'a')?.wait, null);
  assert.equal(member(timedOut, 'a')?.waitSpent, true);
  const offline = step(step(waiting, { kind: 'lost', id: 'a' }, 2000), join, 3000);
  assert.equal(offline.timeline.hold, false);
  const paused = step(
    waiting,
    { kind: 'intent', id: 'a', intent: intent({ pos: 75, playing: false, at: 2000 }) },
    2000,
  );
  const joined = step(paused, join, 3000);
  assert.equal(joined.timeline.hold, false);
  assert.equal(joined.timeline.pos, 75);
  assert.equal(step(joined, { kind: 'wait', id: 'a', wait: null }, 4000).timeline.rate, 0);
});

test('a later explicit seek wins over the old solo wait position when a guest arrives', () => {
  const waiting = step(playingRoom('a'), { kind: 'wait', id: 'a', wait: 'ad' }, 1000);
  const sought = step(
    waiting,
    { kind: 'intent', id: 'a', intent: intent({ pos: 85, playing: true, at: 3000 }) },
    3000,
  );
  const joined = step(sought, { kind: 'join', id: 'b', name: 'B', key: 'key-b' }, 6000);
  assert.equal(joined.timeline.hold, true);
  assert.equal(joined.timeline.pos, 85);
});

test('recovery just before or after a dropout preserves the movie position and explicit seeks', () => {
  for (const beforeLoss of [true, false]) {
    for (const seek of [true, false]) {
      let room = playingRoom('a', 'b');
      const ad = { kind: 'wait', id: 'a', wait: 'ad' } as const;
      if (beforeLoss) room = step(room, ad, 1_000);
      room = step(room, { kind: 'lost', id: 'b' }, 2_000);
      if (!beforeLoss) room = step(room, ad, 3_000);
      room = step(room, { kind: 'wait', id: 'a', wait: 'buffering' }, 4_000);
      if (seek)
        room = step(
          room,
          { kind: 'intent', id: 'a', intent: intent({ pos: 85, playing: true, at: 5_000 }) },
          5_000,
        );
      const pos = seek ? 85 : beforeLoss ? 41 : 43;
      const dropout = 2_000 + DROP_OUT_AFTER;
      // A decoder recovering one millisecond before the dropout still follows
      // the group clock. It must not seek past the ad or undo a viewer's seek.
      const clear = dropout - 1;
      const resumed = step(room, { kind: 'wait', id: 'a', wait: null }, clear);
      assert.equal(viewOf(resumed, 1, clear).timeline.pos, pos);
      assert.equal(resumed.timeline.rate, 1);
      assert.equal(resumed.timeline.at, clear + startLead(resumed));
      assert.equal(step(resumed, { kind: 'tick' }, dropout).timeline.pos, pos);

      room = step(room, { kind: 'tick' }, dropout);
      assert.equal(room.timeline.hold, true);
      assert.equal(room.timeline.pos, pos);
      room = step(room, { kind: 'join', id: 'b', name: 'B', key: 'back' }, dropout + 500);
      assert.equal(room.timeline.hold, true);
      room = step(room, { kind: 'wait', id: 'a', wait: null }, dropout + 1_000);
      assert.equal(room.timeline.rate, 1);
      assert.equal(room.timeline.pos, pos);
    }
  }
});

test('a dropout at the wait deadline cannot skip content, even on a late alarm', () => {
  const held = step(playingRoom('a', 'b'), { kind: 'wait', id: 'a', wait: 'buffering' }, 0);
  const expiry = WAIT_LIMIT.buffering;
  const tick = { kind: 'tick' } as const;
  for (const dropout of [expiry - 1, expiry, expiry + 1]) {
    const lost = step(held, { kind: 'lost', id: 'b' }, dropout - DROP_OUT_AFTER);
    const first = step(lost, tick, Math.min(dropout, expiry));
    const timely = step(first, tick, Math.max(dropout, expiry));
    const late = step(lost, tick, Math.max(dropout, expiry));
    // An earlier expiry schedules a start, but the dropout catches it before playback.
    assert.equal(first.timeline.hold, dropout <= expiry);
    assert.equal(late.timeline.hold, true);
    assert.equal(timely.timeline.hold, true);
    assert.equal(late.timeline.pos, timely.timeline.pos);
    assert.equal(late.timeline.pos, 40);
  }
});

test('a hold that catches a scheduled start keeps its start point', () => {
  let room = playingRoom('a', 'b');
  room = step(
    room,
    { kind: 'intent', id: 'a', intent: intent({ pos: 100, playing: true, at: 0 }) },
    0,
  );
  const startAt = room.timeline.at;
  room = step(room, { kind: 'wait', id: 'b', wait: 'buffering' }, startAt - 10);
  assert.equal(room.timeline.pos, 100);
});

for (const wait of ['buffering', 'ad'] as const) {
  test(`a ${wait} wait is released by the room after its limit`, () => {
    let room = step(playingRoom('a', 'b'), { kind: 'wait', id: 'b', wait }, 2_000);
    const deadline = 2_000 + WAIT_LIMIT[wait];
    assert.equal(nextDeadline(room), deadline);
    // Survives storage.
    room = structuredClone(room);
    assert.equal(step(room, { kind: 'tick' }, deadline - 1).timeline.rate, 0);
    room = step(room, { kind: 'tick' }, deadline);
    assert.equal(room.timeline.rate, 1);
    assert.equal(room.timeline.hold, false);
    assert.equal(nextDeadline(room), room.closesAt);
    // The same stalled player can't hold again until it recovers.
    assert.equal(step(room, { kind: 'wait', id: 'b', wait }, deadline + 1), room);
    room = step(room, { kind: 'wait', id: 'b', wait: null }, deadline + 2);
    room = step(room, { kind: 'wait', id: 'b', wait }, deadline + 3);
    assert.equal(room.timeline.rate, 0);
  });
}

test('a drop-out holds the last one watching until someone is back; two or more keep playing', () => {
  let room = playingRoom('a', 'b');
  room = step(room, { kind: 'lost', id: 'b' }, 5_000);
  assert.equal(room.timeline.rate, 1);
  assert.equal(step(room, { kind: 'tick' }, 5_000 + DROP_OUT_AFTER - 1), room);
  // Still gone after the blip window: the other person pauses.
  const held = step(room, { kind: 'tick' }, 5_000 + DROP_OUT_AFTER);
  assert.equal(held.timeline.rate, 0);
  assert.equal(held.timeline.pos, 40 + (5_000 + DROP_OUT_AFTER) / 1000);
  assert.equal(held.timeline.hold, true);
  assert.equal(viewOf(held, 1, 16_000).members[1]?.dropped, true);
  assert.equal(nextDeadline(held), 5_000 + RECONNECT_GRACE);
  // Back: everyone starts together.
  const back = step(held, { kind: 'join', id: 'b', name: 'b', key: 'k' }, 20_000);
  assert.equal(back.timeline.rate, 1);
  assert.equal(back.timeline.at, 20_000 + startLead(back));
  // Never back: once their spot expires the room stays paused, as an ordinary
  // pause nobody is waiting on, so the video never starts by itself.
  const gone = step(held, { kind: 'tick' }, 5_000 + RECONNECT_GRACE);
  assert.equal(member(gone, 'b'), undefined);
  assert.equal(gone.timeline.rate, 0);
  assert.equal(gone.timeline.hold, false);
  assert.equal(gone.timeline.by, null);
  assert.equal(gone.timeline.pos, held.timeline.pos);
  // Someone new joining isn't the person the room waits for: still paused.
  const newcomer = step(held, { kind: 'join', id: 'c', name: 'c', key: 'k' }, 20_000);
  assert.equal(newcomer.timeline.rate, 0);
  assert.equal(newcomer.timeline.hold, false);
  assert.equal(
    step(newcomer, { kind: 'join', id: 'b', name: 'b', key: 'k' }, 21_000).timeline.rate,
    0,
  );
  // A lone viewer is never held by their own drop-out.
  const solo = step(
    step(playingRoom('a'), { kind: 'lost', id: 'a' }, 1_000),
    { kind: 'tick' },
    1_000 + DROP_OUT_AFTER,
  );
  assert.equal(solo.timeline.rate, 1);
  // Three or more keep playing and only show it.
  const trio = step(
    step(playingRoom('a', 'b', 'c'), { kind: 'lost', id: 'b' }, 5_000),
    { kind: 'tick' },
    5_000 + DROP_OUT_AFTER,
  );
  assert.equal(trio.timeline.rate, 1);
  assert.equal(member(trio, 'b')?.dropped, true);
  // Once a second drops out too, the last one watching pauses.
  const lastOne = step(
    step(trio, { kind: 'lost', id: 'c' }, 16_000),
    { kind: 'tick' },
    16_000 + DROP_OUT_AFTER,
  );
  assert.equal(lastOne.timeline.rate, 0);
  assert.equal(lastOne.timeline.hold, true);
  // One coming back is company again.
  const company = step(lastOne, { kind: 'join', id: 'c', name: 'c', key: 'k' }, 30_000);
  assert.equal(company.timeline.rate, 1);
});

test('a pause the stream stopped right after is undone without a word in chat', () => {
  let room = playingRoom('a', 'b');
  room = step(
    room,
    { kind: 'intent', id: 'b', intent: intent({ pos: 50, playing: false, at: 10_000 }) },
    10_000,
  );
  const undone = step(room, { kind: 'stopped', id: 'b' }, 10_000 + STOP_PAUSE_WINDOW);
  assert.equal(undone.timeline.rate, 1);
  assert.equal(undone.timeline.pos, 50);
  assert.equal(undone.timeline.by, null);
  // Too late, or someone else's pause: it stands.
  assert.equal(step(room, { kind: 'stopped', id: 'b' }, 10_001 + STOP_PAUSE_WINDOW), room);
  assert.equal(step(room, { kind: 'stopped', id: 'a' }, 10_500), room);
});

test('host-only control belongs to the earliest member and passes on', () => {
  let room = openRoom(
    'ABCD2345EF',
    { service: 'netflix', mediaId: MOVIE, title: '', pos: 0, playing: false, control: 'host' },
    0,
  );
  room = step(room, { kind: 'join', id: 'a', name: 'Alex', key: 'ka' }, 0);
  room = step(room, { kind: 'join', id: 'b', name: 'Sam', key: 'kb' }, 10);
  assert.equal(hostOf(room), 'a');
  assert.ok(mayControl(room, 'a'));
  assert.ok(!mayControl(room, 'b'));
  // A reconnect keeps the host's place.
  room = step(room, { kind: 'join', id: 'a', name: 'Alex', key: 'ka2' }, 50);
  assert.equal(hostOf(room), 'a');
  room = step(room, { kind: 'leave', id: 'a' }, 60);
  assert.equal(viewOf(room, 1, 60).hostId, 'b');
  room = step(room, { kind: 'join', id: 'c', name: 'Kai', key: 'kc' }, 70);
  assert.ok(!mayControl(room, 'c'));
  assert.ok(mayControl(step(room, { kind: 'control', control: 'everyone' }, 70), 'c'));
});

test('a host who drops out hands control on until they are back', () => {
  let room = openRoom(
    'ABCD2345EF',
    { service: 'netflix', mediaId: MOVIE, title: '', pos: 0, playing: false, control: 'host' },
    0,
  );
  for (const id of ['a', 'b', 'c']) room = step(room, { kind: 'join', id, name: id, key: id }, 0);
  room = step(room, { kind: 'lost', id: 'a' }, 1_000);
  // A blip keeps the host in control.
  assert.equal(hostOf(room), 'a');
  room = step(room, { kind: 'tick' }, 1_000 + DROP_OUT_AFTER);
  assert.equal(hostOf(room), 'b');
  assert.ok(mayControl(room, 'b'));
  room = step(room, { kind: 'join', id: 'a', name: 'a', key: 'a2' }, 20_000);
  assert.equal(hostOf(room), 'a');
});

test('a new episode gets longer to load before a cued start', () => {
  const room = step(
    playingRoom('a', 'b'),
    {
      kind: 'intent',
      id: 'a',
      intent: intent({ mediaId: '81234568', pos: 0, playing: true, at: 0 }),
    },
    0,
  );
  assert.equal(room.cue?.until, CUE_LIMIT.media);
  // A ready from someone not connected doesn't count.
  const stray = step(room, { kind: 'ready', id: 'nobody', seq: room.timeline.seq }, 10);
  assert.equal(stray, room);
});

test('continuing past an ad plays on, and only its viewer catches up', () => {
  const waiting = step(
    playingRoom('host', 'guest'),
    { kind: 'wait', id: 'guest', wait: 'ad' },
    5_000,
  );
  const { seq } = waiting.timeline;
  const on = step(waiting, { kind: 'continue', id: 'host', seq }, 30_000);
  assert.deepEqual([on.timeline.rate, on.timeline.hold, on.timeline.pos], [1, false, 45]);
  assert.equal(viewOf(on, 1, 30_000).members[1]?.behind, true);
  // The same break cannot hold again; the next one can.
  assert.equal(step(on, { kind: 'wait', id: 'guest', wait: 'ad' }, 31_000), on);
  const over = step(on, { kind: 'wait', id: 'guest', wait: null }, 40_000);
  const later = step(over, { kind: 'wait', id: 'guest', wait: 'ad' }, 90_000);
  assert.equal(later.timeline.hold, true);
  // A press meant for the first break arrives too late for the second.
  assert.equal(step(later, { kind: 'continue', id: 'host', seq }, 90_100), later);
});

for (const release of ['continue', 'limit'] as const) {
  const released = (now: number) => {
    const room = step(playingRoom('a', 'b', 'c'), { kind: 'wait', id: 'b', wait: 'ad' }, 0);
    return release === 'limit'
      ? step(room, { kind: 'tick' }, now)
      : step(room, { kind: 'continue', id: 'a', seq: room.timeline.seq }, now);
  };

  test(`a reconnect cannot hold the room again for the same ad after its ${release}`, () => {
    const at = WAIT_LIMIT.ad;
    const rejoin = { kind: 'join', id: 'b', name: 'b', key: 'next' } as const;
    const ad = { kind: 'wait', id: 'b', wait: 'ad' } as const;
    const clear = { kind: 'wait', id: 'b', wait: null } as const;

    // Two drops in a row, the second before the ad was repeated, and a rejoin
    // that reaches the room before the old connection is known to be lost.
    let room = step(released(at), { kind: 'lost', id: 'b' }, at + 1_000);
    room = step(room, rejoin, at + 9_000);
    room = step(room, { kind: 'lost', id: 'b' }, at + 9_500);
    for (const back of [step(room, rejoin, at + 15_000), step(released(at), rejoin, at + 15_000)]) {
      const repeated = step(back, ad, at + 15_100);
      assert.equal(repeated.timeline.rate, 1);
      assert.equal(viewOf(repeated, 1, at + 15_100).members[1]?.behind, true);
      assert.equal(step(repeated, ad, at + 40_000), repeated);
      // The next ad holds as usual.
      const next = step(step(repeated, clear, at + 50_000), ad, at + 51_000);
      assert.equal(next.timeline.hold, true);
      // The ad can also end while offline. A later one is a new wait, and the
      // viewer isn't shown as behind in the meantime.
      assert.equal(viewOf(back, 1, at + 15_000).members[1]?.behind, undefined);
      assert.equal(step(back, ad, at + 15_000 + WAIT_REPEAT_WINDOW).timeline.hold, true);
      assert.equal(step(step(back, clear, at + 15_100), ad, at + 15_200).timeline.hold, true);
    }
  });
}

test('an ad that was not given up on holds again after a reconnect', () => {
  let room = step(playingRoom('a', 'b', 'c'), { kind: 'wait', id: 'b', wait: 'ad' }, 1_000);
  room = step(room, { kind: 'lost', id: 'b' }, 2_000);
  room = step(room, { kind: 'join', id: 'b', name: 'b', key: 'next' }, 3_000);
  assert.equal(step(room, { kind: 'wait', id: 'b', wait: 'ad' }, 3_100).timeline.hold, true);
});

test('continuing past ads keeps waiting for a viewer who is still buffering', () => {
  let room = step(playingRoom('a', 'b', 'c'), { kind: 'wait', id: 'b', wait: 'ad' }, 1_000);
  room = step(room, { kind: 'wait', id: 'c', wait: 'buffering' }, 2_000);
  room = step(room, { kind: 'continue', id: 'a', seq: room.timeline.seq }, 3_000);
  assert.equal(room.timeline.hold, true);
  assert.deepEqual(
    room.members.map((each) => each.wait),
    [null, null, 'buffering'],
  );
  room = step(room, { kind: 'wait', id: 'c', wait: null }, 4_000);
  assert.equal(room.timeline.rate, 1);
});

test('only someone who controls playback can continue past an ad', () => {
  let room = step(playingRoom('host', 'guest'), { kind: 'control', control: 'host' }, 0);
  room = step(room, { kind: 'wait', id: 'guest', wait: 'ad' }, 1_000);
  const { seq } = room.timeline;
  assert.equal(step(room, { kind: 'continue', id: 'guest', seq }, 2_000), room);
  assert.equal(step(room, { kind: 'continue', id: 'host', seq }, 2_000).timeline.rate, 1);
});

test('each wait reason is limited from when that reason began', () => {
  let room = playingRoom('a', 'b');
  room = step(room, { kind: 'wait', id: 'b', wait: 'buffering' }, 1_000);
  room = step(room, { kind: 'wait', id: 'b', wait: 'ad' }, 15_000);
  assert.equal(member(room, 'b')?.waitSince, 15_000);
  assert.equal(nextDeadline(room), 15_000 + WAIT_LIMIT.ad);
});

test('small round-trip changes are not stored', () => {
  let room = playingRoom('a');
  room = step(room, { kind: 'measure', id: 'a', roundTrip: 100 }, 0);
  assert.equal(member(room, 'a')?.roundTrip, 100);
  assert.equal(step(room, { kind: 'measure', id: 'a', roundTrip: 110 }, 0), room);
  assert.equal(
    member(step(room, { kind: 'measure', id: 'a', roundTrip: 160 }, 0), 'a')?.roundTrip,
    160,
  );
});

test('names are tidied and never blank', () => {
  const room = step(playingRoom(), { kind: 'join', id: 'a', name: '  \u0007 ', key: 'k' }, 0);
  assert.equal(member(room, 'a')?.name, 'Guest');
});

test('repeating the same call state or profile changes nothing, so nothing is stored', () => {
  const call = {
    audio: { sessionId: 's1', trackName: 'mic' },
    video: null,
    muted: false,
  };
  const inCall = step(playingRoom('p'), { kind: 'call', id: 'p', call }, 1_000);
  const again = { ...call, audio: { ...call.audio } };
  assert.equal(step(inCall, { kind: 'call', id: 'p', call: again }, 2_000), inCall);
  assert.notEqual(
    step(inCall, { kind: 'call', id: 'p', call: { ...call, muted: true } }, 2_000),
    inCall,
  );

  const named = step(inCall, { kind: 'profile', id: 'p', name: 'Sam', avatar: 'fox' }, 3_000);
  assert.equal(
    step(named, { kind: 'profile', id: 'p', name: ' Sam ', avatar: 'fox' }, 4_000),
    named,
  );
  const colored = step(
    named,
    { kind: 'profile', id: 'p', name: 'Sam', avatar: 'fox', avatarColor: '#f7d58a' },
    5_000,
  );
  assert.equal(member(colored, 'p')?.avatarColor, '#f7d58a');
  assert.equal(
    step(colored, { kind: 'profile', id: 'p', name: 'Sam', avatar: 'fox' }, 6_000),
    colored,
  );
  assert.equal(
    step(colored, { kind: 'profile', id: 'nobody', name: 'X', avatar: null }, 6_000),
    colored,
  );
});

test('someone leaving can leave a lone watcher with a dropped friend, who is then held', () => {
  let room = playingRoom('a', 'b', 'c');
  room = step(room, { kind: 'lost', id: 'c' }, 1_000);
  room = step(room, { kind: 'tick' }, 1_000 + DROP_OUT_AFTER);
  // Two still watch, so the room plays on.
  assert.equal(room.timeline.rate, 1);
  room = step(room, { kind: 'leave', id: 'b' }, 20_000);
  assert.equal(room.timeline.rate, 0);
  assert.equal(room.timeline.hold, true);
  assert.equal(room.timeline.by, 'c');
});

test('a newcomer never starts a room that is paused for someone who dropped out', () => {
  // b drops out on a; a presses play into the hold, so the hold is a's by name.
  let room = playingRoom('a', 'b');
  room = step(room, { kind: 'lost', id: 'b' }, 1_000);
  room = step(room, { kind: 'tick' }, 1_000 + DROP_OUT_AFTER);
  assert.equal(room.timeline.hold, true);
  room = step(
    room,
    {
      kind: 'intent',
      id: 'a',
      intent: {
        mediaId: MOVIE,
        pos: room.timeline.pos,
        playing: true,
        rolling: false,
        at: 12_000,
      },
    },
    12_000,
  );
  assert.equal(room.timeline.rate, 0);
  assert.equal(room.timeline.hold, true);
  const joined = step(room, { kind: 'join', id: 'c', name: 'c', key: 'key-c' }, 13_000);
  assert.equal(joined.timeline.rate, 0);
  assert.equal(joined.timeline.hold, false);
  // The one who dropped out coming back does resume it.
  const back = step(room, { kind: 'join', id: 'b', name: 'b', key: 'key-b2' }, 13_000);
  assert.equal(back.timeline.rate, 1);
});

test('a hold left over from a waiting player who then lost their connection is not released by a newcomer', () => {
  let room = playingRoom('a', 'b', 'c');
  room = step(room, { kind: 'lost', id: 'c' }, 1_000);
  room = step(room, { kind: 'tick' }, 1_000 + DROP_OUT_AFTER);
  assert.equal(room.timeline.rate, 1);
  room = step(room, { kind: 'wait', id: 'b', wait: 'ad' }, 12_000);
  assert.equal(room.timeline.hold, true);
  room = step(room, { kind: 'lost', id: 'b' }, 13_000);
  // a is now the only one watching and c is dropped out: still held.
  assert.equal(room.timeline.rate, 0);
  const joined = step(room, { kind: 'join', id: 'd', name: 'd', key: 'key-d' }, 14_000);
  assert.equal(joined.timeline.rate, 0);
  assert.equal(joined.timeline.hold, false);
});

test('when the one waited for never comes back the room stays paused, whoever pressed play meanwhile', () => {
  let room = playingRoom('a', 'b');
  room = step(room, { kind: 'lost', id: 'b' }, 1_000);
  room = step(room, { kind: 'tick' }, 1_000 + DROP_OUT_AFTER);
  room = step(
    room,
    {
      kind: 'intent',
      id: 'a',
      intent: {
        mediaId: MOVIE,
        pos: room.timeline.pos,
        playing: true,
        rolling: false,
        at: 12_000,
      },
    },
    12_000,
  );
  room = step(room, { kind: 'tick' }, 1_000 + RECONNECT_GRACE);
  assert.equal(room.members.length, 1);
  assert.equal(room.timeline.rate, 0);
  assert.equal(room.timeline.hold, false);
});

for (const wait of ['ad', 'buffering'] as const) {
  test(`a newcomer cannot release a dropout hold through the lone viewer's ${wait} wait`, () => {
    let room = playingRoom('a', 'c');
    room = step(room, { kind: 'lost', id: 'c' }, 0);
    room = step(room, { kind: 'tick' }, DROP_OUT_AFTER);
    room = step(room, { kind: 'wait', id: 'a', wait }, 11_000);
    const guest = { kind: 'join', id: 'd', name: 'D', key: 'key-d' } as const;
    const clear = { kind: 'wait', id: 'a', wait: null } as const;
    const before = step(step(room, clear, 11_999), guest, 12_000);
    const after = step(step(room, guest, 12_000), clear, 12_001);
    for (const paused of [before, after]) {
      assert.equal(paused.timeline.rate, 0);
      assert.equal(paused.timeline.hold, false);
      assert.equal(paused.timeline.pos, room.timeline.pos);
    }
    const back = step(room, { ...guest, id: 'c' }, 12_000);
    assert.equal(back.timeline.hold, true);
    assert.equal(step(back, clear, 12_001).timeline.rate, 1);
  });
}

test('a seek cannot restart a lone viewer when a dropout ends without a return', () => {
  let room = playingRoom('a', 'b', 'c');
  room = step(room, { kind: 'lost', id: 'c' }, 0);
  room = step(room, { kind: 'tick' }, DROP_OUT_AFTER);
  const at = RECONNECT_GRACE - 1_000;
  const play = {
    kind: 'intent',
    id: 'a',
    intent: intent({ pos: 600, playing: true, at }),
  } as const;
  const seeking = step(room, play, at);
  const seq = seeking.timeline.seq;
  const lone = step(seeking, { kind: 'leave', id: 'b' }, at + 100);
  const guest = { kind: 'join', id: 'd', name: 'D', key: 'key-d' } as const;
  // Joining an ordinary seek still waits for the players, as does a real return.
  assert.equal(step(seeking, guest, at + 200).cue?.seq, seq);
  const returned = step(lone, { ...guest, id: 'c' }, at + 200);
  assert.equal(step(returned, { kind: 'tick' }, at + CUE_LIMIT.seek).timeline.rate, 1);

  for (const change of [guest, { kind: 'tick' } as const]) {
    // Whether the decoder reports ready just before or after losing the
    // dropout hold, the remaining viewer must still press Play.
    const when = change.kind === 'join' ? at + 200 : RECONNECT_GRACE;
    const ready = { kind: 'ready', id: 'a', seq } as const;
    const before = step(step(lone, ready, when - 1), change, when);
    const after = step(step(lone, change, when), ready, when + 1);
    for (const paused of [before, after]) {
      assert.equal(step(paused, { kind: 'tick' }, at + CUE_LIMIT.seek).timeline.rate, 0);
      assert.equal(paused.cue, null);
      assert.equal(paused.timeline.hold, false);
      assert.equal(paused.timeline.pos, 600);
    }
    const resumed = step(after, play, when + 2);
    if (change.kind === 'join') assert.equal(resumed.cue?.until, at + CUE_LIMIT.seek);
    else assert.equal(resumed.timeline.rate, 1);
  }
});

test('an alarm that misses both dropout deadlines still pauses a lone viewer', () => {
  for (const wait of [null, 'buffering', 'ad'] as const) {
    let room = playingRoom('a', 'b');
    if (wait) room = step(room, { kind: 'wait', id: 'b', wait }, 500);
    const lost = step(room, { kind: 'lost', id: 'a' }, 1_000);
    const at = 1_000 + RECONNECT_GRACE;
    const expired = step(lost, { kind: 'tick' }, at);
    assert.equal(expired.members.length, 1);
    assert.equal(expired.timeline.rate, 0);
    assert.equal(expired.timeline.hold, false);
    const cleared = step(expired, { kind: 'wait', id: 'b', wait: null }, at + 1);
    assert.equal(cleared.timeline.rate, 0);
    const guest = step(cleared, { kind: 'join', id: 'c', name: 'C', key: 'key-c' }, at + 2);
    assert.equal(guest.timeline.rate, 0);
  }

  const group = step(playingRoom('a', 'b', 'c'), { kind: 'lost', id: 'a' }, 0);
  assert.equal(step(group, { kind: 'tick' }, RECONNECT_GRACE).timeline.rate, 1);
});

test('a late alarm respects the ordering of overlapping reconnect windows', () => {
  for (const gap of [-1, 0, 1]) {
    // If b dropped before a expired, their return still releases the hold.
    // Otherwise a's expiry already turned it into a deliberate pause.
    const lostAt = RECONNECT_GRACE - DROP_OUT_AFTER + gap;
    const at = RECONNECT_GRACE + 2;
    let room = step(playingRoom('a', 'b', 'c'), { kind: 'lost', id: 'a' }, 0);
    room = step(room, { kind: 'tick' }, DROP_OUT_AFTER);
    room = step(room, { kind: 'lost', id: 'b' }, lostAt);
    const after = step(room, { kind: 'tick' }, at);
    assert.equal(after.timeline.hold, gap <= 0);
    assert.equal(after.timeline.rate, 0);
    const back = step(after, { kind: 'join', id: 'b', name: 'B', key: 'back' }, at + 1);
    assert.equal(back.timeline.rate, gap <= 0 ? 1 : 0);
  }
});

test('a held room does not start playing to nobody when the last watcher leaves', () => {
  let room = playingRoom('a', 'b');
  room = step(room, { kind: 'lost', id: 'b' }, 1_000);
  room = step(room, { kind: 'tick' }, 1_000 + DROP_OUT_AFTER);
  assert.equal(room.timeline.hold, true);
  room = step(room, { kind: 'leave', id: 'a' }, 12_000);
  assert.equal(room.timeline.rate, 0);
  // b comes back to where everyone stopped, and it resumes for them.
  const back = step(room, { kind: 'join', id: 'b', name: 'b', key: 'key-b2' }, 20_000);
  assert.equal(back.timeline.rate, 1);
  // A newcomer instead finds it paused, and is now the one waiting for b.
  const fresh = step(room, { kind: 'join', id: 'c', name: 'c', key: 'key-c' }, 20_000);
  assert.equal(fresh.timeline.rate, 0);
});

test('a jump pressed while the room waits for an ad still cues the others there', () => {
  let room = playingRoom('a', 'b', 'c');
  room = step(room, { kind: 'wait', id: 'b', wait: 'ad' }, 1_000);
  room = step(
    room,
    {
      kind: 'intent',
      id: 'a',
      intent: {
        mediaId: MOVIE,
        pos: 600,
        playing: true,
        rolling: false,
        at: 2_000,
      },
    },
    2_000,
  );
  assert.equal(room.timeline.rate, 0);
  assert.ok(room.cue);
  // The ad ends before c has got there: the room keeps waiting for the cue.
  room = step(room, { kind: 'wait', id: 'b', wait: null }, 2_500);
  assert.equal(room.timeline.rate, 0);
  for (const id of ['a', 'b', 'c'])
    room = step(room, { kind: 'ready', id, seq: room.timeline.seq }, 3_000);
  assert.equal(room.timeline.rate, 1);
  assert.equal(room.timeline.pos, 600);
});

test('a cue that ends while someone still watches an ad leaves the room held for them', () => {
  let room = playingRoom('a', 'b');
  room = step(room, { kind: 'wait', id: 'b', wait: 'ad' }, 1_000);
  room = step(
    room,
    {
      kind: 'intent',
      id: 'a',
      intent: {
        mediaId: MOVIE,
        pos: 600,
        playing: true,
        rolling: false,
        at: 2_000,
      },
    },
    2_000,
  );
  room = step(room, { kind: 'tick' }, 2_000 + CUE_LIMIT.seek);
  assert.equal(room.cue, null);
  assert.equal(room.timeline.rate, 0);
  assert.equal(room.timeline.hold, true);
  room = step(room, { kind: 'wait', id: 'b', wait: null }, 9_000);
  assert.equal(room.timeline.rate, 1);
});

test('a room people are connected to stays open past its idle time, but not past its lifetime', () => {
  const room = playingRoom('a');
  const idleEnd = room.closesAt;
  assert.equal(isOver(room, idleEnd - 1), false);
  assert.equal(isOver(room, idleEnd), false);
  const kept = step(room, { kind: 'tick' }, idleEnd);
  assert.equal(kept.closesAt, Math.min(idleEnd + OPEN_FOR.idle, LIFETIME));
  assert.equal(isOver(kept, LIFETIME), true);
  // With its only viewer disconnected, the idle time ends it.
  const gone = step(room, { kind: 'lost', id: 'a' }, idleEnd - 1_000);
  assert.equal(isOver(gone, idleEnd), true);
});

test('a player the room stopped waiting for is shown as behind until it recovers', () => {
  let room = playingRoom('a', 'b');
  room = step(room, { kind: 'wait', id: 'b', wait: 'buffering' }, 1_000);
  assert.equal(viewOf(room, 1, 1_000).members[1]?.behind, undefined);
  room = step(room, { kind: 'tick' }, 1_000 + WAIT_LIMIT.buffering);
  assert.equal(room.timeline.rate, 1);
  assert.equal(viewOf(room, 1, 30_000).members[1]?.behind, true);
  room = step(room, { kind: 'wait', id: 'b', wait: null }, 31_000);
  assert.equal(viewOf(room, 1, 31_000).members[1]?.behind, undefined);
});

for (const wait of ['ad', 'buffering'] as const) {
  test(`a stopped stream cannot override an active ${wait} wait`, () => {
    let room = playingRoom('a', 'b');
    room = step(
      room,
      { kind: 'intent', id: 'b', intent: intent({ pos: 50, playing: false, at: 10_000 }) },
      10_000,
    );
    room = step(room, { kind: 'wait', id: 'a', wait }, 10_100);
    room = step(room, { kind: 'stopped', id: 'b' }, 10_200);
    assert.equal(room.timeline.rate, 0);
    assert.equal(room.timeline.hold, true);
    assert.equal(room.timeline.by, null);
    const resumed = step(room, { kind: 'wait', id: 'a', wait: null }, 10_300);
    assert.equal(resumed.timeline.rate, 1);
    assert.equal(resumed.timeline.pos, 50);
    assert.equal(resumed.timeline.at, 10_300 + startLead(room));
  });
}

for (const first of ['ad', 'buffering'] as const) {
  test(`a guest joining after a solo ${first} switches reason misses no content`, () => {
    const second = first === 'ad' ? 'buffering' : 'ad';
    let room = playingRoom('a');
    room = step(room, { kind: 'wait', id: 'a', wait: first }, 1_000);
    room = step(room, { kind: 'wait', id: 'a', wait: second }, 8_000);
    room = step(room, { kind: 'join', id: 'b', name: 'B', key: 'key-b' }, 9_000);
    assert.equal(room.timeline.pos, 41);
    assert.equal(room.timeline.hold, true);
    assert.equal(member(room, 'a')?.waitSince, 8_000);
    const deadline = 8_000 + WAIT_LIMIT[second];
    assert.equal(step(room, { kind: 'tick' }, deadline - 1).timeline.hold, true);
    const resumed = step(room, { kind: 'tick' }, deadline);
    assert.equal(resumed.timeline.rate, 1);
    assert.equal(resumed.timeline.pos, 41);
  });
}
