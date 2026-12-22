import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { PlayerSync } from '../apps/extension/src/player/player-sync';
import { checkWait, notWaiting } from '../apps/extension/src/player/waits';
import { RoomClock } from '../apps/extension/src/sesh/clock';
import {
  nextDeadline,
  openRoom,
  playbackSource,
  step,
  type RoomInput,
} from '../packages/shared/src/index';
import { playbackSeeds } from './helpers/playback-seeds';

test('delayed decoders follow a real scrub through buffering, an ad and a reconnect', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 0 });
  const seeds = playbackSeeds('SYNC', 512, 2_048);
  // Replay a redundant cue seek, a late pause observer and a double seeked delivery.
  if (!process.env['WATCHSESH_SYNC_SEED'] && !process.env['WATCHSESH_SYNC_SEEDS'])
    seeds.push(5_139, 6_381, 31_126);
  for (const seed of seeds) exercise(t, seed);
});

test('a short scrub after a stall settles even when a seek would miss the start', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 0 });
  for (const distance of [-0.3, 0.3]) exercise(t, 332, distance);
  // A peer already ahead keeps moving while the decoder processes Pause.
  exercise(t, 3_023_388, -0.3);
  // The stalled peer learned a long seek time before the short forward scrub.
  exercise(t, 97_423_922, 1.485);
  exercise(t, 92_455_259, 1.499);
  // Once buffered, this decoder seeks in 25–100 ms despite its earlier wait.
  exercise(t, 756_102_925, 1.5, true);
});

test('quick skips keep the player where its viewer put it and take everyone along', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 0 });
  const seeds = playbackSeeds('SYNC', 128, 512);
  // Replay a viewer whose own player misses the start and has to catch up.
  if (!process.env['WATCHSESH_SYNC_SEED'] && !process.env['WATCHSESH_SYNC_SEEDS'])
    seeds.push(38_588);
  for (const seed of seeds) exercise(t, seed, undefined, false, 2 + (seed % 6));
});

function exercise(
  t: TestContext,
  seed: number,
  distance?: number,
  fastRecovery = false,
  skips = 0,
) {
  let state = seed;
  function draw(n: number) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state / 2 ** 32) * n);
  }
  const origin = Date.now();
  const mediaId = '81234567';
  let room = openRoom(
    'QA234DEFGH',
    { service: 'netflix', mediaId, title: '', control: 'everyone', playing: true, pos: 40 },
    origin,
  );
  const pending: { due: number; run: () => void }[] = [];
  let expected: { id: string; pos: number; playing: boolean } | null = null;
  // Where a run of quick skips has landed so far, while one is under way.
  let stops: number[] | null = null;

  function send(input: RoomInput) {
    const seq = room.timeline.seq;
    room = step(room, input, Date.now());
    if (room.members.some((m) => m.wait)) {
      assert.equal(room.timeline.rate, 0, 'played through wait');
    }
    if (seq !== room.timeline.seq) {
      for (const peer of peers) peer.follow();
    }
  }

  function makePeer(id: string) {
    const video = {
      currentTime: 40,
      paused: false,
      seeking: false,
      playbackRate: 1,
      muted: false,
      volume: 1,
      readyState: 4,
      ended: false,
    };
    const link = { online: false, generation: 0, seek: 0, ad: false };
    const up = 25 * (1 + draw(6));
    const down = up + 25 * draw(3);
    const clock = new RoomClock();
    const later = (ms: number, run: () => void) => {
      if (!link.online) return;
      const generation = link.generation;
      pending.push({
        due: Date.now() + ms,
        run: () => {
          if (link.online && link.generation === generation) run();
        },
      });
    };
    const publish = (input: RoomInput) => later(up, () => send(input));
    // Separate the driver delay from FIFO delivery of native events.
    const lag = 25 * (1 + draw(10));
    const observe = (event: 'play' | 'pause' | 'seeked') => later(lag, () => sync.noticed(event));
    const delay = 25 * (1 + draw(14));
    const transport = (paused: boolean) => {
      later(delay, () => {
        if (link.ad || video.paused === paused) return;
        video.paused = paused;
        observe(paused ? 'pause' : 'play');
      });
    };
    const sync = new PlayerSync(
      () => (link.ad ? null : video),
      {
        play: () => transport(false),
        pause: () => transport(true),
        setRate: (rate) => later(25, () => (video.playbackRate = rate)),
        seek: (pos) => {
          // Missing the start is caught up ahead of the last stop, never behind it.
          if (stops && id === '0')
            assert.ok(pos > stops.at(-1)! - 1.5, `taken back to ${pos} from ${stops}`);
          video.seeking = true;
          const seek = ++link.seek;
          function land(): void {
            if (seek !== link.seek) return;
            if (video.readyState < 3) return later(100, land);
            video.currentTime = pos + (draw(2_201) - 1_100) / 1000;
            video.seeking = false;
            observe('seeked');
          }
          later(25 * (1 + draw(fastRecovery && id === '1' ? 4 : 26)), land);
        },
      },
      {
        ready: (seq) => publish({ kind: 'ready', id, seq }),
        intent: (intent) => {
          const { pos, playing } = intent;
          if (stops) {
            assert.ok(id === '0' && playing, 'unexpected command during a run of skips');
            assert.ok(
              stops.some((stop) => pos >= stop && pos - stop < 1),
              `${pos} is not a stop in ${stops}`,
            );
          } else assert.deepEqual({ id, pos, playing }, expected, 'unexpected playback command');
          expected = null;
          publish({
            kind: 'intent',
            id,
            intent: { ...intent, mediaId, source: playbackSource(room) },
          });
        },
      },
      () => false,
      () => false,
    );
    const follow = () => {
      const line = room.timeline;
      const source = playbackSource(room);
      later(down, () => {
        sync.follow({ line, source, offset: clock.offset, mayControl: true, alone: false });
      });
    };
    function join() {
      link.online = true;
      clock.observe(Date.now() - down, Date.now() - down - up, Date.now());
      send({ kind: 'join', id, name: id, key: id });
      send({ kind: 'measure', id, roundTrip: clock.roundTrip! });
      follow();
    }
    let wait = notWaiting;
    function sample() {
      sync.tick();
      const before = wait.wait;
      wait = checkWait(wait, link.ad ? null : video, link.ad, Date.now(), false, sync.seeking);
      if (before !== wait.wait) publish({ kind: 'wait', id, wait: wait.wait });
    }
    return { id, link, video, sync, join, follow, sample, observe };
  }

  const peers = Array.from({ length: 4 + draw(7) }, (_, i) => makePeer(String(i)));
  function advance(ms: number) {
    for (let elapsed = 0; elapsed < ms; elapsed += 25) {
      for (const { video, link } of peers) {
        if (link.online && !link.ad && !video.paused && !video.seeking && video.readyState >= 3)
          video.currentTime += video.playbackRate * 0.025;
      }
      t.mock.timers.tick(25);
      for (let i = 0; i < pending.length;) {
        if (pending[i]!.due <= Date.now()) pending.splice(i, 1)[0]!.run();
        else i++;
      }
      if (nextDeadline(room) <= Date.now()) send({ kind: 'tick' });
      if ((Date.now() - origin) % 250 === 0) {
        for (const peer of peers) if (peer.link.online) peer.sample();
      }
    }
  }

  try {
    for (const peer of peers) peer.join();
    const actor = peers[0]!;
    const stalled = peers[1]!;
    const ad = peers[2]!;
    const gone = peers[3]!;
    advance(750);
    stalled.video.readyState = 2;
    advance(3_250 + draw(10) * 25);
    assert.equal(room.members[1]?.wait, 'buffering');
    ad.link.ad = true;
    gone.link.online = false;
    gone.link.generation++;
    gone.sync.stop();
    send({ kind: 'lost', id: gone.id });
    advance(750);
    assert.equal(room.members[2]?.wait, 'ad');

    function scrub(target: number) {
      const { sync, video, id } = actor;
      sync.userSeeking();
      actor.link.seek++; // Cancel an unfinished seek, preserving any queued completion.
      video.seeking = true;
      if (!video.paused) {
        video.paused = true;
        actor.observe('pause');
      }
      advance(25 * (1 + draw(12)));
      video.currentTime = target;
      video.seeking = false;
      expected = { id, pos: target, playing: true };
      actor.observe('seeked');
      advance(250);
      assert.equal(expected, null, 'viewer scrub was lost');
    }
    /** Taps a skip key several times, faster than the room can answer. */
    function skip(taps: number): number {
      const { sync, video } = actor;
      const landed: number[] = (stops = []);
      const from = video.currentTime;
      const began = Date.now();
      for (let tap = 0; tap < taps; tap++) {
        sync.userSeeking();
        actor.link.seek++;
        video.seeking = true;
        video.currentTime += 10;
        landed.push(video.currentTime);
        advance(25 * draw(4));
        video.seeking = false;
        actor.observe('seeked');
        advance(25 * (1 + draw(16)));
      }
      // Lining up between two taps can land up to 1.1 s off here. A lost tap is ten.
      const played = (Date.now() - began) / 1000;
      const off = landed.at(-1)! - from - 10 * taps;
      assert.ok(off > -1.1 * taps && off < played + 1.1 * taps, `${off}s off after ${taps} taps`);
      advance(5_000);
      stops = null;
      const late = room.timeline.pos - landed.at(-1)!;
      // The room keeps positions to the millisecond.
      assert.ok(late > -0.001 && late < 1, `the room is ${late}s off the last skip`);
      return room.timeline.pos;
    }
    const target = 100 + draw(1_000);
    scrub(target);
    advance(250 + 25 * draw(20));
    assert.equal(room.timeline.pos, target);
    const adFirst = draw(2) === 0;
    for (const endAd of [adFirst, !adFirst]) {
      if (endAd) {
        ad.link.ad = false;
        ad.video.paused = false;
        ad.sync.noticed('play');
      } else stalled.video.readyState = 4;
      if (endAd === adFirst) {
        gone.join();
        advance(1_000 + 25 * draw(40));
        assert.equal(room.timeline.hold, true);
        assert.equal(room.timeline.pos, target);
      }
    }

    // Let every buffered decoder finish, then scrub again during ordinary playback.
    advance(5_000);
    assert.equal(room.timeline.rate, 1);
    assert.equal(room.timeline.pos, target);
    for (const p of peers) assert.equal(p.video.paused, false, p.id);
    let final: number;
    if (skips) final = skip(skips);
    else {
      final =
        distance === undefined
          ? target + 90
          : Math.round((actor.video.currentTime + distance) * 1000) / 1000;
      scrub(final);
    }
    advance(20_000);
    assert.equal(room.timeline.pos, final);
    assert.equal(room.timeline.rate, 1);
    assert.equal(room.cue, null);
    assert.equal(room.members.length, peers.length);
    assert.ok(room.members.every((m) => !m.wait && m.goneSince === null));
    // Compute elapsed film time independently of the player's positionAt helper.
    const wanted = final + (Date.now() - room.timeline.at) / 1000;
    const positions = peers.map(({ video }) => video.currentTime);
    const spread = Math.max(...positions) - Math.min(...positions);
    assert.ok(spread < 0.12, `players are ${spread}s apart`);
    for (const { video, id } of peers) {
      assert.equal(video.paused, false, id);
      const drift = Math.abs(video.currentTime - wanted);
      assert.ok(drift < 0.12, `${id} drifted ${drift}s`);
    }

    // A seek shortcut that did nothing must not consume a subsequent real pause.
    actor.sync.userSeeking();
    advance(500);
    const stop = actor.video.currentTime;
    actor.video.paused = true;
    expected = { id: actor.id, pos: stop, playing: false };
    actor.observe('pause');
    advance(2_500);
    assert.equal(expected, null, 'viewer pause was lost');
    assert.equal(room.timeline.rate, 0);
    assert.equal(room.timeline.hold, false);
    assert.ok(Math.abs(room.timeline.pos - stop) < 0.001);
    for (const { video, id } of peers) assert.equal(video.paused, true, id);
  } catch (cause) {
    const replay = `WATCHSESH_SYNC_SEED=${seed} pnpm exec tsx --test tests/playback-peers.test.ts`;
    throw new Error(`${replay} at ${Date.now() - origin}ms`, { cause });
  } finally {
    for (const peer of peers) peer.sync.stop();
  }
}
