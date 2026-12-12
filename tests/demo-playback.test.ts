import assert from 'node:assert/strict';
import test from 'node:test';
import { DemoPlayback } from '../apps/web/src/demo/playback';
import { stillCams } from '../apps/web/src/demo/still-cams';

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
function fixture() {
  const video = {
    currentTime: 0,
    duration: 30,
    readyState: 0,
    seeking: false,
    paused: true,
    ended: false,
    error: null,
    play: async () => {
      video.paused = false;
    },
    pause: () => {
      video.paused = true;
    },
  };
  let failures = 0;
  let tapsAsked = 0;
  const player = new DemoPlayback(
    video as unknown as HTMLVideoElement,
    477,
    () => {
      failures++;
    },
    () => {
      tapsAsked++;
    },
  );
  return { video, player, failures: () => failures, tapsAsked: () => tapsAsked };
}

test('demo clock follows real movie time, including a paused rewind', () => {
  const { video, player } = fixture();
  video.currentTime = 20;
  player.setPaused(true);
  assert.equal(player.position, 497);
  player.seek(14.1);
  assert.equal(video.currentTime, 14.1);
  assert.equal(player.position, 491.1);
  player.update(60);
  assert.equal(player.position, 491.1, 'elapsed page time cannot move the paused clock');
});

test('off-screen demo freezes the actual movie, without counting a stall', async () => {
  const { video, player, failures } = fixture();
  video.readyState = 2;
  player.setActive(true);
  await flush();
  video.currentTime = 8;
  player.setActive(false);
  player.update(100);
  assert.equal(video.paused, true);
  assert.equal(player.position, 485);
  assert.equal(failures(), 0);
  player.setActive(true);
  await flush();
  assert.equal(video.paused, false);
});

test('reactions wait for decoded media, including after a rewind', () => {
  const { video, player } = fixture();
  video.currentTime = 18;
  assert.equal(player.reached(17.1), false, 'unloaded video must not skip the cue');
  video.readyState = 2;
  assert.equal(player.reached(17.1), true);
  player.setPaused(true);
  player.seek(14.1);
  assert.equal(player.reached(17.1), false);
  video.currentTime = 17.2;
  video.seeking = true;
  assert.equal(player.reached(17.1), false, 'wait until the sought frame is decoded');
  video.seeking = false;
  assert.equal(player.reached(17.1), true);
});

test('buffering on a slow connection waits; only a long visible stall times out, once', () => {
  const { player, failures } = fixture();
  player.setActive(true);
  player.update(29);
  assert.equal(failures(), 0);
  player.setPaused(true);
  player.update(100);
  assert.equal(failures(), 0);
  player.setPaused(false);
  player.update(20);
  player.update(20);
  assert.equal(failures(), 1);
});

test('high refresh rates do not turn a playing clip into a 30-second stall', () => {
  for (const hz of [120, 144]) {
    const { player, video, failures } = fixture();
    player.setActive(true);
    player.update(0.5);
    video.readyState = 4;
    for (let frame = 1; frame < video.duration * hz; frame++) {
      video.currentTime = frame / hz;
      player.update(1 / hz);
    }
    assert.equal(failures(), 0);
    assert.equal(player.advancing, true);
  }
});

test('a stalled film suspends demo cues while a deliberate room hold runs its timers', () => {
  const { player, video } = fixture();
  player.setActive(true);
  video.readyState = 4;
  player.update(1);
  assert.equal(player.advancing, false, 'the first frame has not moved');
  video.currentTime = 0.1;
  player.update(0.1);
  player.update(0.1);
  assert.equal(player.advancing, true, 'allow repeated samples from a rounded clock');
  video.readyState = 2;
  player.update(0.01);
  assert.equal(player.advancing, false, 'the decoder has no future frame');
  video.readyState = 4;
  player.update(0.25);
  assert.equal(player.advancing, false, 'ready data alone cannot restart the clock');
  video.currentTime = 0.2;
  player.update(0.1);
  assert.equal(player.advancing, true);
  player.setPaused(true);
  player.update(8);
  assert.equal(player.advancing, true);
});

test('refused autoplay waits for a tap, which starts the film', async () => {
  const { player, video, failures, tapsAsked } = fixture();
  const play = video.play;
  video.play = async () => {
    throw new DOMException('Autoplay refused', 'NotAllowedError');
  };
  player.setActive(true);
  await flush();
  assert.equal(failures(), 0);
  assert.equal(tapsAsked(), 1);
  player.update(100);
  assert.equal(failures(), 0, 'waiting for a tap is not a stall');
  video.play = play;
  player.tapToPlay();
  await flush();
  assert.equal(video.paused, false);
  assert.equal(player.refused, false);
});

test('any other playback refusal falls back rather than leaving a cue waiting forever', async () => {
  const { player, video, failures } = fixture();
  video.play = async () => {
    throw new DOMException('Unsupported source', 'NotSupportedError');
  };
  player.setActive(true);
  await flush();
  assert.equal(player.failed, true);
  assert.equal(failures(), 1);
  assert.equal(video.paused, true);
});

test('a pending play interrupted off screen does not become an autoplay failure', async () => {
  const { player, video, failures } = fixture();
  let reject!: (error: Error) => void;
  video.play = () =>
    new Promise<void>((_resolve, no) => {
      reject = no;
    });
  player.setActive(true);
  player.setActive(false);
  reject(new Error('AbortError'));
  await flush();
  assert.equal(failures(), 0);
});

test('fallback profiles do not require WebGL, media capture, or camera permissions', () => {
  const { cams } = stillCams();
  assert.equal(Object.keys(cams).length, 4);
  for (const cam of Object.values(cams)) {
    assert.equal(cam.track, null);
    assert.ok(
      cam.avatar.startsWith('data:image/jpeg;base64,'),
      'Fallback retains the same participant identity',
    );
    cam.react('amused');
    cam.reset();
  }
});

test('a newer seek supersedes a pending one without reporting a failed decoder', async () => {
  const { video, player, failures } = fixture();
  const events = new EventTarget();
  Object.assign(video, {
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
    seeking: true,
  });
  const first = player.seek(19);
  const next = player.seek(3);
  video.seeking = false;
  events.dispatchEvent(new Event('seeked'));
  await Promise.all([first, next]);
  assert.equal(player.position, 480);
  assert.equal(failures(), 0);
});
