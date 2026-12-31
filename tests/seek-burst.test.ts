import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import type { Timeline } from '../packages/shared/src/index';
import type { Follow } from '../apps/extension/src/messaging';
import {
  PlayerSync,
  type SyncHooks,
  type VideoState,
} from '../apps/extension/src/player/player-sync';

type Intent = Parameters<SyncHooks['intent']>[0];

/** One viewer's player, told what the room says and asked what the viewer did. */
function viewer(t: TestContext, start: Partial<Timeline>) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 0 });
  const video: VideoState = {
    currentTime: start.pos ?? 10,
    paused: false,
    muted: false,
    volume: 1,
  };
  const did: string[] = [];
  const intents: Intent[] = [];
  const sync = new PlayerSync(
    () => video,
    {
      play: () => {
        did.push('play');
        video.paused = false;
      },
      pause: () => {
        did.push('pause');
        video.paused = true;
      },
      seek: (pos) => {
        did.push(`seek ${pos}`);
        video.currentTime = pos;
      },
      setRate: () => undefined,
    },
    { intent: (intent) => intents.push(intent), ready: (seq) => did.push(`ready ${seq}`) },
    () => false,
    () => true,
  );
  let line: Timeline = {
    seq: 1,
    mediaId: 'aqz-KE-bpKQ',
    title: '',
    pos: 10,
    at: 0,
    rate: 1,
    hold: false,
    by: null,
    ...start,
  };
  const hear = (change: Partial<Timeline> = {}, more: Partial<Follow> = {}) => {
    const { pressId: _, ...rest } = line;
    line = { ...rest, seq: line.seq + 1, at: Date.now(), ...change };
    sync.follow({ line, offset: 0, mayControl: true, alone: false, ...more });
    sync.tick();
  };
  sync.follow({ line, offset: 0, mayControl: true, alone: false });
  did.length = 0;
  return {
    video,
    sync,
    did,
    intents,
    hear,
    wait: (ms: number) => {
      t.mock.timers.tick(ms);
      if (!video.paused) video.currentTime += ms / 1000;
      sync.tick();
    },
    /** A tap on the service's skip key, which lands at once. */
    skipTo: (pos: number, gesture = true) => {
      if (gesture) sync.userSeeking();
      video.currentTime = pos;
      sync.noticed('seeked');
      return intents.at(-1)!;
    },
  };
}

test('answers to earlier skips never take the player back from the newest one', (t) => {
  const me = viewer(t, { pos: 10, rate: 1 });
  const first = me.skipTo(20);
  me.wait(100);
  const second = me.skipTo(30);
  // The first skip's cue and its start both arrive before the second is answered.
  me.hear({ pos: 20, rate: 0, hold: true, pressId: first.pressId });
  me.hear({ pos: 20, rate: 1, at: Date.now() + 250 });
  me.wait(250);
  assert.deepEqual(me.did, []);
  assert.equal(me.video.paused, false);
  // Its own answer lines it up with everyone else.
  me.hear({ pos: 30.3, rate: 0, hold: true, pressId: second.pressId });
  assert.deepEqual(me.did, ['pause', 'ready 4']);
  assert.equal(me.intents.length, 2);
});

test('a skip replaced by a later change follows that change at once', (t) => {
  const me = viewer(t, { pos: 10, rate: 1 });
  const skip = me.skipTo(20);
  // A friend paused in the same moment, so the skip's own answer never reached this tab.
  me.hear({ pos: 20, rate: 0 }, { declinedPressId: skip.pressId! });
  assert.equal(me.video.paused, true);
  assert.equal(me.video.currentTime, 20);
});

test('a skip the room never answers stops holding the player back', (t) => {
  const me = viewer(t, { pos: 10, rate: 1 });
  me.skipTo(100);
  me.hear({ pos: 11, rate: 0 });
  me.wait(2_900);
  assert.deepEqual(me.did, []);
  me.wait(200);
  assert.equal(me.video.paused, true);
  assert.equal(me.video.currentTime, 11);
});

test('a rejected or unanswered scrub restores the same paused room position', (t) => {
  for (const result of ['revoked', 'declined', 'unanswered']) {
    t.mock.timers.reset();
    const me = viewer(t, { pos: 10, rate: 0 });
    me.hear({ pos: 30 });
    me.sync.noticed('seeked');
    assert.deepEqual(me.did, ['seek 30']);

    // The guest moved after aligning. A refusal or a reconnect can return
    // exactly the same timeline, including its sequence number.
    const skip = me.skipTo(70, result !== 'declined');
    if (result === 'unanswered') me.wait(3_100);
    else {
      const refusal =
        result === 'revoked' ? { mayControl: false } : { declinedPressId: skip.pressId! };
      me.hear({ seq: 2 }, refusal);
    }
    assert.equal(me.video.currentTime, 30, result);
    me.sync.noticed('seeked');
    me.wait(500);
    assert.deepEqual(me.did, ['seek 30', 'seek 30']);
    assert.equal(me.intents.length, 1);
    me.sync.stop();
  }
});

test('losing control or changing title ends the wait for a skip', (t) => {
  for (const change of ['control', 'title'] as const) {
    t.mock.timers.reset();
    const me = viewer(t, { pos: 10, rate: 1 });
    me.skipTo(100);
    if (change === 'control') me.hear({ pos: 11, rate: 0 }, { mayControl: false });
    else me.hear({ pos: 11, rate: 0, mediaSince: 50 });
    assert.equal(me.video.currentTime, 11, change);
    assert.equal(me.video.paused, true, change);
  }
});

test('skipping again while the room lines up keeps the film playing', (t) => {
  const me = viewer(t, { pos: 20, rate: 0, hold: true });
  assert.equal(me.video.paused, true);
  // By key, then as a dragged seek bar reports its further stops: without a new gesture.
  assert.equal(me.skipTo(30).playing, true);
  assert.equal(me.skipTo(40).playing, true);
  assert.equal(me.skipTo(50, false).playing, true);
  // Once answered, the bar can still be moving while the room waits for everyone.
  me.hear({ pos: 50, rate: 0, hold: true, pressId: me.intents.at(-1)!.pressId });
  assert.equal(me.skipTo(60, false).playing, true);
});

test('skipping never undoes a pause the room has not heard about', (t) => {
  const me = viewer(t, { pos: 10, rate: 1 });
  me.video.paused = true;
  me.sync.noticed('pause');
  assert.equal(me.intents.at(-1)!.playing, false);
  // A held key repeats before the player has landed the first skip.
  me.sync.userSeeking();
  me.sync.userSeeking();
  assert.equal(me.skipTo(40).playing, false);
});

test('a pause or play pressed right after a skip still counts', (t) => {
  const playing = viewer(t, { pos: 10, rate: 1 });
  playing.skipTo(20);
  const skip = playing.skipTo(30);
  // A stale cue says "paused"; the player here is still running until its viewer stops it.
  playing.hear({ pos: 20, rate: 0, hold: true });
  playing.video.paused = true;
  playing.sync.noticed('pause');
  assert.equal(playing.intents.length, 3);
  assert.equal(playing.intents.at(-1)!.playing, false);
  assert.notEqual(playing.intents.at(-1)!.pressId, skip.pressId);

  t.mock.timers.reset();
  const paused = viewer(t, { pos: 10, rate: 0 });
  paused.skipTo(20);
  paused.video.paused = false;
  paused.sync.noticed('play');
  assert.equal(paused.intents.length, 2);
  assert.equal(paused.intents.at(-1)!.playing, true);
});

test('the last stop of a dragged seek bar is the one the room gets', (t) => {
  const me = viewer(t, { pos: 10, rate: 1 });
  me.skipTo(100);
  me.wait(50);
  me.skipTo(120, false);
  // The first stop is answered while the bar moves back near it.
  me.hear({ pos: 100, rate: 0, hold: true, pressId: me.intents[0]!.pressId });
  me.wait(50);
  me.skipTo(101, false);
  assert.equal(me.intents.at(-1)!.pos, 101);
  assert.deepEqual(me.did, []);
});
