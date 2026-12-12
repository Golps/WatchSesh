import assert from 'node:assert/strict';
import test from 'node:test';
import { reactions } from '../apps/web/src/demo/cams';
import { ensemble } from '../apps/web/src/demo/ensemble';

function random(seed: number) {
  let state = seed;
  return () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

function fixture(id: 'pip' | 'bun' | 'mo' | 'dot', seed = 1) {
  const video = {
    playbackRate: 1,
    currentTime: 0,
    readyState: 2,
    seeking: false,
    paused: false,
    pause() {
      this.paused = true;
    },
  };
  const cam = reactions(id, video as HTMLVideoElement, random(seed));
  function frame() {
    const opacity = cam.frame(1 / 24, () => {
      video.paused = false;
    });
    if (!video.paused) video.currentTime += video.playbackRate / 24;
    return opacity;
  }
  return { cam, video, frame };
}

test('independent takes pause for natural rests, vary entries and keep laughs out of waits', () => {
  const signatures = new Set<string>();
  for (const [i, id] of (['pip', 'bun', 'mo', 'dot'] as const).entries()) {
    const { cam, video, frame } = fixture(id, i + 1);
    const quiet = new Set<number>();
    const rests: number[] = [];
    let previous = -1;
    let draws = 0;
    for (let tick = 0; tick < 24 * 120; tick++) {
      const time = video.currentTime;
      const sleeping = video.paused;
      if (frame()) {
        draws++;
        // Emma's eyebrow lift starts at frame 121, later than the other three.
        const smile = { pip: 113, bun: 109, mo: 121, dot: 108 }[id];
        assert.ok(time * 24 < smile || time > 7.2, id + ' laughed on standby');
      }
      if (sleeping && !video.paused) {
        const start = Math.floor(video.currentTime * 24);
        assert.notEqual(start, previous);
        previous = start;
        quiet.add(start);
        rests.push(tick);
      }
      if (tick === 240) {
        cam.react('notice');
        video.paused = false;
        assert.ok(video.currentTime < 3);
        const start = video.currentTime;
        cam.react('speak');
        assert.equal(video.currentTime, start);
      }
    }
    assert.ok(draws > 300 && draws < 24 * 120 * 0.75, 'distinct movement and rest');
    assert.ok(quiet.size >= 4);
    signatures.add(rests.slice(0, 6).join(','));
  }
  assert.equal(signatures.size, 4);
});

test('the preview keeps faces moving without freezing between short takes', () => {
  for (const [i, id] of (['pip', 'bun', 'mo', 'dot'] as const).entries()) {
    const { frame } = fixture(id, i + 1);
    let gap = 0;
    let longest = 0;
    let drawn = 0;
    for (let tick = 0; tick < 24 * 120; tick++) {
      if (frame()) {
        drawn++;
        gap = 0;
      } else longest = Math.max(longest, ++gap);
    }
    assert.ok(longest <= 16, `${id} froze for ${longest} frames`);
    assert.ok(drawn >= 120 * 14, `${id} averaged only ${drawn / 120} fresh frames per second`);
  }
});

test('repeating an interruption changes the reaction without resuming a laugh', () => {
  for (const id of ['pip', 'bun', 'mo', 'dot'] as const) {
    const { cam, video, frame } = fixture(id);
    let previous = -1;
    for (let round = 0; round < 6; round++) {
      cam.react('amused');
      cam.react('notice');
      const start = video.currentTime;
      assert.notEqual(start, previous);
      previous = start;
      cam.react('speak');
      assert.equal(video.currentTime, start);
      for (let i = 0; i < 120 && !video.paused; i++) {
        assert.ok(video.currentTime < 4.9);
        frame();
      }
      assert.ok(video.paused);
      cam.reset();
      video.paused = false;
    }
  }
});

test('only draw fresh frames, never an incomplete seek or the same paused frame', () => {
  const { cam, video } = fixture('mo');
  const sample = () => cam.frame(0, () => assert.fail('unexpected resume'));
  video.seeking = true;
  assert.equal(sample(), 0);
  video.seeking = false;
  video.readyState = 1;
  assert.equal(sample(), 0);
  video.readyState = 2;
  assert.equal(sample(), 1);
  assert.equal(sample(), 0);
  video.currentTime += 1 / 24;
  assert.equal(sample(), 1);
  cam.react('amused');
  assert.ok(sample() < 1);
});

test('one person responds at a time, with different reactions on replay and no skipped cues', () => {
  const cast = ensemble(random(71));
  const responses = new Set<string>();
  let lastLaugh = -Infinity;
  let lastLine = -Infinity;
  for (let lap = 0; lap < 50; lap++) {
    const offset = lap * 30_000;
    assert.equal(cast.scene(1, 17.5, offset), undefined);
    assert.equal(cast.scene(19.7, 16, offset), undefined);
    for (const at of [5.7, 10.4, 17.4, 19.1, 24.6, 28.1]) {
      const now = offset + at * 1000;
      const beat = cast.scene(at - 0.1, at, now);
      if (at === 17.4) responses.add(beat!.who);
      if (beat?.line) {
        assert.ok(now - lastLine >= 13_000);
        lastLine = now;
      }
      if (beat?.gesture === 'amused') {
        assert.ok(now - lastLaugh >= 47_000);
        lastLaugh = now;
      }
      assert.equal(cast.scene(at, at + 0.04, now + 40), undefined);
    }
  }
  assert.equal(responses.size, 4);
  assert.ok(Number.isFinite(lastLaugh) && Number.isFinite(lastLine));
});

test('chat varies across restarts and handles questions without inventing replies', () => {
  const cast = ensemble(random(42));
  const openings = Array.from({ length: 12 }, () => cast.line('video'));
  assert.equal(new Set(openings.slice(0, 4)).size, 4);
  assert.ok(openings.every((message, i) => message !== openings[i - 1]));
  assert.match(cast.reply('What movie is this?', true)!.line!, /Tears of Steel/);
  assert.equal(cast.reply('What is my name?', true)?.line, undefined);
  assert.ok(cast.reply('brb', false)?.line);
});
