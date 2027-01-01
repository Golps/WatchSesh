import assert from 'node:assert/strict';
import { playbackSeeds } from './helpers/playback-seeds';
import test, { type TestContext } from 'node:test';
import {
  DROP_OUT_AFTER,
  RECONNECT_GRACE,
  WAIT_LIMIT,
  openRoom,
  positionAt,
  step,
  viewOf,
  type Room,
  type RoomInput,
  type Timeline,
} from '../packages/shared/src/index';
import { initialQuality, stepQuality } from '../apps/extension/src/call/quality';
import { dockWidthFor } from '../apps/extension/src/overlay/netflix-layout';
import { adContinuation, playbackStatus } from '../apps/extension/src/overlay/playback-status';
import {
  cadmiumRequests,
  carryOut,
  pickSession,
} from '../apps/extension/src/player/netflix-cadmium';
import { classifyStreamStop } from '../apps/extension/src/player/netflix-stops';
import {
  nudgeRate,
  PlayerSync,
  SEEK_SEC,
  type PlayerControls,
  type SyncHooks,
  type VideoState,
} from '../apps/extension/src/player/player-sync';
import { isSeekGesture, isSeekInput } from '../apps/extension/src/player/seek-gesture';
import { videoElementControls } from '../apps/extension/src/player/video-element';
import { checkWait, loadingShow, notWaiting, watchWaits } from '../apps/extension/src/player/waits';
import { RoomClock } from '../apps/extension/src/sesh/clock';
import { describeRoomChange, describeStreamStop } from '../apps/extension/src/sesh/room-activity';
import { clockTime, showTitle } from '../apps/extension/src/utils/media-title';

const MOVIE = '81234567';

function line(change: Partial<Timeline>): Timeline {
  return {
    seq: 1,
    mediaId: MOVIE,
    title: '',
    pos: 0,
    at: 0,
    rate: 0,
    hold: false,
    by: null,
    ...change,
  };
}

type Call =
  | { kind: 'play' | 'pause' }
  | { kind: 'seek'; sec: number }
  | { kind: 'rate'; rate: number }
  | { kind: 'intent'; pos: number; playing: boolean; rolling: boolean }
  | { kind: 'ready'; seq: number };

const mockedClock = new WeakSet<TestContext>();

/** A player that does what it's told at once, and records every call. */
function fakePlayer(t: TestContext, start: Partial<VideoState> = {}, landsOff = 0) {
  if (!mockedClock.has(t)) t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 0 });
  mockedClock.add(t);
  const video: VideoState = {
    currentTime: 0,
    paused: true,
    muted: false,
    volume: 1,
    ...start,
  };
  const calls: Call[] = [];
  const intents: Parameters<SyncHooks['intent']>[0][] = [];
  let hidden = false;
  let gesture = true;
  const controls: PlayerControls = {
    play: () => {
      calls.push({ kind: 'play' });
      video.paused = false;
    },
    pause: () => {
      calls.push({ kind: 'pause' });
      video.paused = true;
    },
    seek: (sec) => {
      calls.push({ kind: 'seek', sec });
      // Like Netflix, a seek may land on a keyframe near the target.
      video.currentTime = sec + landsOff;
    },
    setRate: (rate) => calls.push({ kind: 'rate', rate }),
  };
  const hooks: SyncHooks = {
    intent: (wish) => {
      intents.push(wish);
      const { pos, playing, rolling } = wish;
      calls.push({ kind: 'intent', pos, playing, rolling });
    },
    ready: (seq) => calls.push({ kind: 'ready', seq }),
  };
  const sync = new PlayerSync(
    () => video,
    controls,
    hooks,
    () => hidden,
    () => gesture,
  );
  return {
    video,
    sync,
    calls,
    intents,
    hide: () => (hidden = true),
    gesture: (active: boolean) => (gesture = active),
    follow: (next: Timeline, extra: { mayControl?: boolean; alone?: boolean } = {}) =>
      sync.follow({ line: next, offset: 0, mayControl: true, alone: false, ...extra }),
    advance: (ms: number) => {
      t.mock.timers.tick(ms);
      if (!video.paused) video.currentTime += ms / 1000;
    },
    taken: () => calls.splice(0),
  };
}

test('speed nudging starts past a small drift, eases off, and leaves big drifts to a seek', () => {
  assert.equal(nudgeRate(0.05, false), 1);
  assert.equal(nudgeRate(0.05, true), 0.975);
  assert.equal(nudgeRate(0.01, true), 1);
  assert.equal(nudgeRate(0.2, false), 0.9);
  assert.equal(nudgeRate(-0.2, false), 1.1);
  // Never more than 10% off normal speed.
  assert.equal(nudgeRate(1, false), 0.9);
  assert.equal(nudgeRate(SEEK_SEC + 0.1, false), 1);
});

test("sync's own play and seek are not mistaken for the viewer's", (t) => {
  const player = fakePlayer(t);
  player.follow(line({ pos: 30, rate: 1, at: 0 }));
  assert.deepEqual(player.taken(), [{ kind: 'seek', sec: 30.8 }]);
  player.sync.noticed('seeked');
  assert.deepEqual(player.taken(), [{ kind: 'play' }]);
  player.sync.noticed('play');
  assert.deepEqual(player.taken(), []);
});

test('a visible viewer joining a running group aligns buffered movie time once in either direction', (t) => {
  const buffered = { length: 1, start: () => 0, end: () => 40 };
  for (const gap of [-1.4, 1.4]) {
    const player = fakePlayer(t, { currentTime: 15 + gap, paused: false, buffered });
    player.follow(line({ pos: 15, rate: 1 }));
    assert.deepEqual(player.taken(), [{ kind: 'seek', sec: 15 }]);
    player.sync.noticed('seeked');
    player.video.currentTime = 15 + gap;
    player.sync.tick();
    assert.deepEqual(player.taken(), [{ kind: 'rate', rate: gap < 0 ? 1.1 : 0.9 }]);
    player.sync.stop();
  }
});

test('a solo host first aligns when a peer joins; hidden or unbuffered players avoid an admission seek', (t) => {
  const buffered = { length: 1, start: () => 0, end: () => 40 };
  const playing = line({ pos: 15, rate: 1 });
  const host = fakePlayer(t, { currentTime: 14, paused: false, buffered });
  host.follow(playing, { alone: true });
  assert.deepEqual(host.taken(), []);
  host.follow(playing, { alone: false });
  assert.deepEqual(host.taken(), [{ kind: 'seek', sec: 15 }]);
  host.sync.stop();
  const hidden = fakePlayer(t, { currentTime: 14, paused: false, buffered });
  hidden.hide();
  hidden.follow(playing);
  assert.equal(
    hidden.taken().some((c) => c.kind === 'seek'),
    false,
  );
  hidden.sync.stop();
  const unbuffered = fakePlayer(t, {
    currentTime: 14,
    paused: false,
    buffered: { ...buffered, end: () => 14.5 },
  });
  unbuffered.follow(playing);
  assert.deepEqual(unbuffered.taken(), [{ kind: 'rate', rate: 1.1 }]);
  unbuffered.sync.stop();
});

test('joining a playing room seeks buffered footage without overshoot and starts at seek completion', (t) => {
  const player = fakePlayer(t, { buffered: { length: 1, start: () => 5, end: () => 45 } });
  player.follow(line({ pos: 30, rate: 1 }));
  assert.deepEqual(player.taken(), [{ kind: 'seek', sec: 30 }]);
  player.sync.noticed('seeked');
  assert.deepEqual(player.taken(), [{ kind: 'play' }]);
});

test('a service starting its own player after a join never starts the room', (t) => {
  // Joining a paused room: Netflix's autoplay kicks in once its player loads.
  const player = fakePlayer(t, { currentTime: 30 });
  player.gesture(false);
  player.follow(line({ pos: 30 }));
  player.taken();
  player.advance(2_000);
  player.video.paused = false;
  player.sync.noticed('play');
  assert.deepEqual(player.taken(), [{ kind: 'pause' }]);
  // The viewer's own click in that window is theirs to make.
  player.gesture(true);
  player.video.paused = false;
  player.sync.noticed('play');
  assert.deepEqual(player.taken(), [{ kind: 'intent', pos: 30, playing: true, rolling: true }]);

  // Long after loading, a play without a gesture (media keys, picture in picture) counts.
  const after = fakePlayer(t, { currentTime: 30 });
  after.gesture(false);
  after.follow(line({ pos: 30 }));
  after.advance(60_000);
  after.taken();
  after.video.paused = false;
  after.sync.noticed('play');
  assert.deepEqual(after.taken(), [{ kind: 'intent', pos: 30, playing: true, rolling: true }]);
});

test('a viewer can pause after starting slightly before the shared start', (t) => {
  for (const queuedPause of [false, true]) {
    const player = fakePlayer(t, { currentTime: 8, paused: false });
    const start = Date.now() + 250;
    player.follow(line({ pos: 10, at: start, rate: 1 }), { alone: true });
    assert.deepEqual(player.taken(), [{ kind: 'pause' }, { kind: 'seek', sec: 10 }]);
    if (!queuedPause) player.sync.noticed('pause');
    player.sync.noticed('seeked');
    t.mock.timers.tick(200);
    player.video.paused = false;
    if (queuedPause) player.sync.noticed('pause'); // The decoder has already resumed.
    player.sync.noticed('play');
    player.advance(400);
    assert.deepEqual(player.taken(), [], 'the decoder was already playing at the shared start');
    player.video.paused = true;
    player.sync.noticed('pause');
    assert.deepEqual(player.taken(), [
      { kind: 'intent', pos: player.video.currentTime, playing: false, rolling: false },
    ]);
    player.sync.stop();
  }
});

test('a queued native event cannot publish the opposite state after control changes', (t) => {
  const player = fakePlayer(t, { paused: false });
  const held = line({ hold: true });
  player.follow(held, { mayControl: false });
  assert.equal(player.taken()[0]?.kind, 'pause');
  player.follow(held, { mayControl: true });
  player.video.paused = false;
  player.sync.noticed('pause');
  assert.deepEqual(player.taken(), []);
  player.sync.stop();
});

test('a delayed native play command cannot restart a room that has since been held', (t) => {
  const player = fakePlayer(t);
  player.follow(line({ rate: 1 }), { mayControl: false });
  assert.deepEqual(player.taken(), [{ kind: 'play' }]);
  player.video.paused = true; // The asynchronous service has not acted on play yet.
  player.follow(line({ seq: 2, hold: true }), { mayControl: true });
  player.taken();
  player.sync.noticed('play'); // An obsolete callback while the decoder is still paused.
  player.video.paused = false;
  player.sync.noticed('play'); // The original command finally took effect.
  player.sync.tick();
  assert.deepEqual(player.taken(), [{ kind: 'pause' }]);
  player.sync.stop();
});

test('retrying pause still consumes an earlier play event and lets the viewer restart', (t) => {
  const player = fakePlayer(t);
  player.gesture(false);
  player.follow(line({}));
  player.advance(10_000);
  player.follow(line({ seq: 2, rate: 1, at: Date.now() }));
  player.advance(25);
  player.follow(line({ seq: 3, pos: player.video.currentTime }));
  player.video.paused = false; // The service has received pause but hasn't applied it yet.
  player.advance(25);
  player.sync.tick();
  player.video.paused = false;
  assert.deepEqual(player.taken(), [{ kind: 'play' }, { kind: 'pause' }, { kind: 'pause' }]);

  player.sync.noticed('play'); // Delayed acknowledgement of the original command.
  player.video.paused = true;
  player.sync.noticed('pause');
  assert.deepEqual(player.taken(), []);

  player.gesture(true);
  player.video.paused = false;
  player.sync.noticed('play');
  assert.deepEqual(player.taken(), [
    { kind: 'intent', pos: player.video.currentTime, playing: true, rolling: true },
  ]);
  player.sync.stop();
});

test('rapid play and pause keep the latest press across delayed room acknowledgements', (t) => {
  for (const opening of [true, false]) {
    const player = fakePlayer(t, { currentTime: 10, paused: !opening });
    const initial = line({ pos: 10, rate: opening ? 1 : 0 });
    player.follow(initial);
    const press = (playing: boolean) => {
      player.video.paused = !playing;
      player.sync.noticed(playing ? 'play' : 'pause');
    };
    press(!opening);
    press(opening);
    assert.equal(player.intents.length, 1, 'only the first command is on the wire');
    const acknowledgement = line({
      ...initial,
      seq: 2,
      rate: opening ? 0 : 1,
      pressId: player.intents[0]?.pressId,
    });
    player.follow(acknowledgement);
    assert.deepEqual(
      player.intents.map(({ playing }) => playing),
      [!opening, opening],
    );
    assert.equal(player.intents[1]?.afterSeq, 2);
    player.follow(acknowledgement); // A repeat cannot send the second press twice.
    player.follow(line({ ...initial, seq: 3, pressId: player.intents[1]?.pressId }));
    player.follow(acknowledgement); // Nor can its late delivery reverse the newer result.
    assert.equal(player.intents.length, 2);
    assert.equal(player.video.paused, !opening);
    player.sync.stop();
  }
});

test('a superseded press is discarded if control, title, hold or acknowledgement changes', (t) => {
  for (const interruption of ['authority', 'title', 'hold', 'peer', 'legacy', 'third press']) {
    const player = fakePlayer(t, { currentTime: 10, paused: false });
    const initial = line({ pos: 10, rate: 1 });
    player.follow(initial);
    player.video.paused = true;
    player.sync.noticed('pause');
    player.video.paused = false;
    player.sync.noticed('play');
    const accepted = line({ ...initial, seq: 2, rate: 0, pressId: player.intents[0]?.pressId });
    if (interruption === 'authority') {
      player.follow(initial, { mayControl: false });
    } else if (interruption === 'title') {
      player.follow(line({ ...accepted, mediaId: '81234568', mediaSince: 1 }));
    } else if (interruption === 'hold') {
      player.follow(line({ ...accepted, hold: true }));
    } else if (interruption === 'peer' || interruption === 'legacy') {
      player.follow(
        line({ ...accepted, pressId: interruption === 'peer' ? crypto.randomUUID() : undefined }),
      );
    } else {
      player.video.paused = true;
      player.sync.noticed('pause'); // The third press supersedes the queued play.
    }
    player.follow(accepted);
    assert.equal(player.intents.length, 1, interruption);
    player.sync.stop();
  }
});

test("the viewer's pause becomes an intent; in a host-only sesh it snaps back", (t) => {
  const player = fakePlayer(t, { currentTime: 10, paused: false });
  player.follow(line({ pos: 10, rate: 1 }));
  player.taken();
  player.video.paused = true;
  player.sync.noticed('pause');
  assert.deepEqual(player.taken(), [{ kind: 'intent', pos: 10, playing: false, rolling: false }]);

  const guest = fakePlayer(t, { currentTime: 10, paused: false });
  guest.follow(line({ pos: 10, rate: 1 }), { mayControl: false });
  guest.taken();
  guest.advance(1_000);
  guest.video.paused = true;
  guest.sync.noticed('pause');
  assert.deepEqual(guest.taken(), [{ kind: 'play' }]);
});

test('a jump the viewer makes is published; one sync made is not', (t) => {
  const player = fakePlayer(t, { currentTime: 10, paused: false });
  player.follow(line({ pos: 10, rate: 1 }));
  player.video.currentTime = 600;
  player.sync.noticed('seeked');
  assert.deepEqual(player.taken(), [{ kind: 'intent', pos: 600, playing: true, rolling: true }]);
  // Until the room answers, sync leaves the player alone.
  player.sync.tick();
  assert.deepEqual(player.taken(), []);
});

test('the browser pausing a silent hidden tab is never a pause for everyone', (t) => {
  const player = fakePlayer(t, { currentTime: 10, paused: false, muted: true });
  player.follow(line({ pos: 10, rate: 1 }));
  player.hide();
  player.video.paused = true;
  player.sync.noticed('pause');
  player.sync.tick();
  assert.deepEqual(player.taken(), []);
});

test('a cued start: seek, report ready once, then start on the shared instant', (t) => {
  const player = fakePlayer(t, { currentTime: 10 });
  player.follow(line({ seq: 4, pos: 300, hold: true, by: 'a' }));
  assert.deepEqual(player.taken(), [{ kind: 'seek', sec: 300 }]);
  player.sync.noticed('seeked');
  player.sync.tick();
  player.sync.tick();
  assert.deepEqual(player.taken(), [{ kind: 'ready', seq: 4 }]);

  // Everyone is ready: the room starts the line a moment ahead.
  player.follow(line({ seq: 5, pos: 300, at: 400, rate: 1 }));
  assert.deepEqual(player.taken(), []);
  player.advance(399);
  assert.deepEqual(player.taken(), []);
  player.advance(1);
  assert.deepEqual(player.taken(), [{ kind: 'play' }]);
});

test('a player behind seeks ahead to where the line will be; alone, the room follows it', (t) => {
  const player = fakePlayer(t, { currentTime: 100, paused: false });
  player.follow(line({ pos: 110, rate: 1 }));
  assert.deepEqual(player.taken(), [{ kind: 'seek', sec: 110.8 }]);

  const alone = fakePlayer(t, { currentTime: 100, paused: false });
  alone.follow(line({ pos: 110, rate: 1 }), { alone: true });
  assert.deepEqual(alone.taken(), [{ kind: 'intent', pos: 100, playing: true, rolling: true }]);
});

test('small drift changes speed and goes back to normal speed once closed', (t) => {
  const player = fakePlayer(t, { currentTime: 10.3, paused: false });
  player.follow(line({ pos: 10, rate: 1 }));
  assert.deepEqual(player.taken(), [{ kind: 'rate', rate: 0.9 }]);
  player.video.currentTime = 10.01;
  player.sync.tick();
  assert.deepEqual(player.taken(), [{ kind: 'rate', rate: 1 }]);
});

test('a service refusing fractional rates gets one request per correction', (t) => {
  const player = fakePlayer(t, { paused: false, currentTime: 30.6, playbackRate: 1 });
  player.follow(line({ pos: 30, rate: 1 }));
  assert.deepEqual(player.taken(), [{ kind: 'rate', rate: 0.9 }]);
  // The player briefly accepts the speed, then resets it. Both dispatch ratechange.
  player.video.playbackRate = 0.9;
  player.sync.rateChanged();
  player.video.playbackRate = 1;
  for (let i = 0; i < 24; i++) {
    player.advance(250);
    player.sync.rateChanged();
    player.sync.tick();
  }
  assert.deepEqual(player.taken(), []);
  player.video.currentTime = 36;
  player.sync.tick();
  assert.deepEqual(player.taken(), [{ kind: 'rate', rate: 1 }]);
  player.video.playbackRate = 2;
  player.sync.rateChanged();
  assert.deepEqual(player.taken(), [{ kind: 'rate', rate: 1 }]);
  player.advance(1_000);
  player.sync.tick();
  assert.deepEqual(player.taken(), []);
  player.advance(3_000);
  player.sync.tick();
  assert.deepEqual(player.taken(), [{ kind: 'rate', rate: 1 }]);
});

test('an unreachable room position does not seek repeatedly or prevent local play', (t) => {
  let earliest = 100;
  const seekable = { length: 1, start: () => earliest, end: () => earliest + 100 };
  const player = fakePlayer(t, { currentTime: 100, paused: true, seekable });
  player.follow(line({ pos: 80, rate: 1 }));
  assert.deepEqual(player.taken(), [{ kind: 'play' }]);
  for (let i = 0; i < 240; i++) {
    earliest += 0.25;
    player.advance(250);
    player.sync.tick();
  }
  assert.deepEqual(player.taken(), []);
  // A refreshed playlist now exposes the room position. Seek immediately.
  earliest = 135;
  player.sync.tick();
  assert.deepEqual(player.taken(), [{ kind: 'seek', sec: 140.8 }]);
});

test('a shifting seekable range releases an active nudge until the target returns', (t) => {
  let start = 0;
  const seekable = { length: 1, start: () => start, end: () => 100 };
  const player = fakePlayer(t, { currentTime: 30.5, paused: false, seekable });
  player.follow(line({ pos: 30, rate: 1 }));
  assert.deepEqual(player.taken(), [{ kind: 'rate', rate: 0.9 }]);
  start = 30.4;
  player.sync.tick();
  player.sync.tick();
  assert.deepEqual(player.taken(), [{ kind: 'rate', rate: 1 }]);
  start = 0;
  player.sync.tick();
  assert.deepEqual(player.taken(), [{ kind: 'rate', rate: 0.9 }]);
});

test('a paused cue waits for a range gap and a running seek stays on its range', (t) => {
  let second = 100;
  const seekable = {
    length: 2,
    start: (i: number) => (i ? second : 0),
    end: (i: number) => (i ? 180 : 20.25),
  };
  const paused = fakePlayer(t, { currentTime: 10, seekable });
  paused.follow(line({ pos: 65, hold: true }));
  paused.sync.tick();
  assert.deepEqual(paused.taken(), []);
  second = 60;
  paused.sync.tick();
  assert.deepEqual(paused.taken(), [{ kind: 'seek', sec: 65 }]);
  paused.sync.noticed('seeked');
  assert.deepEqual(paused.taken(), [{ kind: 'ready', seq: 1 }]);
  const running = fakePlayer(t, { currentTime: 10, paused: false, seekable });
  running.follow(line({ pos: 20, rate: 1 }));
  assert.deepEqual(running.taken(), [{ kind: 'seek', sec: 20 }]);
  const service = fakePlayer(t, {
    currentTime: 10,
    paused: false,
    seekable: { ...seekable, length: 0 },
  });
  service.follow(line({ pos: 20, rate: 1 }));
  assert.deepEqual(service.taken(), [{ kind: 'seek', sec: 20.8 }]);
});

test('a long native seek can report buffering and never issues a shared rewind', (t) => {
  const player = fakePlayer(t, { currentTime: 20, paused: false, seeking: false });
  player.follow(line({ pos: 150, rate: 1 }));
  assert.deepEqual(player.taken(), [{ kind: 'seek', sec: 150.8 }]);
  player.video.seeking = true;
  for (let i = 0; i < 48; i++) {
    t.mock.timers.tick(250);
    player.sync.tick();
  }
  assert.equal(player.sync.seeking, false, 'a long seek no longer masks a stall');
  assert.deepEqual(player.taken(), [], 'do not restart the pending request');
  player.video.seeking = false;
  player.sync.tick(); // A queued seeked event may arrive just after the next tick.
  player.sync.noticed('seeked');
  assert.deepEqual(player.taken(), []);
  player.sync.tick();
  assert.deepEqual(
    player.taken().map((c) => c.kind),
    ['seek'],
    'still catches up after landing',
  );
});

test('a native seek for a paused cue acknowledges readiness only after landing', (t) => {
  const player = fakePlayer(t, { currentTime: 20, paused: false, seeking: false });
  player.follow(line({ pos: 60, hold: true }));
  player.video.seeking = true;
  assert.deepEqual(player.taken(), [{ kind: 'pause' }, { kind: 'seek', sec: 60 }]);
  for (let i = 0; i < 48; i++) {
    t.mock.timers.tick(250);
    player.sync.tick();
  }
  assert.deepEqual(player.taken(), []);
  player.video.seeking = false;
  player.sync.noticed('seeked');
  player.sync.tick();
  assert.deepEqual(player.taken(), [{ kind: 'ready', seq: 1 }]);
});

test('a long trusted scrub retains its user intention when its native seek lands', (t) => {
  const player = fakePlayer(t, { currentTime: 20, paused: false, seeking: false });
  player.follow(line({ pos: 20, rate: 1 }));
  player.sync.userSeeking();
  player.video.paused = true;
  player.video.seeking = true;
  for (let i = 0; i < 48; i++) {
    t.mock.timers.tick(250);
    player.sync.tick();
  }
  player.video.currentTime = 80;
  player.video.seeking = false;
  player.sync.noticed('seeked');
  assert.deepEqual(player.taken(), [{ kind: 'intent', pos: 80, playing: true, rolling: false }]);
});

test('a throttled tab still owns the seeked event queued after its first settled tick', (t) => {
  const player = fakePlayer(t, { currentTime: 10, paused: false, seeking: false });
  player.follow(line({ pos: 60, rate: 1 }));
  assert.deepEqual(player.taken(), [{ kind: 'seek', sec: 60.8 }]);
  player.hide();
  player.video.seeking = true;
  t.mock.timers.tick(5_000);
  player.sync.tick();
  // The first tick after the decoder settles may be a second later in a hidden tab.
  t.mock.timers.tick(1_000);
  player.video.seeking = false;
  player.sync.tick();
  player.sync.noticed('seeked');
  assert.deepEqual(player.taken(), [], 'a local catch-up must not rewind the group');
  player.sync.stop();
});

test('a native scrub publishes only the landing, never its temporary pause', (t) => {
  const player = fakePlayer(t, { currentTime: 10, paused: false, seeking: false });
  player.follow(line({ pos: 10, rate: 1 }));
  player.sync.userSeeking();
  player.video.seeking = true;
  player.video.paused = true;
  player.sync.noticed('pause');
  player.video.currentTime = 85;
  player.video.seeking = false;
  player.sync.noticed('seeked');
  assert.deepEqual(player.taken(), [{ kind: 'intent', pos: 85, playing: true, rolling: false }]);
  player.sync.stop();
});

test('a queued seeked cannot finish a newer scrub while the decoder is still seeking', (t) => {
  const player = fakePlayer(t, { currentTime: 10, paused: false, seeking: false });
  player.follow(line({ pos: 60, rate: 1 }));
  player.taken();
  player.sync.userSeeking();
  player.video.seeking = true;
  player.sync.noticed('seeked'); // The previous catch-up's queued completion.
  player.video.currentTime = 85;
  player.video.seeking = false;
  player.sync.noticed('seeked');
  assert.deepEqual(player.taken(), [{ kind: 'intent', pos: 85, playing: true, rolling: true }]);
  player.sync.stop();
});

test('a late catch-up completion does not turn a temporary scrub pause into a viewer press', (t) => {
  const player = fakePlayer(t, { currentTime: 10, paused: false });
  player.follow(line({ pos: 60, rate: 1 }));
  player.taken();
  player.sync.userSeeking();
  player.video.paused = true;
  player.video.currentTime = 85;
  player.sync.noticed('seeked'); // The earlier catch-up completed before the gesture.
  player.sync.noticed('pause'); // The scrub's temporary pause.
  player.sync.noticed('seeked');
  assert.deepEqual(player.taken(), [{ kind: 'intent', pos: 85, playing: true, rolling: false }]);

  player.video.paused = false;
  player.sync.noticed('play');
  player.video.paused = true;
  player.sync.noticed('pause');
  assert.deepEqual(player.taken(), [{ kind: 'intent', pos: 85, playing: false, rolling: false }]);
  player.sync.stop();
});

test('a rolling seek ignores a duplicate completion but accepts the next short scrub', (t) => {
  const player = fakePlayer(t, { currentTime: 10, paused: false });
  player.follow(line({ pos: 60, rate: 1 }));
  player.taken();
  player.sync.userSeeking();
  player.video.currentTime = 85;
  player.sync.noticed('seeked');
  player.advance(100);
  player.sync.noticed('seeked');
  assert.deepEqual(player.taken(), [{ kind: 'intent', pos: 85, playing: true, rolling: true }]);
  player.sync.userSeeking();
  player.video.currentTime = 85.05; // Still inside the first seek's playback window.
  player.sync.noticed('seeked');
  assert.deepEqual(player.taken(), [{ kind: 'intent', pos: 85.05, playing: true, rolling: true }]);

  player.advance(25);
  player.video.currentTime = 110; // A jump outside the window counts even without a gesture.
  player.sync.noticed('seeked');
  assert.deepEqual(player.taken(), [{ kind: 'intent', pos: 110, playing: true, rolling: true }]);
  player.sync.stop();
});

test('a refused resume keeps its queued pause local until the viewer plays', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 0 });
  for (const delivery of ['late', 'after retry', 'missing']) {
    let attempts = 0;
    const video = {
      currentTime: 0,
      paused: false,
      muted: false,
      volume: 1,
      pause: () => {
        video.paused = true;
      },
      play: async (): Promise<void> => {
        attempts++;
        throw new DOMException('Autoplay blocked', 'NotAllowedError');
      },
    };
    const intents: boolean[] = [];
    const sync = new PlayerSync(
      () => video,
      videoElementControls(() => video as HTMLVideoElement),
      { intent: (intent) => intents.push(intent.playing), ready: () => undefined },
      () => false,
      () => true,
    );
    const next = line({ rate: 1, at: Date.now() + 100 });
    sync.follow({ line: next, offset: 0, mayControl: true, alone: false });
    assert.equal(video.paused, true);
    t.mock.timers.tick(100);
    await Promise.resolve();
    if (delivery === 'after retry') {
      t.mock.timers.tick(1_000);
      sync.tick();
      await Promise.resolve();
    }
    assert.equal(attempts, delivery === 'after retry' ? 2 : 1);
    if (delivery !== 'missing') sync.noticed('pause');
    assert.deepEqual(intents, [], delivery);

    video.paused = false;
    sync.noticed('play');
    video.paused = true;
    sync.noticed('pause');
    assert.deepEqual(intents, [false], delivery);
    sync.stop();
  }
});

test('rejected autoplay cannot consume a real play after the room pauses', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 0 });
  const video = {
    currentTime: 0,
    paused: true,
    muted: false,
    volume: 1,
    play: async (): Promise<void> => {
      throw new DOMException('Autoplay blocked', 'NotAllowedError');
    },
  };
  const intents: boolean[] = [];
  const sync = new PlayerSync(
    () => video,
    videoElementControls(() => video as HTMLVideoElement),
    { intent: (intent) => intents.push(intent.playing), ready: () => undefined },
    () => false,
    () => true,
  );
  sync.follow({ line: line({ rate: 1 }), offset: 0, mayControl: true, alone: false });
  await Promise.resolve();
  sync.follow({ line: line({ seq: 2 }), offset: 0, mayControl: true, alone: false });
  video.paused = false;
  sync.noticed('play');
  assert.deepEqual(intents, [true]);
  sync.stop();
});

test('a changed decoder must position again after reporting ready', (t) => {
  const player = fakePlayer(t, { currentTime: 30 });
  player.follow(line({ pos: 30, hold: true }));
  assert.deepEqual(player.taken(), [{ kind: 'ready', seq: 1 }]);
  player.video.currentTime = 0; // The service replaced its paused decoder.
  player.follow(line({ pos: 30, seq: 2, rate: 1, at: Date.now() + 300 }));
  assert.deepEqual(player.taken(), [{ kind: 'seek', sec: 30 }]);
  player.sync.noticed('seeked');
  t.mock.timers.tick(300);
  assert.deepEqual(player.taken(), [{ kind: 'play' }]);
  assert.equal(player.video.currentTime, 30);
  player.sync.stop();
});

test('a no-op seek does not hide controls when local and room clocks differ', (t) => {
  const seekable = { length: 1, start: () => 100, end: () => 200 };
  const atStart = fakePlayer(t, { currentTime: 100, seekable });
  atStart.follow(line({ pos: 80 }));
  atStart.sync.userSeeking(); // Back at the lower limit, with no seeked event.
  atStart.video.paused = false;
  atStart.sync.noticed('play');
  assert.deepEqual(atStart.taken(), [{ kind: 'intent', pos: 100, playing: true, rolling: true }]);
  atStart.sync.stop();

  for (const stalled of [true, false]) {
    const player = fakePlayer(t, { currentTime: 100, paused: false });
    player.follow(line({ pos: 100, at: Date.now(), rate: 1 }));
    player.sync.userSeeking();
    if (stalled) t.mock.timers.tick(1_800);
    else player.advance(1_800);
    player.video.paused = true;
    player.sync.noticed('pause');
    assert.deepEqual(
      player.intents.map((intent) => intent.playing),
      [false],
    );
    player.sync.stop();
  }
});

test('a short scrub and a no-op gesture resolve a queued pause differently', (t) => {
  for (const action of ['scrub', 'repeat', 'pause', 'stop']) {
    const player = fakePlayer(t, { currentTime: 20, paused: false });
    player.follow(line({ pos: 20, at: Date.now(), rate: 1 }));
    if (action === 'repeat') player.video.currentTime = 16;
    player.sync.userSeeking();
    t.mock.timers.tick(100);
    if (action !== 'repeat') player.video.currentTime = 20.1;
    player.video.paused = true;
    player.sync.noticed('pause');
    if (action === 'scrub' || action === 'repeat') player.sync.noticed('seeked');
    if (action === 'stop') player.sync.stop();
    t.mock.timers.tick(350);
    assert.deepEqual(
      player.intents.map((intent) => intent.playing),
      action === 'stop' ? [] : [action !== 'pause'],
    );
    player.sync.stop();
  }
});

test('a late resume from a keyframe never waits for an earlier playback retry', (t) => {
  const player = fakePlayer(t, { currentTime: 10, paused: false }, -1.4);
  player.follow(line({ pos: 60, rate: 1 }));
  player.sync.noticed('seeked');
  // Four running catch-ups put this decoder on a 30-second retry interval.
  for (const gap of [4_000, 8_000, 16_000]) {
    player.advance(gap);
    player.video.currentTime -= 6;
    player.sync.tick();
    player.sync.noticed('seeked');
  }
  assert.equal(player.taken().filter((call) => call.kind === 'seek').length, 4);
  player.follow(line({ seq: 2, pos: 90, hold: true }));
  player.sync.noticed('pause');
  player.sync.noticed('seeked');
  assert.equal(player.video.currentTime, 88.6);
  player.taken();

  const at = Date.now();
  player.advance(250); // The new start reached this decoder a tick late.
  player.follow(line({ seq: 3, pos: 90, at, rate: 1 }));
  assert.deepEqual(
    player.taken().map((call) => call.kind),
    ['seek'],
  );
  player.sync.noticed('seeked');
  assert.deepEqual(player.taken(), [{ kind: 'play' }]);
  player.sync.stop();
});

test('a paused seek that lands a little off is accepted, not retried', (t) => {
  const player = fakePlayer(t, { currentTime: 10 }, 0.4);
  player.follow(line({ seq: 2, pos: 300, hold: true }));
  assert.deepEqual(player.taken(), [{ kind: 'seek', sec: 300 }]);
  player.sync.noticed('seeked');
  player.sync.tick();
  player.sync.tick();
  assert.deepEqual(player.taken(), [{ kind: 'ready', seq: 2 }]);
});

test('a slow seek never makes the next one aim past a re-seek', (t) => {
  const player = fakePlayer(t, { currentTime: 100, paused: false });
  player.follow(line({ pos: 100, rate: 1 }));
  player.video.currentTime = 90;
  player.sync.tick();
  assert.deepEqual(player.taken(), [{ kind: 'seek', sec: 100.8 }]);
  // This seek takes the full give-up time to land.
  player.advance(5_000);
  player.sync.noticed('seeked');
  player.video.currentTime = 50;
  player.sync.tick();
  assert.deepEqual(player.taken(), [{ kind: 'seek', sec: 106 }]);
});

test('a player that keeps falling behind waits longer before each catch-up seek', (t) => {
  const player = fakePlayer(t, { currentTime: 100, paused: false });
  player.follow(line({ pos: 100, rate: 1 }));
  // Each seek lands, then the player loses the time again.
  const fallBehind = (): string[] => {
    player.video.currentTime -= 5;
    player.sync.tick();
    const kinds = player.taken().map((call) => call.kind);
    if (kinds.includes('seek')) player.sync.noticed('seeked');
    return kinds;
  };
  assert.deepEqual(fallBehind(), ['seek']);
  assert.deepEqual(fallBehind(), []);
  player.advance(4_000);
  assert.deepEqual(fallBehind(), ['seek']);
  player.advance(4_000);
  assert.deepEqual(fallBehind(), [], 'the third try waits 8 s');
  player.advance(4_000);
  assert.deepEqual(fallBehind(), ['seek']);
});

test('a moving keyframe overshoot can settle during backoff without another seek', (t) => {
  for (const acceptsRate of [true, false]) {
    const player = fakePlayer(t, { currentTime: 10, paused: false }, 1);
    player.follow(line({ pos: 100, rate: 1, at: Date.now() }));
    player.sync.noticed('seeked');
    player.sync.tick();
    assert.deepEqual(player.taken(), [{ kind: 'seek', sec: 100.8 }]);

    // The decoder is 1.8 s ahead. Only start slowing once it actually moves.
    player.advance(250);
    player.sync.tick();
    assert.deepEqual(player.taken(), [{ kind: 'rate', rate: 0.9 }]);
    for (let i = 1; i < 16; i++) {
      t.mock.timers.tick(250);
      player.video.currentTime += acceptsRate ? 0.225 : 0.25;
      player.sync.tick();
    }

    const calls = player.taken();
    if (acceptsRate) {
      assert.deepEqual(calls, []);
      assert.ok(Math.abs(player.video.currentTime - 104) < SEEK_SEC);
    } else {
      // A service that ignored the rate still gets its scheduled catch-up seek.
      assert.deepEqual(
        calls.map((call) => call.kind),
        ['rate', 'seek'],
      );
    }
    player.sync.stop();
  }
});

test('a hidden player catches up only once the viewer is back', (t) => {
  const player = fakePlayer(t, { currentTime: 100, paused: false });
  player.hide();
  player.follow(line({ pos: 110, rate: 1 }));
  assert.deepEqual(player.taken(), []);
});

test('alone, small drift leaves the speed alone: the room follows this player', (t) => {
  const player = fakePlayer(t, { currentTime: 10.3, paused: false });
  player.follow(line({ pos: 10, rate: 1 }), { alone: true });
  assert.deepEqual(player.taken(), []);
});

test('speed changes reach the player in steps, and only when the step changes', (t) => {
  const player = fakePlayer(t, { currentTime: 10.1, paused: false });
  player.follow(line({ pos: 10, rate: 1 }));
  assert.deepEqual(player.taken(), [{ kind: 'rate', rate: 0.95 }]);
  player.video.currentTime = 10.095;
  player.sync.tick();
  assert.deepEqual(player.taken(), []);
});

test('a trusted viewer scrub during a sync seek still counts', (t) => {
  const player = fakePlayer(t, { currentTime: 100, paused: false });
  player.follow(line({ pos: 110, rate: 1 }));
  player.taken();
  player.sync.userSeeking();
  player.video.currentTime = 900;
  player.sync.noticed('seeked');
  assert.deepEqual(player.taken(), [{ kind: 'intent', pos: 900, playing: true, rolling: true }]);
});

test('an imprecise catch-up seek never becomes a new room-wide command', (t) => {
  const player = fakePlayer(t, { currentTime: 100, paused: false }, -3);
  player.follow(line({ pos: 110, rate: 1 }));
  assert.deepEqual(player.taken(), [{ kind: 'seek', sec: 110.8 }]);
  player.sync.noticed('seeked');
  assert.deepEqual(player.taken(), [], 'a decoder landing is not a viewer scrub');
  player.sync.tick();
  assert.deepEqual(player.taken(), [], 'catch-up backoff prevents rebuffering immediately');
});

test('a paused player starts after an imprecise catch-up seek instead of seeking forever', (t) => {
  const player = fakePlayer(t, { currentTime: 100, paused: true }, -3);
  player.follow(line({ pos: 110, rate: 1 }));
  assert.deepEqual(player.taken(), [{ kind: 'seek', sec: 110.8 }]);
  player.sync.noticed('seeked');
  player.sync.tick();
  assert.deepEqual(player.taken(), [{ kind: 'play' }]);
  assert.equal(player.video.paused, false);
});

test('a stalled player is left for the room to wait for', (t) => {
  const player = fakePlayer(t, { currentTime: 10.3, paused: false });
  player.follow(line({ pos: 10, rate: 1 }));
  player.taken();
  // The clock stops moving while the line runs on.
  t.mock.timers.tick(1_000);
  player.sync.tick();
  t.mock.timers.tick(1_000);
  player.sync.tick();
  assert.deepEqual(player.taken(), []);
});

test('stopping restores normal speed and ignores the line from then on', (t) => {
  const player = fakePlayer(t, { currentTime: 10.3, paused: false });
  player.follow(line({ pos: 10, rate: 1 }));
  player.taken();
  player.sync.stop();
  player.sync.tick();
  player.sync.noticed('pause');
  assert.deepEqual(player.taken(), [{ kind: 'rate', rate: 1 }]);
});

test('a player is waiting only once its clock stops moving while it should play', () => {
  const playing = { paused: false, ended: false, currentTime: 5, readyState: 1 };
  // A low readyState alone (Safari on Netflix) is not waiting.
  let state = checkWait(notWaiting, playing, false, 0);
  state = checkWait(state, { ...playing, currentTime: 5.25 }, false, 250);
  assert.equal(state.wait, null);
  state = checkWait(state, { ...playing, currentTime: 5.25 }, false, 500);
  // A hiccup that passes by itself isn't worth pausing everyone for.
  state = checkWait(state, { ...playing, currentTime: 5.25 }, false, 1_500);
  assert.equal(state.wait, null);
  state = checkWait(state, { ...playing, currentTime: 5.25 }, false, 3_100);
  assert.equal(state.wait, 'buffering');
  // A still clock while sync's own seek lands is the seek, not a stall.
  let seeking = checkWait(notWaiting, playing, false, 0, false, true);
  seeking = checkWait(seeking, playing, false, 5_000, false, true);
  assert.equal(seeking.wait, null);
  // Held paused by the room, it recovers once it has data to play.
  state = checkWait(state, { ...playing, paused: true, readyState: 4 }, false, 3_350);
  assert.equal(state.wait, null);
  assert.equal(checkWait(notWaiting, null, true, 0).wait, 'ad');
  assert.equal(checkWait(notWaiting, { ...playing, paused: true }, false, 5_000).wait, null);
});

test('only a watch page can be loading the show; browsing the service never holds the room', () => {
  const player = { following: true, watchPage: true, video: true, stopped: false, ready: false };
  assert.equal(loadingShow(player), true);
  // Netflix's home page trailer or YouTube's miniplayer, off the watch page.
  assert.equal(loadingShow({ ...player, watchPage: false }), false);
  assert.equal(loadingShow({ ...player, ready: true }), false);
  assert.equal(loadingShow({ ...player, video: false }), false);
  assert.equal(loadingShow({ ...player, following: false }), false);
  // Netflix stopping the stream is told in chat, never waited for.
  assert.equal(loadingShow({ ...player, stopped: true }), false);
  // Once browsing, a reported stall clears on the next check.
  const stalled = { wait: 'buffering' as const, lastTime: 5, stalledSince: 0 };
  assert.equal(checkWait(stalled, null, false, 2_000, false).wait, null);
});

test('the room clock trusts the sample with the shortest round trip', () => {
  const clock = new RoomClock();
  assert.equal(clock.roundTrip, null);
  clock.observe(10_150, 1_000, 1_300);
  clock.observe(10_050, 2_000, 2_100);
  clock.observe(99_999, 3_000, 3_500);
  assert.equal(clock.roundTrip, 100);
  assert.equal(clock.offset, 10_050 - 2_050);
});

test('slow admission work does not skew the first playback target or inflate network latency', () => {
  const clock = new RoomClock();
  clock.observe(10_520, 1_000, 1_540, 10_020);
  assert.equal(clock.roundTrip, 40);
  assert.equal(clock.offset, 9_000);
});

test('Netflix page messages validate the command and numeric bounds before playback', () => {
  const schema = cadmiumRequests();
  const accepts = (ask: unknown, source = 'watchsesh:cadmium') =>
    schema.safeParse({ source, ask }).success;
  for (const action of ['play', 'pause', 'cancel']) assert.ok(accepts({ do: action }));
  assert.ok(!accepts({ do: 'play' }, 'another-source'));
  assert.ok(!accepts({ do: 'unknown' }));
  assert.ok(accepts({ do: 'seek', sec: 0 }));
  assert.ok(accepts({ do: 'seek', sec: 12.25 }));
  for (const sec of [-1, NaN, Infinity, '3', undefined]) assert.ok(!accepts({ do: 'seek', sec }));
  for (const rate of [0.5, 1, 2]) assert.ok(accepts({ do: 'rate', rate }));
  for (const rate of [0.49, 2.01, NaN, '1', null]) assert.ok(!accepts({ do: 'rate', rate }));
});

function netflixSession(movieId: number, onScreen: boolean) {
  return {
    seek: () => undefined,
    play: () => undefined,
    pause: () => undefined,
    getMovieId: () => movieId,
    getElement: () => ({ onScreen }) as unknown as Element,
  };
}

const onScreen = (element: Element) => (element as unknown as { onScreen: boolean }).onScreen;

test('the Netflix session for the page title on screen wins over preloads', () => {
  const preload = netflixSession(81234568, false);
  const current = netflixSession(81234567, true);
  const sessions: Record<string, ReturnType<typeof netflixSession>> = {
    'watch-preload': preload,
    'watch-current': current,
  };
  const cadmium = {
    getAllPlayerSessionIds: () => Object.keys(sessions),
    getVideoPlayerBySessionId: (id: string) => sessions[id],
  };
  assert.equal(pickSession(cadmium, MOVIE, onScreen), current);
  assert.equal(pickSession(cadmium, null, onScreen), current);
  assert.equal(
    pickSession({ ...cadmium, getAllPlayerSessionIds: () => [] }, MOVIE, onScreen),
    null,
  );
});

test('Netflix screen limits are told apart from other stops only by its own wording or code', () => {
  assert.equal(
    classifyStreamStop('Sorry, too many people are watching on your account right now.'),
    'screens',
  );
  assert.equal(classifyStreamStop('Your Netflix account is in use on another device.'), 'screens');
  assert.equal(classifyStreamStop('Something went wrong. Error Code: M7121-5006'), 'screens');
  assert.equal(
    classifyStreamStop('Whoops, something went wrong... Error Code: M7111-1331'),
    'error',
  );
  assert.equal(classifyStreamStop('Are you still watching Stranger Things?'), 'idle');
  assert.equal(classifyStreamStop('Stranger Things S4:E1 Chapter One 1:17:49'), null);
  assert.equal(classifyStreamStop('Too many cooks spoil the broth. Season 1983-1984'), null);
});

function sesh(): Room {
  let room = openRoom(
    'ABCD2345EF',
    {
      service: 'netflix',
      mediaId: MOVIE,
      title: 'Heat',
      pos: 40,
      playing: false,
      control: 'everyone',
    },
    0,
  );
  for (const id of ['me', 'sam'])
    room = step(room, { kind: 'join', id, name: id === 'me' ? 'Me' : 'Sam', key: id }, 0);
  return room;
}

test('rejoining after a dropped connection tells who came and went, not old playback', () => {
  const start = sesh();
  const was = viewOf(start, 1, 0);
  let later = step(
    start,
    {
      kind: 'intent',
      id: 'sam',
      intent: { mediaId: MOVIE, pos: 40, playing: false, rolling: false, at: 1_000 },
    },
    1_000,
  );
  later = step(later, { kind: 'lost', id: 'sam' }, 2_000);
  later = step(later, { kind: 'tick' }, 30_000);
  later = step(later, { kind: 'join', id: 'ana', name: 'Ana', key: 'ana' }, 31_000);
  const now = viewOf(later, 9, 31_000);
  assert.deepEqual(describeRoomChange(was, now, 'me', true), ['Ana joined']);
  assert.ok(describeRoomChange(was, now, 'me').includes('Sam dropped out'));
});

test('room changes read as chat lines in the words people expect', () => {
  const start = sesh();
  const was = viewOf(start, 1, 0);
  const said = (room: Room) => describeRoomChange(was, viewOf(room, 2, 1_000), 'me');
  const by = (id: string, pos: number, playing: boolean) =>
    step(
      start,
      { kind: 'intent', id, intent: { mediaId: MOVIE, pos, playing, rolling: false, at: 1_000 } },
      1_000,
    );

  assert.deepEqual(said(by('sam', 40, true)), ['Sam pressed play']);
  assert.deepEqual(said(by('me', 700, false)), ['You skipped ahead to 11:40']);
  assert.deepEqual(said(step(start, { kind: 'leave', id: 'sam' }, 1_000)), ['Sam left']);
  assert.deepEqual(said(step(start, { kind: 'join', id: 'ana', name: 'Ana', key: 'ana' }, 1_000)), [
    'Ana joined',
  ]);
  assert.deepEqual(said(step(start, { kind: 'control', id: 'me', control: 'host' }, 1_000)), [
    'You are now in control of playback',
  ]);
  assert.equal(
    describeStreamStop('Sam', 'screens', was),
    "Netflix stopped Sam's stream, likely too many screens on one account",
  );
  assert.equal(describeStreamStop(null, 'error', was), 'Netflix stopped your stream');
  assert.equal(describeStreamStop('Sam', 'idle', was), 'Netflix asked if Sam is still watching');
  assert.equal(describeStreamStop(null, 'idle', was), "Netflix asked if you're still watching");
});

test('titles drop the service name, and positions read like a player clock', () => {
  assert.equal(showTitle('Heat - Netflix', 'this title', 'netflix'), 'Heat');
  assert.equal(showTitle('  ', 'this title', 'netflix'), 'this title');
  assert.equal(clockTime(65), '1:05');
  assert.equal(clockTime(3_723), '1:02:03');
});

test('the chat docks beside the player only when the window can spare the room', () => {
  assert.equal(dockWidthFor(500), null);
  assert.equal(dockWidthFor(680), 260);
  assert.equal(dockWidthFor(1280), 333);
  assert.equal(dockWidthFor(2560), 380);
});

test('call video gives way to the movie and comes back after a calm stretch', () => {
  const calm = { movieStalled: false, loss: 0, roundTripSec: 0.05 };
  let state = initialQuality();
  state = stepQuality(state, { ...calm, movieStalled: true }, 2_000);
  assert.equal(state.quality, 'low');
  state = stepQuality(state, { ...calm, movieStalled: true }, 4_000);
  assert.equal(state.quality, 'low');
  state = stepQuality(state, { ...calm, movieStalled: true }, 6_000);
  assert.equal(state.quality, 'audio');
  state = stepQuality(state, calm, 60_000);
  assert.equal(state.quality, 'audio');
  state = stepQuality(state, calm, 72_000);
  assert.equal(state.quality, 'low');
  state = stepQuality(state, calm, 132_000);
  assert.equal(state.quality, 'high');
});

test('a lossy or slow call link steps call video down', () => {
  const calm = { movieStalled: false, loss: 0, roundTripSec: 0.05 };
  assert.equal(stepQuality(initialQuality(), { ...calm, loss: 0.1 }, 5_000).quality, 'low');
  assert.equal(stepQuality(initialQuality(), { ...calm, roundTripSec: 0.8 }, 5_000).quality, 'low');
  const low = stepQuality(initialQuality(), { ...calm, loss: 0.1 }, 5_000);
  assert.equal(stepQuality(low, calm, 34_000).quality, 'low');
  assert.equal(stepQuality(low, calm, 35_000).quality, 'high');
});

test('Netflix settles a lagging command only on its original episode and decoder', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const decoder = {
    paused: false,
    currentSrc: 'blob:episode',
    play() {
      this.paused = false;
      return Promise.resolve();
    },
    pause() {
      this.paused = true;
    },
  };
  let video = { ...decoder };
  const path = `/watch/${MOVIE}`;
  const location = { pathname: path };
  const document = { querySelector: () => video };
  for (const [key, value] of Object.entries({ location, document })) {
    const prior = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => {
      if (prior) Object.defineProperty(globalThis, key, prior);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
  const session = netflixSession(Number(MOVIE), true);
  for (const action of ['play', 'pause'] as const) {
    for (const change of ['none', 'episode', 'preview', 'decoder', 'source']) {
      location.pathname = path;
      const paused = action === 'play';
      video = { ...decoder, paused };
      carryOut({ do: action }, session, video as unknown as HTMLVideoElement);
      if (change === 'preview') location.pathname = '/browse';
      if (change === 'episode') location.pathname = '/watch/81234568';
      if (change === 'decoder') video = { ...decoder, paused };
      if (change === 'source') video.currentSrc = 'blob:preview';
      t.mock.timers.tick(200);
      assert.equal(video.paused, change === 'none' ? !paused : paused, `${action}: ${change}`);
    }
  }
});

test('stopping sync cancels the Netflix watchdog without pausing independent playback', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 0 });
  const video = {
    currentTime: 0,
    paused: true,
    muted: false,
    volume: 1,
    play() {
      this.paused = false;
      return Promise.resolve();
    },
    pause() {
      this.paused = true;
    },
  } as HTMLVideoElement;
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: { querySelector: () => video },
  });
  t.after(() => {
    if (prior) Object.defineProperty(globalThis, 'document', prior);
    else Reflect.deleteProperty(globalThis, 'document');
  });
  const session = { play: () => undefined, pause: () => undefined, seek: () => undefined };
  const sync = new PlayerSync(
    () => video,
    {
      play: () => carryOut({ do: 'play' }, session, video),
      pause: () => carryOut({ do: 'pause' }, session, video),
      seek: () => undefined,
      setRate: () => undefined,
      cancel: () => carryOut({ do: 'cancel' }, session, video),
    },
    { intent: () => undefined, ready: () => undefined },
    () => false,
  );
  sync.follow({ line: line({ rate: 1 }), offset: 0, mayControl: true, alone: false });
  sync.stop();
  t.mock.timers.tick(200);
  assert.equal(video.paused, true);
  // Cancel a delayed pause too: leaving must not control subsequent solo playback.
  carryOut({ do: 'pause' }, session, video);
  sync.stop();
  video.paused = false;
  t.mock.timers.tick(200);
  assert.equal(video.paused, false);
});

test('a new sesh with the same sequence can report ready after leaving', (t) => {
  const player = fakePlayer(t);
  player.follow(line({ hold: true }));
  assert.deepEqual(player.taken(), [{ kind: 'ready', seq: 1 }]);
  player.sync.stop();
  player.follow(line({ hold: true }));
  assert.deepEqual(player.taken(), [{ kind: 'ready', seq: 1 }]);
});

test('a paused seek that cannot reach its target is not repeated or reported ready', (t) => {
  const player = fakePlayer(t, { currentTime: 10 }, 5);
  player.follow(line({ seq: 2, pos: 300, hold: true }));
  assert.deepEqual(player.taken(), [{ kind: 'seek', sec: 300 }]);
  player.sync.noticed('seeked');
  for (let i = 0; i < 8; i++) {
    player.advance(250);
    player.sync.tick();
  }
  assert.deepEqual(player.taken(), []);
  assert.equal(player.video.currentTime, 305);
  // A new instruction gets a fresh attempt rather than inheriting the old one.
  player.follow(line({ seq: 3, pos: 100, hold: true }));
  assert.deepEqual(player.taken(), [{ kind: 'seek', sec: 100 }]);
});

test('a paused seek with no completion event gets only one attempt per instruction', (t) => {
  const player = fakePlayer(t, { currentTime: 10 }, 5);
  player.follow(line({ seq: 2, pos: 300, hold: true }));
  assert.equal(player.sync.seeking, true);
  player.taken();
  player.advance(6_000);
  player.sync.tick();
  assert.equal(player.sync.seeking, false);
  assert.deepEqual(player.taken(), []);
});

test('room speed rejects local 2× playback without publishing a room intent', (t) => {
  const player = fakePlayer(t, { currentTime: 10, paused: false, playbackRate: 1 });
  player.follow(line({ pos: 10, rate: 1 }));
  player.taken();
  player.video.playbackRate = 2;
  player.sync.rateChanged();
  assert.deepEqual(player.taken(), [{ kind: 'rate', rate: 1 }]);
});

test('a player that keeps refusing to play is told apart from one that starts', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 0 });
  const video: VideoState = { currentTime: 0, paused: true, muted: false, volume: 1 };
  let allowed = false;
  const sync = new PlayerSync(
    () => video,
    {
      // Like a browser before the viewer has clicked the page: play does nothing.
      play: () => {
        if (allowed) video.paused = false;
      },
      pause: () => (video.paused = true),
      seek: (sec) => (video.currentTime = sec),
      setRate: () => undefined,
    },
    { intent: () => undefined, ready: () => undefined },
    () => false,
  );
  sync.follow({ line: line({ rate: 1, at: 0 }), offset: 0, mayControl: true, alone: false });
  for (let ms = 0; ms < 2_000; ms += 250) {
    t.mock.timers.tick(250);
    sync.tick();
  }
  assert.equal(sync.playRefused, false, 'a moment to start is not a refusal');
  for (let ms = 0; ms < 1_000; ms += 250) {
    t.mock.timers.tick(250);
    sync.tick();
  }
  assert.equal(sync.playRefused, true);
  // The viewer clicks the video and it plays.
  allowed = true;
  video.paused = false;
  sync.tick();
  assert.equal(sync.playRefused, false);
  // A paused room never asks the player to start.
  video.paused = true;
  allowed = false;
  sync.follow({ line: line({ seq: 2, rate: 0 }), offset: 0, mayControl: true, alone: false });
  t.mock.timers.tick(5_000);
  sync.tick();
  assert.equal(sync.playRefused, false);
});

test('an explicit scrub takes precedence over an in-flight synchronization seek', (t) => {
  const player = fakePlayer(t);
  player.follow(line({ pos: 50 }));
  player.taken();
  player.sync.userSeeking();
  player.video.currentTime = 100;
  player.sync.tick();
  assert.deepEqual(player.taken(), [], 'no correction during the viewer gesture');
  player.sync.noticed('seeked');
  assert.deepEqual(player.taken(), [{ kind: 'intent', pos: 100, playing: false, rolling: false }]);
});

test('a deliberate seek during an ad hold retains the intended resume', (t) => {
  const player = fakePlayer(t);
  player.follow(line({ pos: 50, hold: true }));
  player.taken();
  player.sync.userSeeking();
  player.video.currentTime = 100;
  player.sync.noticed('seeked');
  assert.deepEqual(player.taken(), [{ kind: 'intent', pos: 100, playing: true, rolling: false }]);
});

test('a guest scrub returns to the paused host position, including after initial alignment', (t) => {
  for (const explicit of [true, false]) {
    const player = fakePlayer(t);
    player.follow(line({ pos: 60 }), { mayControl: false });
    player.sync.noticed('seeked');
    assert.deepEqual(player.taken(), [{ kind: 'seek', sec: 60 }]);
    if (explicit) player.sync.userSeeking();
    player.video.currentTime = 110;
    player.sync.noticed('seeked');
    player.sync.noticed('seeked');
    player.sync.tick();
    assert.equal(player.video.currentTime, 60);
    assert.deepEqual(
      player.taken(),
      [{ kind: 'seek', sec: 60 }],
      'one correction and no room intent',
    );
  }
});

test('the first autoplay event after an ad reconciles without overwriting the room', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 0 });
  const video: VideoState = { currentTime: 40, paused: false, muted: false, volume: 1 };
  let available = true;
  const intents: unknown[] = [];
  const sync = new PlayerSync(
    () => (available ? video : null),
    {
      play: () => {
        video.paused = false;
      },
      pause: () => {
        video.paused = true;
      },
      seek: (sec) => {
        video.currentTime = sec;
      },
      setRate: () => undefined,
    },
    { intent: (intent) => intents.push(intent), ready: () => undefined },
    () => false,
  );
  sync.follow({ line: line({ pos: 40, hold: true }), offset: 0, mayControl: true, alone: false });
  available = false;
  sync.tick();
  available = true;
  video.currentTime = 0;
  video.paused = false;
  sync.noticed('play');
  assert.deepEqual(intents, []);
  assert.equal(video.paused, true);
  assert.equal(video.currentTime, 40);
  sync.userSeeking();
  video.currentTime = 90;
  sync.noticed('seeked');
  assert.equal(intents.length, 1, 'real viewer control is still available after recovery');
});

test('seek activity names direction and exact destination, including cued and paused jumps', () => {
  const base = viewOf(sesh(), 1, 0);
  const was = {
    ...base,
    timeline: { ...base.timeline, pos: 120, at: 1000, rate: 1 as const, hold: false },
  };
  const changed = (pos: number, rate: 0 | 1, hold = false) => ({
    ...was,
    timeline: { ...was.timeline, seq: was.timeline.seq + 1, pos, at: 1000, rate, hold, by: 'sam' },
  });
  assert.deepEqual(describeRoomChange(was, changed(754, 0, true), 'me'), [
    'Sam skipped ahead to 12:34',
  ]);
  assert.deepEqual(describeRoomChange(was, changed(68, 0), 'me'), ['Sam went back to 1:08']);
  assert.deepEqual(describeRoomChange(was, changed(115, 1), 'me'), ['Sam went back to 1:55']);
  assert.deepEqual(describeRoomChange(was, changed(125, 1), 'me'), ['Sam skipped ahead to 2:05']);
  assert.deepEqual(describeRoomChange(was, changed(3723, 0, true), 'me'), [
    'Sam skipped ahead to 1:02:03',
  ]);
  assert.deepEqual(describeRoomChange(was, changed(120, 0), 'me'), ['Sam paused at 2:00']);
  assert.deepEqual(describeRoomChange(was, changed(120.3, 1), 'me'), []);
});

test('a scrub during a scheduled start preserves the shared play intention', (t) => {
  const player = fakePlayer(t, { currentTime: 10, paused: true });
  player.follow(line({ pos: 10, rate: 1, at: 250 }));
  player.taken();
  player.sync.userSeeking();
  player.video.currentTime = 20;
  player.sync.noticed('seeked');
  assert.deepEqual(player.taken(), [{ kind: 'intent', pos: 20, playing: true, rolling: false }]);
});

test('a second scrub while Play is pending preserves the last explicit transport change', (t) => {
  for (const pause of [false, true]) {
    const player = fakePlayer(t, { currentTime: 10, paused: true, seeking: false });
    player.follow(line({ pos: 10 }));
    player.video.paused = false;
    player.sync.noticed('play');
    assert.equal(player.intents.length, 1);
    if (pause) player.sync.userPause(); // The decoder has yet to emit the native pause event.

    player.sync.userSeeking();
    player.video.seeking = true;
    player.video.paused = true;
    player.sync.noticed('pause'); // A slow seek can temporarily pause the decoder.
    t.mock.timers.tick(120);

    player.sync.userSeeking(); // A second skip before the first seek lands.
    player.video.currentTime = 30;
    player.video.seeking = false;
    player.sync.noticed('seeked');
    assert.deepEqual(
      player.intents.map(({ pos, playing, rolling }) => [pos, playing, rolling]),
      [
        [10, true, true],
        [30, !pause, false],
      ],
    );
    player.sync.stop();
  }
});

test('a scrub keeps an explicit local pause that has not reached the room yet', (t) => {
  const player = fakePlayer(t, { currentTime: 10, paused: false });
  player.follow(line({ pos: 10, rate: 1 }));
  player.taken();
  player.video.paused = true;
  player.sync.noticed('pause');
  player.taken();
  player.sync.userSeeking();
  player.video.currentTime = 20;
  player.sync.noticed('seeked');
  assert.deepEqual(player.taken(), [{ kind: 'intent', pos: 20, playing: false, rolling: false }]);
});

function playerField(field: string) {
  return {
    closest: (selector: string) =>
      selector === '#movie_player' || selector.split(',').includes(field) ? ({} as Element) : null,
  };
}

test('a context menu on the scrubber cannot claim a pending synchronization seek', (t) => {
  const primary = { type: 'pointerdown', isTrusted: true, button: 0 } as MouseEvent;
  for (const event of [
    { ...primary, button: 2 },
    { ...primary, button: 1 },
    { ...primary, ctrlKey: true },
    { ...primary, defaultPrevented: true },
  ]) {
    const player = fakePlayer(t, {}, -2);
    player.follow(line({ pos: 40 }));
    if (isSeekInput(event)) player.sync.userSeeking();
    player.sync.noticed('seeked');
    assert.deepEqual(player.intents, []);
    player.sync.stop();
  }
  assert.ok(isSeekInput(primary));
});

test('keyboard changes in a player menu cannot claim an in-flight correction', (t) => {
  for (const field of [
    'select',
    '[role="menu"]',
    '[role="listbox"]',
    '[role="combobox"]',
    '[role="textbox"]',
    '.ytp-volume-slider',
    '[contenteditable=""]',
    '[contenteditable="plaintext-only"]',
  ]) {
    const player = fakePlayer(t, {}, -2);
    player.follow(line({ pos: 40 }));
    assert.deepEqual(player.taken(), [{ kind: 'seek', sec: 40 }]);
    if (isSeekGesture('youtube', playerField(field), 'ArrowRight')) player.sync.userSeeking();
    player.sync.noticed('seeked');
    assert.deepEqual(player.intents, [], field);
    player.sync.stop();
  }
  assert.ok(isSeekGesture('youtube', playerField('.ytp-progress-bar'), 'ArrowRight'));
});

test('keyboard changes in a subtitle selector do not delay the host pause', (t) => {
  const guest = fakePlayer(t, { currentTime: 10, paused: false });
  guest.follow(line({ pos: 10, rate: 1 }), { mayControl: false });
  if (isSeekGesture('youtube', playerField('select'), 'ArrowLeft')) guest.sync.userSeeking();
  guest.follow(line({ seq: 2, pos: 10 }), { mayControl: false });
  assert.equal(guest.video.paused, true);
});

test('keyboard changes inside a Disney+ subtitle control stay local', (t) => {
  const player = fakePlayer(t, {}, -2);
  player.follow(line({ pos: 40 }));
  const host = {
    closest: (selector: string) =>
      selector.split(',').includes('disney-web-player') ? ({} as Element) : null,
    shadowRoot: { activeElement: playerField('select') as Element },
  };
  if (isSeekGesture('disneyplus', host, 'ArrowRight')) player.sync.userSeeking();
  player.sync.noticed('seeked');
  assert.deepEqual(player.intents, []);
  host.shadowRoot.activeElement = playerField('[role="slider"]') as Element;
  assert.ok(isSeekGesture('disneyplus', host, 'ArrowRight'));
  const timeline = {
    closest: (selector: string) =>
      selector.split(',').includes('progress-bar') ? ({} as Element) : host.closest(selector),
    shadowRoot: { activeElement: playerField('input') as Element },
  };
  assert.ok(isSeekGesture('disneyplus', timeline, 'ArrowRight'));
});

test('Netflix native seeks remain authoritative during an automatic catch-up', (t) => {
  const controls = [
    '[data-uia="timeline"]',
    '[data-uia="control-back10"]',
    '[data-uia="control-forward10"]',
  ];
  for (const control of controls) {
    const target = {
      closest: (selector: string) =>
        selector.split(', ').some((part) => part === '.watch-video' || part === control)
          ? ({} as Element)
          : null,
    };
    const player = fakePlayer(t, { currentTime: 100, paused: false });
    player.follow(line({ pos: 110, rate: 1 }));
    player.taken();
    if (isSeekGesture('netflix', target)) player.sync.userSeeking();
    player.video.currentTime = 200;
    player.sync.noticed('seeked');
    assert.deepEqual(player.taken(), [{ kind: 'intent', pos: 200, playing: true, rolling: true }]);
  }
  const root = {
    closest: (selector: string) => (selector === '.watch-video' ? ({} as Element) : null),
  };
  assert.equal(isSeekGesture('netflix', root, 'ArrowLeft'), true);
  assert.equal(isSeekGesture('netflix', root, 'ArrowRight'), true);
  assert.equal(isSeekGesture('netflix', root, ' '), false);
  assert.equal(
    isSeekGesture('netflix', root),
    false,
    'an unrelated control does not start a scrub',
  );
  assert.equal(isSeekGesture('netflix', { closest: () => null }, 'ArrowRight'), false);
  assert.equal(
    isSeekGesture('netflix', { closest: () => ({}) as Element }, 'ArrowRight'),
    false,
    'editing text stays local',
  );
});

const say = (was: Room, next: Room, at: number) =>
  describeRoomChange(viewOf(was, 1, at), viewOf(next, 2, at), 'me');
const play = (room: Room, id: string, pos: number, at: number) =>
  step(
    room,
    { kind: 'intent', id, intent: { mediaId: MOVIE, pos, playing: true, rolling: false, at } },
    at,
  );

test('a hold names the waiting player and only an announced wait gets a resume message', () => {
  const start = sesh();
  // Sam buffers while paused; pressing play then waits for Sam, not for whoever pressed.
  const buffering = step(start, { kind: 'wait', id: 'sam', wait: 'buffering' }, 1_000);
  const pressed = play(buffering, 'me', 40, 2_000);
  assert.equal(pressed.timeline.hold, true);
  assert.deepEqual(say(buffering, pressed, 2_000), ['Waiting for Sam to catch up']);
  const caughtUp = step(pressed, { kind: 'wait', id: 'sam', wait: null }, 3_000);
  assert.deepEqual(say(pressed, caughtUp, 3_000), ['Playback resumed']);

  // A seek lines everyone up and starts again without a second line.
  const playing = play(start, 'me', 40, 1_000);
  const seeked = play(playing, 'sam', 700, 5_000);
  assert.deepEqual(say(playing, seeked, 5_000), ['Sam skipped ahead to 11:40']);
  let lined = step(seeked, { kind: 'ready', id: 'me', seq: seeked.timeline.seq }, 5_400);
  lined = step(lined, { kind: 'ready', id: 'sam', seq: seeked.timeline.seq }, 5_600);
  assert.equal(lined.timeline.rate, 1);
  assert.deepEqual(say(seeked, lined, 5_600), []);
});

test('a lone viewer sees why play is held until a dropped friend returns or expires', () => {
  const playing = play(sesh(), 'me', 40, 1_000);
  const lost = step(playing, { kind: 'lost', id: 'sam' }, 2_000);
  const at = 2_000 + DROP_OUT_AFTER;
  const held = step(lost, { kind: 'tick' }, at);
  assert.equal(held.timeline.hold, true);
  const status = { title: 'Playback paused', detail: 'Sam disconnected.' };
  assert.deepEqual(playbackStatus(viewOf(held, 1, at), 'me', false), status);
  assert.equal(playbackStatus(viewOf(held, 1, at), 'me', true).title, 'Reconnecting…');
  const pressed = play(held, 'me', held.timeline.pos, at + 1);
  assert.deepEqual(playbackStatus(viewOf(pressed, 2, at + 1), 'me', false), status);

  const back = step(pressed, { kind: 'join', id: 'sam', name: 'Sam', key: 'sam' }, at + 2);
  assert.equal(back.timeline.rate, 1);
  assert.equal(playbackStatus(viewOf(back, 3, at + 2), 'me', false).title, '2 watching together');
  assert.deepEqual(say(pressed, back, at + 2), ['Sam is back', 'Playback resumed']);
  const newcomer = step(pressed, { kind: 'join', id: 'ana', name: 'Ana', key: 'ana' }, at + 2);
  assert.deepEqual(say(pressed, newcomer, at + 2), ['Ana joined']);

  const expiry = 2_000 + RECONNECT_GRACE;
  const expired = step(pressed, { kind: 'tick' }, expiry);
  assert.equal(expired.timeline.hold, false);
  assert.equal(expired.timeline.rate, 0);
  assert.equal(playbackStatus(viewOf(expired, 3, expiry), 'me', false).title, '1 watching');
  assert.equal(play(expired, 'me', expired.timeline.pos, expiry + 1).timeline.rate, 1);
  assert.deepEqual(say(pressed, expired, expiry), ['Sam left', 'Press play to continue']);
  assert.deepEqual(
    describeRoomChange(viewOf(pressed, 2, at), viewOf(expired, 3, expiry), 'me', true),
    ['Sam left'],
  );
  const ad = step(pressed, { kind: 'wait', id: 'me', wait: 'ad' }, at + 2);
  assert.equal(playbackStatus(viewOf(ad, 3, at + 2), 'me', false).title, 'Your ad is playing');
  assert.deepEqual(say(ad, step(ad, { kind: 'tick' }, expiry), expiry), ['Sam left']);
});

test('the chat offers to continue past an ad only to someone who can', () => {
  const ad = step(play(sesh(), 'me', 40, 1_000), { kind: 'wait', id: 'sam', wait: 'ad' }, 2_000);
  const view = viewOf(ad, 1, 2_000);
  assert.equal(adContinuation(view, 'me')?.label, 'Continue without Sam');
  assert.equal(adContinuation(view, 'sam')?.label, 'Continue without me');
  // An older host would refuse the press.
  assert.equal(adContinuation({ ...view, canContinue: undefined }, 'me'), null);
  const hosted = { ...view, control: 'host' as const };
  assert.ok(adContinuation(hosted, view.hostId!));
  const guest = view.members.find((each) => each.id !== view.hostId)!.id;
  assert.equal(adContinuation(hosted, guest), null);

  const on = step(ad, { kind: 'continue', id: 'me', seq: ad.timeline.seq }, 9_000);
  assert.equal(adContinuation(viewOf(on, 2, 9_000), 'me'), null);
  assert.deepEqual(say(ad, on, 9_000), ['Playing on. Sam will catch up']);
});

test('a dropout during a wait never blames the friend for a seek or repeats the pause', () => {
  const playing = play(sesh(), 'me', 40, 1_000);
  const lost = step(playing, { kind: 'lost', id: 'sam' }, 2_000);
  const at = 2_000 + DROP_OUT_AFTER;
  for (const wait of ['ad', 'buffering'] as const) {
    const waiting = step(lost, { kind: 'wait', id: 'me', wait }, 3_000);
    const held = step(waiting, { kind: 'tick' }, at);
    assert.deepEqual(say(lost, waiting, 3_000), [
      wait === 'ad' ? 'Waiting for your ad to finish' : 'Waiting for you to catch up',
    ]);
    assert.deepEqual(say(waiting, held, at), ['Sam dropped out']);
    assert.deepEqual(say(held, play(held, 'me', 5, at + 1), at + 1), ['You went back to 0:05']);

    // Older rooms kept the movie clock running through this wait until the dropout.
    const restored = { ...waiting, timeline: lost.timeline };
    assert.deepEqual(say(restored, step(restored, { kind: 'tick' }, at), at), [
      'Sam dropped out',
      'Paused until Sam is back',
    ]);
  }
});

test('dropouts explain a hold only once a single viewer remains', () => {
  const group = step(sesh(), { kind: 'join', id: 'ana', name: 'Ana', key: 'ana' }, 0);
  const lost = step(play(group, 'me', 40, 1_000), { kind: 'lost', id: 'ana' }, 2_000);
  const at = 2_000 + DROP_OUT_AFTER;
  const two = step(lost, { kind: 'tick' }, at);
  const title = (room: Room) => playbackStatus(viewOf(room, 1, at + 1), 'me', false).title;
  assert.equal(title(play(two, 'me', 700, at + 1)), '2 watching together');
  const ad = step(two, { kind: 'wait', id: 'sam', wait: 'ad' }, at + 1);
  assert.equal(title(ad), 'Sam’s watching an ad');
  const buffering = step(two, { kind: 'wait', id: 'sam', wait: 'buffering' }, at + 1);
  assert.equal(title(buffering), 'Waiting for video');

  const last = step(two, { kind: 'lost', id: 'sam' }, at + 1);
  const later = at + 1 + DROP_OUT_AFTER;
  const held = step(last, { kind: 'tick' }, later);
  assert.deepEqual(playbackStatus(viewOf(held, 2, later), 'me', false), {
    title: 'Playback paused',
    detail: '2 viewers disconnected.',
  });
});

test('someone watching alone is told about their own skips, not about the room following them', () => {
  // The room opened where the video was when hosting began, and it played on since.
  const alone = play(step(sesh(), { kind: 'leave', id: 'sam' }, 0), 'me', 40, 1_000);
  const move = (pos: number, press: { pressId?: string }) =>
    step(
      alone,
      {
        kind: 'intent',
        id: 'me',
        intent: { mediaId: MOVIE, pos, playing: true, rolling: true, at: 20_000, ...press },
      },
      20_000,
    );
  for (const pos of [90, 40]) assert.deepEqual(say(alone, move(pos, {}), 20_000), []);
  assert.deepEqual(say(alone, move(90, { pressId: 'skip' }), 20_000), [
    'You skipped ahead to 1:30',
  ]);
});

test('a friend joining someone alone in an ad or a stall is a wait, not a jump back', () => {
  for (const [wait, told] of [
    ['ad', 'Waiting for your ad to finish'],
    ['buffering', 'Waiting for you to catch up'],
  ] as const) {
    const playing = play(step(sesh(), { kind: 'leave', id: 'sam' }, 0), 'me', 40, 1_000);
    const alone = step(playing, { kind: 'wait', id: 'me', wait }, 20_000);
    const joined = step(alone, { kind: 'join', id: 'ana', name: 'Ana', key: 'ana' }, 30_000);
    // The room holds where the wait began, ten seconds back.
    assert.equal(joined.timeline.pos, positionAt(alone.timeline, 20_000));
    assert.deepEqual(say(alone, joined, 30_000), ['Ana joined', told]);
    // Going back while waiting is still told as one.
    const back = play(joined, 'me', 5, 31_000);
    assert.deepEqual(say(joined, back, 31_000), ['You went back to 0:05']);
  }
});

test('a second wait ending does not hide a player who already timed out', () => {
  let room = step(sesh(), { kind: 'join', id: 'ana', name: 'Ana', key: 'ana' }, 0);
  room = play(room, 'me', 40, 1_000);
  room = step(room, { kind: 'wait', id: 'sam', wait: 'buffering' }, 2_000);
  room = step(room, { kind: 'wait', id: 'ana', wait: 'ad' }, 3_000);
  const at = 2_000 + WAIT_LIMIT.buffering;
  const held = step(room, { kind: 'tick' }, at);
  assert.equal(held.timeline.hold, true);
  const status = playbackStatus(viewOf(held, 1, at), 'me', false);
  assert.equal(status.title, 'Ana’s watching an ad');
  assert.equal(status.detail, 'Waiting to resume.');
  const clear = step(held, { kind: 'wait', id: 'ana', wait: null }, at + 1);
  assert.deepEqual(say(held, clear, at + 1), ['Playing on. Sam will catch up']);
  const later = 3_000 + WAIT_LIMIT.ad;
  const expired = step(held, { kind: 'tick' }, later);
  assert.deepEqual(say(held, expired, later), ['Playing on. 2 people are catching up']);
});

test('the chat is honest when the room stops waiting, and when play is pressed into a wait', () => {
  const start = sesh();
  const playing = play(start, 'me', 40, 1_000);
  const held = step(playing, { kind: 'wait', id: 'sam', wait: 'buffering' }, 5_000);
  // Sam never recovers: the room plays on, and nobody is told Sam is ready.
  const gaveUp = step(held, { kind: 'tick' }, 5_000 + WAIT_LIMIT.buffering);
  assert.equal(gaveUp.timeline.rate, 1);
  assert.deepEqual(say(held, gaveUp, 5_000 + WAIT_LIMIT.buffering), [
    'Playing on. Sam will catch up',
  ]);
  // The same from Sam's side.
  assert.deepEqual(
    describeRoomChange(
      viewOf(held, 1, 5_000),
      viewOf(gaveUp, 2, 5_000 + WAIT_LIMIT.buffering),
      'sam',
    ),
    ['Playing on. Your video will catch up'],
  );

  // Pressing play while the room waits keeps it paused, and says what for.
  const again = play(held, 'me', held.timeline.pos, 6_000);
  assert.equal(again.timeline.rate, 0);
  assert.deepEqual(say(held, again, 6_000), ['Still waiting for Sam to catch up']);
  // Sam, who didn't press, hears nothing new.
  assert.deepEqual(describeRoomChange(viewOf(held, 1, 5_000), viewOf(again, 2, 6_000), 'sam'), []);

  let alone = step(playing, { kind: 'lost', id: 'sam' }, 2_000);
  alone = step(alone, { kind: 'tick' }, 2_000 + DROP_OUT_AFTER);
  const pressed = play(alone, 'me', alone.timeline.pos, 14_000);
  assert.deepEqual(say(alone, pressed, 14_000), ['Still paused until Sam is back']);
});

test('a page always tells its first reading, so a reload mid-ad releases the room', (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'] });
  const told: Array<string | null> = [];
  let ad = false;
  const stop = watchWaits({
    video: () => null,
    hidden: () => false,
    ad: () => ad,
    report(wait) {
      told.push(wait);
    },
  });
  t.mock.timers.tick(250);
  assert.deepEqual(told, [null]);
  t.mock.timers.tick(1_000);
  assert.deepEqual(told, [null]);
  ad = true;
  t.mock.timers.tick(250);
  ad = false;
  t.mock.timers.tick(250);
  assert.deepEqual(told, [null, 'ad', null]);
  stop();
});

test('a quick pause and scheduled resume do not inherit a previous play retry timer', (t) => {
  const p = fakePlayer(t);
  p.follow(line({ rate: 1 }));
  assert.deepEqual(p.taken(), [{ kind: 'play' }]);
  p.sync.noticed('play');
  p.advance(100);
  p.follow(line({ seq: 2, pos: 0.1, at: 100 }));
  assert.deepEqual(p.taken(), [{ kind: 'pause' }]);
  p.sync.noticed('pause');
  p.follow(line({ seq: 3, pos: 0.1, at: 350, rate: 1 }));
  p.advance(249);
  assert.deepEqual(p.taken(), []);
  p.advance(1);
  assert.deepEqual(p.taken(), [{ kind: 'play' }]);
});

test('a pending start follows clock corrections even with the same timeline sequence', (t) => {
  const p = fakePlayer(t);
  const cue = line({ rate: 1, at: 500 });
  p.follow(cue);
  p.advance(100);
  p.sync.follow({ line: cue, offset: 149.5, mayControl: true, alone: false });
  p.advance(250);
  assert.deepEqual(p.taken(), []);
  p.advance(1);
  assert.deepEqual(p.taken(), [{ kind: 'play' }]);
});

test('an ad landing needs playable content or progress before resuming', () => {
  const ad = checkWait(notWaiting, null, true, 0);
  const video = {
    paused: true,
    ended: false,
    currentTime: 45,
    readyState: 2,
    buffered: { length: 0, start: () => 0, end: () => 0 },
  };
  const loading = checkWait(ad, video, false, 250);
  assert.equal(loading.wait, 'buffering');
  const buffered = { length: 1, start: () => 44, end: () => 49 };
  assert.equal(checkWait(loading, { ...video, buffered }, false, 500).wait, null);
  const autoplay = { ...video, paused: false };
  const autoplayLoading = checkWait(ad, autoplay, false, 250);
  assert.equal(autoplayLoading.wait, 'buffering');
  assert.equal(checkWait(ad, { ...autoplay, buffered }, false, 250).wait, null);
  assert.equal(
    checkWait(autoplayLoading, { ...autoplay, currentTime: 45.25 }, false, 500).wait,
    null,
  );
  assert.equal(checkWait(loading, { ...video, ended: true }, false, 500).wait, null);
  assert.equal(checkWait(ad, null, false, 250).wait, null);
});

test('a persistent small lead gets one gentle correction per timeline', (t) => {
  const p = fakePlayer(t, { currentTime: 10.06, paused: false });
  p.follow(line({ pos: 10, rate: 1 }));
  const sample = (drift: number) => {
    p.advance(250);
    p.video.currentTime = 10 + Date.now() / 1000 + drift;
    p.sync.tick();
  };
  for (let i = 0; i < 3; i++) sample(0.06);
  assert.deepEqual(p.taken(), []);
  sample(0.06);
  assert.deepEqual(p.taken(), [{ kind: 'rate', rate: 0.975 }]);
  sample(0.01);
  assert.deepEqual(p.taken(), [{ kind: 'rate', rate: 1 }]);
  for (let i = 0; i < 8; i++) sample(0.06);
  assert.deepEqual(p.taken(), []);
  p.follow(line({ seq: 2, pos: 10, rate: 1 }));
  for (let i = 0; i < 6; i++) sample(-0.06);
  assert.deepEqual(p.taken(), [{ kind: 'rate', rate: 1.025 }]);
});

test('coarse clock readings and a suspended tab never qualify as sustained drift', (t) => {
  const p = fakePlayer(t, { currentTime: 10.05, paused: false });
  p.follow(line({ pos: 10, rate: 1 }));
  for (let i = 0; i < 16; i++) {
    p.advance(250);
    p.video.currentTime = 10 + Date.now() / 1000 + (i % 2 ? 0.05 : -0.05);
    p.sync.tick();
  }
  p.advance(2_000);
  p.sync.tick();
  p.hide();
  for (let i = 0; i < 8; i++) {
    p.advance(250);
    p.sync.tick();
  }
  assert.deepEqual(p.taken(), []);
});

test('a fine correction stops when rounded clocks cross the target', (t) => {
  const player = fakePlayer(t, { currentTime: 100, paused: false });
  player.follow(line({ pos: 100.041, rate: 1 }));
  // Start perfectly in sync. At a 250 ms cadence, rounding both clocks to
  // 100 ms can turn a 41 ms apparent lag into a 59 ms lead after a nudge.
  let mediaMs = 100_041;
  let rate = 1;
  const rates: number[] = [];
  for (let elapsed = 250; elapsed <= 20_000; elapsed += 250) {
    mediaMs += 250 * rate;
    const now = Math.round(elapsed / 100) * 100;
    t.mock.timers.tick(now - Date.now());
    player.video.currentTime = Math.round(mediaMs / 100) / 10;
    player.sync.tick();
    for (const call of player.taken()) {
      if (call.kind !== 'rate') assert.fail(`Unexpected ${call.kind}`);
      rate = call.rate;
      rates.push(rate);
    }
  }
  assert.deepEqual(rates, [1.025, 1]);
  player.sync.stop();
});

test('ten players start and recover together across an ad, buffering and a rejoin', (t) => {
  const players = Array.from({ length: 10 }, (_, i) => ({
    id: `player-${i}`,
    ...fakePlayer(t, { currentTime: i }),
  }));
  t.after(() => {
    for (const player of players) player.sync.stop();
  });
  let room = openRoom(
    'QA234DEFGH',
    { service: 'netflix', mediaId: MOVIE, title: '', control: 'everyone', playing: false, pos: 0 },
    Date.now(),
  );
  const dispatch = (input: RoomInput) => {
    room = step(room, input, Date.now());
  };
  const check = (paused: boolean, pos: number) => {
    for (const { video, id, intents } of players) {
      assert.equal(video.paused, paused, id);
      assert.equal(video.currentTime, pos, id);
      assert.equal(intents.length, 0, id);
    }
  };
  const startTogether = (pos: number) => {
    const { timeline } = viewOf(room, 1, Date.now());
    assert.equal(timeline.rate, 1);
    assert.equal(timeline.at - Date.now(), 900);
    // Different arrival times, one deadline. All players share the test clock.
    for (const player of players) {
      t.mock.timers.tick(10);
      player.follow(timeline);
    }
    t.mock.timers.tick(timeline.at - Date.now() - 1);
    check(true, pos);
    t.mock.timers.tick(1);
    check(false, pos);
  };

  for (const { id } of players) {
    dispatch({ kind: 'join', id, name: id, key: id });
    dispatch({ kind: 'measure', id, roundTrip: id === 'player-9' ? 1_200 : 100 });
  }
  assert.equal(room.members.length, 10);
  dispatch({
    kind: 'intent',
    id: 'player-0',
    intent: { mediaId: MOVIE, pos: 80, playing: true, rolling: false, at: Date.now() },
  });
  const cue = room.timeline;
  for (const player of players) player.follow(cue);
  for (const player of players) {
    t.mock.timers.tick(5);
    assert.deepEqual(player.taken(), [{ kind: 'seek', sec: 80 }]);
    player.sync.noticed('seeked');
    player.sync.tick();
    assert.deepEqual(player.taken(), [{ kind: 'ready', seq: cue.seq }]);
    assert.equal(room.timeline.hold, true);
    dispatch({ kind: 'ready', id: player.id, seq: cue.seq });
  }
  startTogether(80);

  t.mock.timers.tick(1_000);
  for (const player of players) player.video.currentTime += 1;
  dispatch({ kind: 'wait', id: 'player-1', wait: 'ad' });
  for (const player of players) player.follow(room.timeline);
  check(true, 81);
  dispatch({ kind: 'wait', id: 'player-9', wait: 'buffering' });
  players[4]!.sync.stop();
  dispatch({ kind: 'lost', id: 'player-4' });
  t.mock.timers.tick(2_000);
  dispatch({ kind: 'join', id: 'player-4', name: 'Returning', key: 'new-key' });
  assert.equal(room.members.length, 10);
  dispatch({ kind: 'wait', id: 'player-1', wait: null });
  for (const player of players) player.follow(room.timeline);
  t.mock.timers.tick(1_000);
  check(true, 81);
  dispatch({ kind: 'wait', id: 'player-9', wait: null });
  startTogether(81);
});

// Replay one failure with WATCHSESH_SYNC_SEED=<seed>. Increase WATCHSESH_SYNC_SEEDS
// for a longer local run. All players advance on one synthetic clock.
test('ten players converge after overlapping transport changes and delayed deliveries', (t) => {
  for (const seed of playbackSeeds('SYNC', 128, 1_024)) exerciseRoom(t, seed);
});

function exerciseRoom(t: TestContext, seed: number): void {
  let state = seed;
  const draw = (n: number) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state / 0x1_0000_0000) * n);
  };
  const players = Array.from({ length: 10 }, (_, i) => ({
    ...fakePlayer(t, { currentTime: draw(60) }, (draw(41) - 20) / 1000),
    id: `viewer-${i}`,
    delay: 25 + draw(8) * 25,
    offset: 0,
    speed: 1,
    online: true,
    generation: 0,
  }));
  type Peer = (typeof players)[number];
  const origin = Date.now();
  let room = openRoom(
    'QA234DEFGH',
    { service: 'netflix', mediaId: MOVIE, title: '', control: 'everyone', playing: false, pos: 0 },
    origin,
  );
  const history: string[] = [];
  let withholdReady = false;
  const pending: { due: number; run: () => void }[] = [];
  function later(peer: Peer, ms: number, run: () => void) {
    const generation = peer.generation;
    pending.push({
      due: Date.now() + ms,
      run: () => {
        if (peer.online && peer.generation === generation) run();
      },
    });
  }
  function deliver(peer: Peer, timeline: Timeline) {
    const follow = () =>
      peer.sync.follow({ line: timeline, offset: peer.offset, mayControl: true, alone: false });
    later(peer, peer.delay + draw(60), follow);
    // A delayed duplicate can reach the tab after a newer timeline.
    if (draw(4) === 0) later(peer, 500 + draw(500), follow);
  }
  function apply(input: RoomInput) {
    const before = room.timeline.seq;
    room = step(room, input, Date.now());
    if (before !== room.timeline.seq) {
      for (const peer of players) if (peer.online) deliver(peer, room.timeline);
    }
    if (input.kind !== 'ready' && input.kind !== 'measure')
      history.push(`${Date.now() - origin}ms ${JSON.stringify(input)}`);
  }
  function join(peer: Peer) {
    peer.online = true;
    apply({ kind: 'join', id: peer.id, name: peer.id, key: peer.id });
    apply({ kind: 'measure', id: peer.id, roundTrip: 2 * peer.delay });
    deliver(peer, room.timeline);
  }
  function advance(ms: number) {
    for (let elapsed = 0; elapsed < ms; elapsed += 25) {
      for (const peer of players) {
        if (!peer.video.paused) peer.video.currentTime += 0.025 * peer.speed;
      }
      t.mock.timers.tick(25);
      for (let i = 0; i < pending.length;) {
        if (pending[i]!.due <= Date.now()) pending.splice(i, 1)[0]!.run();
        else i++;
      }
      if (room.cue && room.cue.until <= Date.now()) apply({ kind: 'tick' });
      for (const peer of players) {
        if (!peer.online) continue;
        if ((Date.now() - origin) % 250 === 0) peer.sync.tick();
        if (!peer.calls.length) continue;
        for (const call of peer.taken()) {
          if (call.kind === 'seek') {
            later(peer, 25 + draw(300), () => peer.sync.noticed('seeked'));
          } else if (call.kind === 'ready') {
            // Sometimes the room must rely on its cue deadline.
            if (withholdReady && peer === players[0]) continue;
            later(peer, peer.delay, () => apply({ kind: 'ready', id: peer.id, seq: call.seq }));
          } else if (call.kind === 'rate') peer.speed = call.rate;
          else if (call.kind === 'intent') assert.fail(`${peer.id} echoed a remote command`);
          else peer.sync.noticed(call.kind);
        }
      }
    }
  }
  function press(playing: boolean, pos: number) {
    apply({
      kind: 'intent',
      id: players[0]!.id,
      intent: { mediaId: MOVIE, playing, rolling: false, pos, at: Date.now() },
    });
  }
  function check(playing: boolean, target: number) {
    assert.equal(room.timeline.hold, false);
    assert.equal(room.timeline.rate, playing ? 1 : 0);
    assert.equal(room.timeline.pos, target);
    assert.equal(room.cue, null);
    assert.equal(room.members.length, 10);
    assert.ok(room.members.every((m) => m.wait === null && m.goneSince === null));
    const expected = positionAt(room.timeline, Date.now());
    for (const peer of players) {
      assert.equal(peer.video.paused, !playing, peer.id);
      const drift = Math.abs(peer.video.currentTime - expected);
      assert.ok(drift <= 0.1, `${peer.id} drifted ${drift}s`);
      assert.equal(peer.intents.length, 0, peer.id);
    }
  }

  try {
    for (const peer of players) join(peer);
    history.length = 0;
    for (let round = 0; round < 3; round++) {
      const guests = players.slice(1);
      const pick = () => guests.splice(draw(guests.length), 1)[0]!;
      const first = pick();
      const second = pick();
      const lost = pick();
      const adFirst = draw(2) === 0;
      const seekFirst = draw(2) === 0;
      const target = 100 + draw(1_200);
      withholdReady = draw(4) === 0;
      for (const peer of players) peer.offset = draw(81) - 40;
      press(true, target + 60);
      advance(25 + draw(1_800));
      apply({ kind: 'wait', id: first.id, wait: adFirst ? 'ad' : 'buffering' });
      advance(25 + draw(375));
      if (seekFirst) press(true, target);
      apply({ kind: 'wait', id: second.id, wait: adFirst ? 'buffering' : 'ad' });
      if (!seekFirst) press(true, target);
      advance(25 + draw(475));
      lost.online = false;
      lost.generation++;
      lost.sync.stop();
      lost.video.paused = true;
      apply({ kind: 'lost', id: lost.id });
      const pause = draw(3) === 0;
      if (pause) press(false, target);
      const early = draw(2) ? first : second;
      const late = early === first ? second : first;
      apply({ kind: 'wait', id: early.id, wait: null });
      advance(750 + draw(750));
      assert.equal(room.timeline.rate, 0, 'one wait still active');
      for (const peer of players) assert.ok(peer.video.paused, peer.id);
      if (draw(2)) join(lost);
      apply({ kind: 'wait', id: late.id, wait: null });
      advance(100 + draw(650));
      if (!lost.online) join(lost);
      // A fresh clock sample may retime a scheduled start without changing its sequence.
      for (const peer of players) {
        peer.offset = 0;
        deliver(peer, room.timeline);
      }
      // All healthy decoders should be in the right transport state after
      // the cue timeout, even if a late rejoin is still correcting its drift.
      advance(4_000);
      assert.equal(room.cue, null);
      for (const peer of players) assert.equal(peer.video.paused, pause, peer.id);
      // A gap just under the 1.5 s seek threshold closes at up to 10% extra speed.
      advance(14_000);
      check(!pause, target);
      if (pause) {
        press(true, target);
        advance(1_500);
        check(true, target);
      }
    }
  } catch (cause) {
    throw new Error(`WATCHSESH_SYNC_SEED=${seed}\n${history.join('\n')}`, { cause });
  } finally {
    for (const peer of players) peer.sync.stop();
  }
}

test('a clock reading that waited behind room work keeps the room clock unbiased', () => {
  // 20 ms each way, then 400 ms queued on the server before it read its clock.
  const clock = new RoomClock();
  clock.observe(10_420, 1_000, 1_440, 10_020);
  assert.equal(clock.roundTrip, 40);
  assert.equal(clock.offset, 9_000);
  // Without the arrival stamp the same reading is 200 ms off and looks like a slow network.
  const unstamped = new RoomClock();
  unstamped.observe(10_420, 1_000, 1_440);
  assert.equal(unstamped.offset, 9_200);
});
