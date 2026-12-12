import assert from 'node:assert/strict';
import test from 'node:test';
import { PlayerSync, type VideoState } from '../apps/extension/src/player/player-sync';

function player(playing = true) {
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
    replace: () => {
      video = { ...video, currentTime: 0 };
      sync.decoderChanged();
    },
  };
}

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
