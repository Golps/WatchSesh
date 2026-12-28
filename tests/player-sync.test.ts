import assert from 'node:assert/strict';
import test from 'node:test';
import { openRoom, playbackSource, step, type RoomInput } from '../packages/shared/src/index';
import {
  PlayerSync,
  type SyncHooks,
  type VideoState,
} from '../apps/extension/src/player/player-sync';

function player(playing = true, gesture?: () => boolean) {
  let video: VideoState = {
    currentTime: playing ? 100 : 0,
    paused: !playing,
    muted: true,
    volume: 1,
    seeking: false,
  };
  let hidden = false;
  const seeks: number[] = [];
  const intents: { pos: number; playing: boolean }[] = [];
  const sync = new PlayerSync(
    () => video,
    {
      play: () => {
        video.paused = false;
      },
      pause: () => {
        video.paused = true;
      },
      setRate: () => undefined,
      seek: (sec) => {
        seeks.push(sec);
        video.currentTime = sec;
      },
    },
    {
      intent: ({ pos, playing: play }) => intents.push({ pos, playing: play }),
      ready: () => undefined,
    },
    () => hidden,
    gesture,
  );
  const follow: Parameters<PlayerSync['follow']>[0] = {
    source: { code: 'QA234DEFGH', mediaId: '81234567', since: 0 },
    line: {
      seq: 1,
      mediaId: '81234567',
      title: '',
      at: Date.now(),
      pos: playing ? 100 : 30,
      rate: playing ? 1 : 0,
      hold: false,
      by: null,
    },
    mayControl: true,
    alone: false,
    offset: 0,
  };
  sync.follow(follow);
  return {
    sync,
    follow,
    video,
    seeks,
    intents,
    hide: () => (hidden = true),
    show: () => (hidden = false),
    replace: (next: VideoState = { ...video, currentTime: 0 }) => {
      video = next;
      sync.decoderChanged();
      return video;
    },
  };
}

test('ad exit pauses before seeking and keeps the provider clock local', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 0 });
  for (const order of ['held', 'scheduled', 'missing pause event', 'scrub']) {
    const video: VideoState = {
      currentTime: 1,
      paused: false,
      muted: false,
      volume: 1,
    };
    let ad = true;
    const calls: string[] = [];
    const intents: number[] = [];
    const sync = new PlayerSync(
      () => (ad ? null : video),
      {
        pause: () => calls.push('pause'),
        play: () => {
          calls.push('play');
          video.paused = false;
        },
        seek: (pos) => {
          assert.ok(video.paused, 'positioning must not rewind a running decoder');
          calls.push('seek');
          video.currentTime = pos;
        },
        setRate: () => undefined,
      },
      {
        ready: () => calls.push('ready'),
        intent: ({ pos }) => intents.push(pos),
      },
      () => false,
      () => false,
    );
    const held: Parameters<PlayerSync['follow']>[0] = {
      line: {
        seq: 2,
        mediaId: '81234567',
        title: '',
        pos: 46.9,
        at: Date.now(),
        rate: 0,
        hold: true,
        by: 'peer',
      },
      source: { code: 'QA234DEFGH', mediaId: '81234567', since: 0 },
      offset: 0,
      alone: false,
      mayControl: true,
    };
    const start: typeof held = {
      ...held,
      line: { ...held.line, seq: 3, at: Date.now() + 800, rate: 1, hold: false },
    };
    sync.follow(held);
    // A seek shortcut during the ad cannot claim the first content timestamp.
    if (order === 'missing pause event') sync.userSeeking();
    sync.noticed('seeked');
    assert.equal(calls.length, 0);
    ad = false;
    video.currentTime = 48.224;
    sync.noticed('play');
    assert.deepEqual(calls, ['pause']);
    t.mock.timers.tick(200);
    if (order === 'scheduled') sync.follow(start);
    video.currentTime = 48.424;
    // A queued provider event, before Pause took effect.
    sync.noticed('seeked');
    assert.deepEqual(intents, []);
    const onlyPauses = calls.every((call) => call === 'pause');
    assert.ok(onlyPauses);
    if (order === 'scrub') {
      sync.userSeeking();
      video.currentTime = 12;
      sync.noticed('seeked');
      video.paused = true;
      sync.noticed('pause');
      assert.deepEqual(intents, [12]);
      assert.equal(video.currentTime, 12);
      sync.stop();
      continue;
    }
    t.mock.timers.tick(125);
    video.paused = true;
    if (order === 'missing pause event') {
      sync.tick();
    } else {
      sync.noticed('pause');
    }
    assert.equal(video.currentTime, 46.9);
    assert.equal(calls.at(-1), 'seek');
    t.mock.timers.tick(300);
    sync.noticed('seeked');
    if (order !== 'scheduled') {
      assert.equal(calls.at(-1), 'ready');
      sync.follow(start);
    }
    assert.ok(video.paused);
    t.mock.timers.tick(175);
    sync.noticed('play');
    assert.equal(video.paused, false);
    const motion = calls.filter((call) => call === 'play' || call === 'seek');
    assert.deepEqual(motion, ['seek', 'play']);
    assert.deepEqual(intents, []);
    sync.stop();
  }
});

test('autoplay after a decoder seek cannot restart a held room', () => {
  const p = player(false, () => true);
  p.sync.noticed('seeked');
  p.sync.follow({ ...p.follow, line: { ...p.follow.line, seq: 2, hold: true } });
  const current = p.replace();
  p.sync.tick();
  p.sync.noticed('seeked');
  // The browser still reports a recent gesture when canplay triggers autoplay.
  current.paused = false;
  p.sync.noticed('play');
  assert.deepEqual(p.intents, []);
  assert.equal(current.paused, true);
  p.sync.stop();
});

test('a trusted seek can land while the tab sleeps, before or after the first tick', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 0 });
  for (const first of ['tick', 'seeked', 'seeking']) {
    const p = player();
    p.sync.userSeeking();
    p.video.seeking = true;
    p.sync.noticed('seeking');
    p.video.paused = true;
    p.hide();
    t.mock.timers.tick(6_000);
    p.show();
    if (first === 'seeking') p.sync.tick();
    p.video.currentTime = 380;
    p.video.seeking = false;
    if (first === 'tick') p.sync.tick();
    p.sync.noticed('pause');
    p.sync.noticed('seeked');
    assert.deepEqual(p.intents, [{ pos: 380, playing: true }], first);
    assert.deepEqual(p.seeks, [], first);
    p.sync.stop();
  }
});

test('a slept-through no-op or missing seeked does not suppress later controls', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 0 });
  for (const seeking of [true, false]) {
    const p = player();
    p.sync.userSeeking();
    p.video.seeking = seeking;
    p.sync.tick();
    p.hide();
    t.mock.timers.tick(6_000);
    p.show();
    p.video.seeking = false;
    p.video.currentTime = 106;
    p.sync.tick();
    t.mock.timers.tick(500);
    p.video.currentTime += 0.5;
    p.sync.tick();
    p.video.paused = true;
    p.sync.noticed('pause');
    assert.deepEqual(p.intents, [{ pos: 106.5, playing: false }]);
    p.sync.stop();
  }
});

test('a new paused decoder can position once for the same instruction', () => {
  const p = player(false);
  p.sync.noticed('seeked');
  p.sync.tick();
  assert.deepEqual(p.seeks, [30]);
  p.replace();
  p.sync.tick();
  p.sync.noticed('seeked');
  p.sync.tick();
  assert.deepEqual(p.seeks, [30, 30]);
  assert.deepEqual(p.intents, []);
  p.sync.stop();
});

test('a seek cannot carry into a new room, visit or control grant', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 0 });
  for (const change of ['grant', 'revoke', 'room', 'rejoin', 'title', 'revisit']) {
    for (const rolling of [false, true]) {
      const p = player();
      const restricted = { ...p.follow, mayControl: false };
      if (change === 'grant') p.sync.follow(restricted);
      p.sync.userSeeking();
      p.video.seeking = true;
      if (!rolling) p.sync.noticed('seeking');
      p.video.paused = !rolling;
      p.hide();
      t.mock.timers.tick(6_000);
      if (change === 'revoke') p.sync.follow(restricted);
      if (change === 'rejoin') p.sync.stop();
      const code = change === 'room' || change === 'rejoin' ? 'QB234DEFGH' : 'QA234DEFGH';
      const mediaId = change === 'title' ? '81234568' : '81234567';
      const since = change === 'title' || change === 'revisit' ? Date.now() : 0;
      p.sync.follow({
        ...p.follow,
        source: { code, mediaId, since },
        line: { ...p.follow.line, mediaId, mediaSince: since, seq: since ? 2 : 1 },
      });
      if (change === 'title') p.sync.decoderChanged();
      p.show();
      p.video.currentTime = rolling ? 380.25 : 380;
      p.video.seeking = false;
      if (!rolling) p.sync.tick();
      p.sync.noticed('seeked');
      assert.deepEqual(p.intents, [], change);

      p.sync.userSeeking();
      p.video.currentTime = 440;
      p.sync.noticed('seeked');
      assert.deepEqual(p.intents, [{ pos: 440, playing: true }], change);
      p.sync.stop();
    }
  }
});

test('a completed local seek cannot become a room command while its events are queued', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 0 });
  for (const beforeGrant of [true, false]) {
    const p = player();
    p.sync.follow({ ...p.follow, mayControl: false });
    p.sync.userSeeking();
    p.video.seeking = true;
    t.mock.timers.tick(13);
    p.video.currentTime = 110;
    p.video.seeking = false;
    if (beforeGrant) p.sync.noticed('seeking');
    p.sync.follow(p.follow);
    if (!beforeGrant) p.sync.noticed('seeking');
    t.mock.timers.tick(7);
    p.video.currentTime += 0.007;
    p.sync.noticed('seeked');
    assert.deepEqual(p.intents, []);

    p.sync.userSeeking();
    p.video.currentTime = 120;
    p.sync.noticed('seeked');
    assert.deepEqual(p.intents, [{ pos: 120, playing: true }]);
    p.sync.stop();
  }
});

test('ordinary movement during a control grant still allows an immediate pause', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 0 });
  const p = player();
  p.sync.follow({ ...p.follow, mayControl: false });
  p.sync.userSeeking();
  t.mock.timers.tick(200);
  p.video.currentTime += 0.21;
  p.sync.follow(p.follow);
  p.video.paused = true;
  p.sync.noticed('pause');
  assert.deepEqual(p.intents, [{ pos: 100.21, playing: false }]);
  p.sync.stop();
});

for (const wait of ['ad', 'buffering'] as const) {
  test(`explicit Pause before a held Play receipt survives a peer's ${wait}`, (t) => {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 10_000 });
    for (const action of ['automatic', 'resume', 'explicit', 'late event']) {
      const mediaId = '81234567';
      let room = openRoom(
        'QA234DEFGH',
        { service: 'netflix', mediaId, title: '', pos: 20, playing: false, control: 'everyone' },
        Date.now(),
      );
      const apply = (input: RoomInput) => {
        room = step(room, input, Date.now());
      };
      for (const id of ['host', 'peer']) apply({ kind: 'join', id, key: id, name: id });
      apply({ kind: 'wait', id: 'peer', wait });
      const source = playbackSource(room);
      const video = { currentTime: 20, paused: true, muted: false, volume: 1 };
      const sent: Parameters<SyncHooks['intent']>[0][] = [];
      const sync = new PlayerSync(
        () => video,
        { play() {}, pause() {}, seek() {}, setRate() {} },
        { intent: (press) => sent.push(press), ready() {} },
        () => false,
        () => true,
      );
      const follow = () =>
        sync.follow({ line: room.timeline, source, mayControl: true, alone: false, offset: 0 });
      const accept = (index: number) => {
        apply({ kind: 'intent', id: 'host', intent: { ...sent[index]!, mediaId, source } });
        follow();
      };
      const event = (playing: boolean) => {
        video.paused = !playing;
        sync.noticed(playing ? 'play' : 'pause');
      };
      follow();
      event(true);
      t.mock.timers.tick(65);
      if (action !== 'automatic') sync.userPause();
      if (action !== 'late event') event(false);
      if (action === 'resume') event(true);
      assert.equal(sent.length, 1);
      accept(0);
      assert.ok(room.timeline.hold);
      follow(); // A duplicate receipt cannot dispatch another Pause.
      if (action === 'late event') event(false);
      const pause = action === 'explicit' || action === 'late event';
      assert.equal(sent.length, pause ? 2 : 1, action);
      if (pause) {
        assert.equal(sent[1]!.replaySeq, room.timeline.seq);
        assert.equal(sent[1]!.pos, room.timeline.pos);
        assert.equal(sent[1]!.playing, false);
        accept(1);
      }
      apply({ kind: 'wait', id: 'peer', wait: null });
      follow();
      assert.equal(room.timeline.hold, false);
      assert.equal(room.timeline.rate, pause ? 0 : 1, action);
      if (pause) {
        event(true);
        accept(2);
        assert.equal(room.timeline.rate, 1);
      }
      sync.stop();
    }
  });
}

function scheduled() {
  const video: VideoState = { currentTime: 20, paused: true, muted: false, volume: 1 };
  const intents: Parameters<SyncHooks['intent']>[0][] = [];
  const sync = new PlayerSync(
    () => video,
    { play() {}, pause() {}, seek() {}, setRate() {} },
    { intent: (press) => intents.push(press), ready() {} },
    () => false,
    () => true,
  );
  const start: Parameters<PlayerSync['follow']>[0] = {
    source: { code: 'QA234DEFGH', mediaId: '81234567', since: 0 },
    line: {
      seq: 4,
      mediaId: '81234567',
      title: '',
      at: Date.now() + 350,
      pos: 20,
      rate: 1,
      hold: false,
      by: 'peer',
    },
    mayControl: true,
    alone: false,
    offset: 100,
  };
  sync.follow(start);
  function event(playing: boolean) {
    video.paused = !playing;
    sync.noticed(playing ? 'play' : 'pause');
  }
  function accepted() {
    sync.follow({
      ...start,
      line: { ...start.line, seq: 5, rate: 0, pressId: intents[0]!.pressId },
    });
  }
  return { sync, video, start, intents, event, accepted };
}

test('only an explicit Pause cancels the exact scheduled start, once', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 0 });
  for (const early of [true, false]) {
    const p = scheduled();
    p.event(true);
    if (!early) p.event(false);
    assert.equal(p.intents.length, 0);
    p.video.currentTime = 20.06;
    p.sync.userPause();
    p.sync.userPause();
    p.event(false);
    p.event(true); // Provider starts early again before the reply.
    p.accepted();
    p.event(true); // A queued event can also arrive before the decoder pauses.
    p.event(false);
    assert.equal(p.intents.length, 1);
    const { pressId, ...pause } = p.intents[0]!;
    assert.ok(pressId);
    assert.deepEqual(pause, { pos: 20, playing: false, rolling: false, at: 100, replaySeq: 4 });
    p.event(true);
    assert.equal(p.intents.length, 2);
    assert.equal(p.intents[1]!.playing, true);
    assert.equal(p.intents[1]!.replaySeq, undefined);
    p.sync.stop();
  }
});

test('Pause cancels a scheduled start before its positioning seek is acknowledged', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 0 });
  const mediaId = '81234567';
  let room = openRoom(
    'QA234DEFGH',
    { service: 'netflix', mediaId, title: '', pos: 1, playing: false, control: 'everyone' },
    Date.now(),
  );
  for (const id of ['viewer', 'peer'])
    room = step(room, { kind: 'join', id, name: id, key: id }, Date.now());
  const play = { mediaId, pos: 1, playing: true, rolling: false, at: Date.now() };
  room = step(room, { kind: 'intent', id: 'peer', intent: play }, Date.now());
  assert.ok(room.timeline.at > Date.now());

  for (const seeking of [true, false]) {
    const p = scheduled();
    p.sync.stop();
    const source = playbackSource(room);
    p.sync.follow({ ...p.start, source, line: room.timeline, offset: 0 });
    assert.equal(p.sync.seeking, true);
    // The decoder can clear seeking before dispatching its queued seeked.
    p.video.seeking = seeking;
    if (!seeking) p.video.currentTime = 1;
    p.event(false);
    assert.deepEqual(p.intents, [], 'provider Pause is not a cancellation');
    p.sync.userPause();
    p.sync.userPause();
    p.video.seeking = false;
    p.video.currentTime = 1;
    p.sync.noticed('seeked');
    assert.equal(p.intents.length, 1);
    const intent = { ...p.intents[0]!, source, mediaId };
    assert.equal(intent.replaySeq, room.timeline.seq);
    const pause = { kind: 'intent', id: 'viewer', intent } as const;
    const { pos, rate } = step(room, pause, Date.now()).timeline;
    assert.deepEqual([pos, rate], [1, 0]);

    const newer = step(
      room,
      { kind: 'intent', id: 'peer', intent: { ...play, playing: false, pos: 60 } },
      Date.now(),
    );
    assert.equal(step(newer, pause, Date.now()), newer);
    p.sync.stop();
  }
});

test('a pending cancellation allows a reversal once the scheduled time passes', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 0 });
  const p = scheduled();
  p.sync.userPause();
  t.mock.timers.tick(250);
  p.event(true);
  p.accepted();
  assert.equal(p.intents.length, 2);
  assert.equal(p.intents[1]!.playing, true);
  assert.equal(p.intents[1]!.afterSeq, 5);
  p.sync.stop();
});

test('explicit Pause does not override control, seeks, holds or normal playback', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 0 });
  const p = scheduled();
  p.sync.follow({ ...p.start, mayControl: false });
  p.sync.userPause();
  p.sync.follow(p.start);
  p.video.seeking = true;
  p.sync.userPause();
  p.video.seeking = false;
  p.sync.follow({ ...p.start, line: { ...p.start.line, seq: 5, rate: 0, hold: true } });
  p.sync.userPause();
  p.sync.follow({ ...p.start, line: { ...p.start.line, seq: 6, at: 100 } });
  p.sync.userPause();
  assert.equal(p.intents.length, 0);
  p.event(true);
  p.event(false);
  assert.equal(p.intents.length, 1);
  assert.equal(p.intents[0]!.replaySeq, undefined);
  p.sync.stop();
});

test('an explicit Pause during a slow correction uses the running room clock', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1_000 });
  const causes = ['automatic', 'explicit', 'provider paused', 'replacement', 'rejoin', 'new line'];
  for (const cause of causes) {
    let room = openRoom(
      'QA234DEFGH',
      {
        service: 'netflix',
        mediaId: '81234567',
        title: '',
        pos: 90,
        playing: true,
        control: 'everyone',
      },
      Date.now(),
    );
    for (const id of ['viewer', 'peer'])
      room = step(room, { kind: 'join', id, name: id, key: id }, Date.now());
    const intents: Parameters<SyncHooks['intent']>[0][] = [];
    let video: VideoState = {
      paused: false,
      currentTime: 70,
      seeking: false,
      muted: false,
      volume: 1,
    };
    let available = true;
    let reached = 0;
    const sync = new PlayerSync(
      () => (available ? video : null),
      {
        play() {
          video.paused = false;
        },
        pause() {
          video.paused = true;
        },
        seek(pos) {
          reached = pos;
          video.seeking = true;
        },
        setRate() {},
      },
      { ready() {}, intent: (wish) => intents.push(wish) },
      () => false,
    );
    const follow = () =>
      sync.follow({
        line: room.timeline,
        source: playbackSource(room),
        offset: 0,
        mayControl: true,
        alone: false,
      });
    follow();
    assert.equal(video.seeking, true);
    t.mock.timers.tick(5_250);
    sync.tick();
    const seq = room.timeline.seq;
    const pos = 95.25;
    if (cause === 'provider paused') {
      video.paused = true;
      sync.noticed('pause');
      assert.deepEqual(intents, [], 'the provider pause itself is not a viewer action');
    }
    if (cause !== 'automatic') sync.userPause();
    video.paused = true;
    sync.noticed('pause');

    if (cause === 'automatic') assert.deepEqual(intents, []);
    else {
      assert.equal(intents.length, 1, cause);
      const { pos: target, playing, replaySeq } = intents[0]!;
      assert.deepEqual([target, playing, replaySeq], [pos, false, seq]);
      if (cause === 'new line') {
        const intent = { ...intents[0]!, mediaId: room.timeline.mediaId, pos: 120 };
        delete intent.replaySeq;
        room = step(room, { kind: 'intent', id: 'peer', intent }, Date.now());
      }
      const intent = { ...intents[0]!, mediaId: room.timeline.mediaId };
      const before = room;
      room = step(room, { kind: 'intent', id: 'viewer', intent }, Date.now());
      if (cause === 'new line') assert.equal(room, before, 'a newer pause from a peer wins');
      assert.equal(room.timeline.rate, 0, cause);
      assert.equal(room.timeline.pos, cause === 'new line' ? 120 : pos, cause);
      follow();
    }
    if (cause === 'rejoin') {
      available = false;
      sync.tick();
      t.mock.timers.tick(750);
      follow(); // The socket sends the accepted pause again after reconnecting.
      available = true;
    } else t.mock.timers.tick(750);
    if (cause === 'replacement') {
      video = { ...video, paused: false, seeking: false, currentTime: 0 };
      sync.decoderChanged();
      sync.tick();
    }
    video.seeking = false;
    video.currentTime = reached; // Late completion of the original or replacement seek.
    sync.noticed('seeked');
    if (video.seeking) {
      video.seeking = false;
      video.currentTime = reached;
      sync.noticed('seeked');
    }
    sync.tick();
    assert.equal(intents.length, cause === 'automatic' ? 0 : 1, cause);
    assert.equal(video.paused, cause !== 'automatic', cause);
    if (cause !== 'automatic') assert.equal(video.currentTime, room.timeline.pos, cause);
    sync.stop();
  }
});

test('a running replacement can catch up as soon as the room is seekable', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 0 });
  const p = player();
  // Four catch-ups leave the old decoder on a 30-second retry interval.
  for (const gap of [0, 4_000, 8_000, 16_000]) {
    t.mock.timers.tick(gap);
    p.video.currentTime = 20;
    p.sync.tick();
    p.sync.noticed('seeked');
  }
  assert.equal(p.seeks.length, 4);

  const replacement = p.replace();
  let end = 30;
  replacement.seekable = { length: 1, start: () => 0, end: () => end };
  p.sync.tick();
  assert.equal(p.seeks.length, 4);
  t.mock.timers.tick(250);
  replacement.currentTime = 0.25;
  end = 300;
  p.sync.tick();
  assert.equal(p.seeks.length, 5);
  assert.ok(replacement.currentTime >= 128.25);

  // The replacement has its own backoff if that correction falls short.
  replacement.currentTime = 20;
  p.sync.noticed('seeked');
  p.sync.tick();
  assert.equal(p.seeks.length, 5);
  assert.deepEqual(p.intents, []);
  p.sync.stop();
});

test('returning decoders keep independent backoff until their resource changes', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 0 });
  const p = player();
  const first = { ...p.video, currentTime: 0, currentSrc: 'blob:movie' };
  const second = { ...first };
  for (const video of [first, second]) {
    p.replace(video);
    p.sync.tick();
    p.sync.noticed('seeked');
    video.currentTime = 10; // This decoder still needs another correction.
  }
  assert.equal(p.seeks.length, 2);

  // A provider can remount the same elements or fire loadedmetadata again.
  for (const video of [first, first, second, first]) {
    t.mock.timers.tick(250);
    p.replace(video);
    p.sync.tick();
  }
  assert.equal(p.seeks.length, 2);
  first.currentSrc = 'blob:replacement';
  p.sync.decoderChanged();
  p.sync.tick();
  assert.equal(p.seeks.length, 3);
  assert.deepEqual(p.intents, []);
  p.sync.stop();
});
