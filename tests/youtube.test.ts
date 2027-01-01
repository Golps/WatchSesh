import assert from 'node:assert/strict';
import test from 'node:test';
import {
  YouTubeContentGate,
  type YouTubeSample,
} from '../apps/extension/src/player/youtube-content';
import {
  youtubeClockDuration,
  youtubeSample,
  youtubeService,
} from '../apps/extension/src/player/youtube';
import {
  youtubeAnchor,
  youtubeActionRow,
  youtubeObscured,
} from '../apps/extension/src/overlay/youtube-overlay';
import { checkWait, notWaiting } from '../apps/extension/src/player/waits';
import { SERVICES } from '../packages/shared/src/index';

const sample: YouTubeSample = {
  media: 'aqz-KE-bpKQ',
  displayedMedia: 'aqz-KE-bpKQ',
  source: 'blob:content',
  duration: 634,
  readyState: 4,
  ad: false,
  live: false,
};

test('YouTube does not trust an ad clock, including after its flag clears', () => {
  const gate = new YouTubeContentGate();
  assert.equal(gate.ready(sample), true);
  assert.equal(gate.ready({ ...sample, ad: true, source: 'blob:ad', duration: 30 }), false);
  assert.equal(gate.ready({ ...sample, source: 'blob:ad', duration: 30 }), false);
  assert.equal(
    gate.ready({ ...sample, source: 'blob:ad', duration: 30 }, true),
    false,
    'late metadata cannot rehabilitate an ad clock',
  );
  assert.equal(gate.ready(sample), true);
});
test('YouTube navigation requires matching identity and a fresh content resource', () => {
  const gate = new YouTubeContentGate();
  gate.ready(sample);
  const next = { ...sample, media: 'dQw4w9WgXcQ' };
  assert.equal(gate.ready(next), false);
  assert.equal(gate.ready({ ...next, displayedMedia: next.media }), false);
  assert.equal(
    gate.ready({ ...next, displayedMedia: next.media }, true),
    false,
    'late old-resource events remain quarantined',
  );
  assert.equal(
    gate.ready({ ...next, displayedMedia: next.media, source: 'blob:next' }, true),
    true,
  );
  gate.loading();
  assert.equal(gate.ready({ ...next, displayedMedia: next.media, readyState: 0 }), false);
});
test('live/DVR and missing content never acquire a room timeline', () => {
  for (const change of [
    { live: true },
    { duration: Infinity },
    { duration: NaN },
    { duration: 0 },
    { media: null },
    { displayedMedia: null },
  ])
    assert.equal(new YouTubeContentGate().ready({ ...sample, ...change }, true), false);
});
test('YouTube watch links normalize, while unsupported formats and malformed ids are excluded', () => {
  const yt = SERVICES.youtube;
  for (const href of [
    'https://www.youtube.com/watch?v=aqz-KE-bpKQ&list=abc&t=42s',
    'https://youtu.be/aqz-KE-bpKQ?si=x',
  ])
    assert.equal(yt.mediaIn(new URL(href)), 'aqz-KE-bpKQ');
  for (const href of [
    'https://www.youtube.com/shorts/aqz-KE-bpKQ',
    'https://www.youtube.com/live/aqz-KE-bpKQ',
    'https://www.youtube.com/embed/aqz-KE-bpKQ',
    'https://www.youtube.com/watch?v=bad',
  ])
    assert.equal(yt.mediaIn(new URL(href)), null);
});
test('YouTube compact button aligns before right controls and follows the player when scrolled', () => {
  const controls = { left: 1020, top: 559, bottom: 599 };
  const position = youtubeAnchor(controls, 200, 72);
  assert.equal(position.left + 200 - 16 + 8, controls.left);
  assert.equal(position.top + 16, controls.top);
  const scrolled = youtubeAnchor({ ...controls, top: 359, bottom: 399 }, 200, 72);
  assert.equal(scrolled.top, position.top - 200);
  const expanded = youtubeAnchor(controls, 350, 180);
  assert.equal(expanded.top + 180 - 16, controls.bottom);
});

test('fresh YouTube driver never sends any playback command into an ad', () => {
  let ad = false;
  const calls: string[] = [];
  const video = {
    closest: () => null,
    currentSrc: 'blob:content',
    duration: 634,
    currentTime: 10,
    paused: false,
    playbackRate: 1,
    play() {
      calls.push('play');
      this.paused = false;
      return Promise.resolve();
    },
    pause() {
      calls.push('pause');
      this.paused = true;
    },
  };
  const player = {
    classList: { contains: (name: string) => ad && name === 'ad-showing' },
    querySelector: () => null,
  };
  const previous = ['document', 'location'].map(
    (key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const,
  );
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      querySelectorAll: (selector: string) =>
        selector === '#movie_player'
          ? [player]
          : selector === 'ytd-watch-flexy'
            ? [{ getAttribute: () => sample.media }]
            : [video],
    },
  });
  Object.defineProperty(globalThis, 'location', {
    configurable: true,
    value: { pathname: '/watch', href: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ' },
  });
  try {
    const service = youtubeService();
    const controls = service.controls(() => video as unknown as HTMLVideoElement);
    assert.equal(service.ready!(video as unknown as HTMLVideoElement), true);
    ad = true;
    video.currentSrc = 'blob:ad';
    video.duration = 30;
    controls.pause();
    controls.play();
    controls.seek(120);
    controls.setRate(0.9);
    assert.deepEqual(calls, []);
    assert.equal(video.currentTime, 10);
    assert.equal(video.playbackRate, 1);
    ad = false;
    controls.pause();
    assert.deepEqual(calls, [], 'ad source remains quarantined');
    video.currentSrc = 'blob:content';
    video.duration = 634;
    controls.pause();
    controls.seek(800);
    assert.deepEqual(calls, ['pause']);
    assert.equal(video.currentTime, 634);
  } finally {
    for (const [key, descriptor] of previous)
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
  }
});

test('YouTube samples only the active page and player during in-page navigation', (t) => {
  const other = 'dQw4w9WgXcQ';
  let retained = other;
  let current = sample.media;
  let ad = false;
  let live = false;
  let oldVideo = false;
  const player = {
    getClientRects: () => [{}],
    classList: {
      contains: (name: string) => (name === 'ad-showing' && ad) || (name === 'ytp-live' && live),
    },
    querySelector: (selector: string) =>
      selector === '.ytp-time-duration' ? { textContent: '10:34' } : null,
  };
  const prior = {
    getClientRects: () => [],
    classList: { contains: () => false },
    querySelector: () => null,
  };
  const video = {
    currentSrc: sample.source,
    currentTime: 10,
    duration: sample.duration,
    readyState: 4,
    getClientRects: () => [{}],
    closest: (selector: string) =>
      selector === 'ytd-watch-flexy'
        ? { getAttribute: () => current }
        : selector === '#movie_player'
          ? player
          : null,
  } as unknown as HTMLVideoElement;
  const document = {
    querySelectorAll(selector: string) {
      if (selector === 'ytd-watch-flexy') return [{ getAttribute: () => retained }];
      if (selector === '#movie_player') return [prior, player];
      return oldVideo ? [prior, video] : [video];
    },
  };
  const location = new URL('https://www.youtube.com/watch?v=aqz-KE-bpKQ');
  for (const [key, value] of Object.entries({ document, location })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
  const service = youtubeService();
  assert.equal(service.ready!(video), true, 'old metadata cannot block the correct video');
  retained = sample.media!;
  current = other;
  assert.equal(service.ready!(video), false, 'old metadata cannot authorize the wrong video');
  current = sample.media;
  assert.equal(youtubeSample(video).contentDuration, sample.duration);
  live = true;
  assert.equal(service.ready!(video), false);
  live = false;
  ad = true;
  for (const retainedVideo of [false, true]) {
    oldVideo = retainedVideo;
    assert.equal(service.video(), video);
    assert.equal(service.ad!(), true);
    assert.equal(service.ready!(video), false);
    service.controls(service.video).seek(18);
    assert.equal(video.currentTime, 10);
  }
  ad = false;
  Object.assign(video, { currentSrc: 'blob:replacement' });
  assert.equal(service.ad!(), false);
  service.controls(service.video).seek(18);
  assert.equal(video.currentTime, 18);
});

test('content loading after an ad remains a buffering wait until the video is trusted', () => {
  const ad = checkWait(notWaiting, null, true, 0);
  const loading = checkWait(ad, null, false, 10, true);
  assert.equal(loading.wait, 'buffering');
  const content = { paused: true, ended: false, currentTime: 42, readyState: 4 };
  assert.equal(checkWait(loading, content, false, 20, false).wait, null);
});

test('YouTube ignores metadata from a hidden retained video row', () => {
  const stale = { getClientRects: () => [], querySelector: () => ({}) };
  const active = { getClientRects: () => [{}], querySelector: () => ({}) };
  assert.equal(
    youtubeActionRow({ querySelectorAll: () => [stale, active] } as unknown as ParentNode),
    active,
  );
});

test('YouTube native modals block overlays only while visibly open', () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'getComputedStyle');
  Object.defineProperty(globalThis, 'getComputedStyle', {
    configurable: true,
    value: () => ({ display: 'block', visibility: 'visible' }),
  });
  let height = 0;
  const scope = {
    querySelectorAll: () => [{ getBoundingClientRect: () => ({ width: 350, height }) }],
  } as unknown as ParentNode;
  try {
    assert.equal(youtubeObscured(scope), false);
    height = 160;
    assert.equal(youtubeObscured(scope), true);
    height = 0;
    assert.equal(youtubeObscured(scope), false);
  } finally {
    if (original) Object.defineProperty(globalThis, 'getComputedStyle', original);
    else Reflect.deleteProperty(globalThis, 'getComputedStyle');
  }
});

test('YouTube recovers a missed initial metadata event from current decoded data', () => {
  const gate = new YouTubeContentGate();
  gate.loading();
  assert.equal(gate.ready({ ...sample, readyState: 0, duration: NaN }), false);
  assert.equal(gate.ready(sample), true, 'a loaded first video does not need a replayed event');
  gate.loading();
  assert.equal(gate.ready({ ...sample, ad: true, source: 'blob:ad', duration: 30 }), false);
  assert.equal(
    gate.ready({ ...sample, source: 'blob:ad', duration: 30 }),
    false,
    'decoded ad data remains quarantined',
  );
  assert.equal(gate.ready({ ...sample, source: 'blob:real-content' }), true);
});

test("YouTube's autoplay countdown is cancelled only while the tab plays a sesh", (t) => {
  let clicks = 0;
  const cancel = { getClientRects: () => [{}], click: () => clicks++ };
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      querySelector: (selector: string) =>
        selector === '.ytp-autonav-endscreen-upnext-cancel-button' ? cancel : null,
      addEventListener() {},
    },
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'document', previous);
    else Reflect.deleteProperty(globalThis, 'document');
  });
  const checks: (() => void)[] = [];
  const ctx = {
    setInterval: (fn: () => void) => checks.push(fn),
    addEventListener() {},
  };
  let following = false;
  youtubeService().install!(ctx as never, () => following);
  for (const check of checks) check();
  assert.equal(clicks, 0, 'watching alone keeps YouTube autoplay');
  following = true;
  for (const check of checks) check();
  assert.equal(clicks, 1);
});

test('a reused ad MediaSource requires matching decoded and native content durations', () => {
  const gate = new YouTubeContentGate();
  gate.ready(sample);
  assert.equal(gate.ready({ ...sample, ad: true, duration: 30, contentDuration: 634 }), false);
  assert.equal(gate.ready({ ...sample, ad: true, duration: 0 }), false);
  assert.equal(gate.ready({ ...sample, duration: 30, contentDuration: 634 }, true), false);
  assert.equal(
    gate.ready({ ...sample, duration: 30, contentDuration: 30 }, true),
    false,
    'a lingering native ad clock is not content proof',
  );
  assert.equal(gate.ready({ ...sample, contentDuration: 634 }), true);
  assert.equal(gate.ready({ ...sample, ad: true, contentDuration: 634 }), false);
});

test('SPA resource reuse waits for a new native duration and matching decoded content', () => {
  const gate = new YouTubeContentGate();
  gate.ready(sample);
  const next = {
    ...sample,
    media: 'dQw4w9WgXcQ',
    displayedMedia: 'dQw4w9WgXcQ',
    contentDuration: 214,
  };
  assert.equal(
    gate.ready(next, true),
    false,
    'old decoded video cannot follow the new page identity',
  );
  assert.equal(gate.ready({ ...next, duration: 214 }), true);
});

test('a paused Safari player can recover buffering with decoded buffered content at readyState 2', () => {
  const held = { wait: 'buffering' as const, lastTime: 42, stalledSince: null };
  const video = {
    paused: true,
    ended: false,
    currentTime: 42,
    readyState: 2,
    buffered: { length: 1, start: () => 40, end: () => 48 },
  };
  assert.equal(checkWait(held, video, false, 20).wait, null);
  assert.equal(
    checkWait(held, { ...video, buffered: { ...video.buffered, end: () => 42 } }, false, 20).wait,
    'buffering',
  );
  assert.equal(
    checkWait(
      held,
      {
        ...video,
        buffered: {
          ...video.buffered,
          start: () => {
            throw new Error('replaced');
          },
        },
      },
      false,
      20,
    ).wait,
    'buffering',
  );
  assert.equal(checkWait(held, video, true, 20).wait, 'ad');
});

test('native content durations parse ordinary and hour-long clocks, excluding live labels', () => {
  assert.equal(youtubeClockDuration('10:34'), 634);
  assert.equal(youtubeClockDuration('1:02:03'), 3723);
  for (const value of ['LIVE', '', '0:00', null, undefined, '10:ab'])
    assert.equal(youtubeClockDuration(value), null);
});

test('a reused YouTube resource can confirm consecutive videos with similar lengths', (t) => {
  t.mock.timers.enable({ apis: ['Date'] });
  for (const duration of [60, 60.25]) {
    const gate = new YouTubeContentGate();
    assert.equal(gate.ready({ ...sample, duration: 60, position: 28 }), true);
    const next = {
      ...sample,
      media: 'dQw4w9WgXcQ',
      displayedMedia: 'dQw4w9WgXcQ',
      duration,
      contentDuration: 60,
      position: 0,
    };
    assert.equal(
      gate.ready({ ...next, position: 28, duration: 60 }, true),
      false,
      'late event for previous title',
    );
    assert.equal(gate.ready(next), false);
    t.mock.timers.tick(1_500);
    assert.equal(gate.ready(next), true);
    assert.equal(gate.needsReload, false);
  }
});

test('clearing a marker on the original movie restores its clock without adopting a lingering ad', (t) => {
  t.mock.timers.enable({ apis: ['Date'] });
  const gate = new YouTubeContentGate();
  const movie = { ...sample, position: 45, contentDuration: sample.duration };
  assert.equal(gate.ready(movie), true);
  assert.equal(gate.ready({ ...movie, position: 0, ad: true }), false);
  assert.equal(gate.ready({ ...movie, position: 0 }, true), false);
  t.mock.timers.tick(7_000);
  assert.equal(
    gate.ready({ ...movie, position: 7 }),
    false,
    'elapsed time never authorizes an ad clock',
  );
  assert.equal(gate.needsReload, true);
  assert.equal(gate.ready(movie), false);
  t.mock.timers.tick(1_500);
  assert.equal(gate.ready(movie), true, 'a paused original movie can recover in place');
  assert.equal(gate.needsReload, false);
});

test('a continuous ad-free interval is required to restore a marker-only movie', (t) => {
  t.mock.timers.enable({ apis: ['Date'] });
  const gate = new YouTubeContentGate();
  const movie = { ...sample, position: 30 };
  gate.ready(movie);
  gate.ready({ ...movie, ad: true });
  t.mock.timers.tick(10_000);
  assert.equal(gate.ready({ ...movie, position: 40 }), false);
  t.mock.timers.tick(1_000);
  assert.equal(gate.ready({ ...movie, position: 41, ad: true }), false);
  assert.equal(gate.ready({ ...movie, position: 41 }), false);
  t.mock.timers.tick(1_500);
  assert.equal(gate.ready({ ...movie, position: 42.5 }), true);
});

test('a same-source preroll cannot stand in for content that has never been confirmed', (t) => {
  t.mock.timers.enable({ apis: ['Date'] });
  const gate = new YouTubeContentGate();
  const ad = { ...sample, position: 0, duration: 30, contentDuration: 30 };
  gate.ready({ ...ad, ad: true });
  assert.equal(gate.ready(ad), false);
  t.mock.timers.tick(10_000);
  assert.equal(gate.ready({ ...ad, position: 10 }, true), false);
  assert.equal(gate.needsReload, true);
  assert.equal(gate.ready({ ...sample, contentDuration: sample.duration }), true);
  assert.equal(gate.needsReload, false);
});

test('a miniplayer event away from the watch page preserves only the original title', () => {
  for (const displayedMedia of [sample.media, null]) {
    const gate = new YouTubeContentGate();
    assert.equal(gate.ready(sample), true);
    const away = { ...sample, media: null, displayedMedia };
    assert.equal(gate.ready(away, true), false);
    assert.equal(gate.ready(sample), true, 'the same movie can still follow the room');
    assert.equal(gate.ready(away, true), false);
    const next = { ...sample, media: 'dQw4w9WgXcQ', displayedMedia: 'dQw4w9WgXcQ' };
    assert.equal(gate.ready(next, true), false, 'a different title needs fresh content');
    assert.equal(gate.ready({ ...next, source: 'blob:next' }), true);
  }
});

test('an off-page ad cannot authorize the previous clock for a new title', () => {
  const gate = new YouTubeContentGate();
  const movie = { ...sample, position: 45, contentDuration: sample.duration };
  assert.ok(gate.ready(movie));
  const ad = { ...movie, media: null, displayedMedia: null, source: 'blob:ad' };
  assert.equal(gate.ready({ ...ad, ad: true }, true), false);
  assert.equal(gate.ready(ad, true), false);
  const next = { ...movie, media: 'dQw4w9WgXcQ', displayedMedia: 'dQw4w9WgXcQ' };
  assert.equal(gate.ready({ ...next, source: ad.source }), false, 'lingering ad');
  assert.equal(gate.ready(next), false, 'the old movie has the same duration');
  assert.equal(gate.ready({ ...next, source: 'blob:next' }), true);
});

test('the original movie can recover after an off-page ad marker', (t) => {
  t.mock.timers.enable({ apis: ['Date'] });
  const gate = new YouTubeContentGate();
  const movie = { ...sample, position: 45, contentDuration: sample.duration };
  assert.ok(gate.ready(movie));
  const away = { ...movie, media: null, displayedMedia: null };
  assert.equal(gate.ready({ ...away, ad: true }, true), false);
  assert.equal(gate.ready(away, true), false);
  assert.equal(gate.ready({ ...movie, position: 1 }), false, 'a lingering ad clock');
  assert.equal(gate.ready(movie), false);
  t.mock.timers.tick(1_500);
  assert.equal(gate.ready(movie), true);
});
