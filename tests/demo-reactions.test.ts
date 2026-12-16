import assert from 'node:assert/strict';
import test from 'node:test';
import { ensemble } from '../apps/web/src/demo/ensemble';

function random(seed: number) {
  let state = seed;
  return () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

test('only friends comment on the movie, at most once per cue and never across a seek', () => {
  const cast = ensemble(random(71));
  const speakers = new Set<string>();
  let previous: string | undefined;
  let lastLine = -Infinity;
  for (let lap = 0; lap < 50; lap++) {
    const offset = lap * 30_000;
    assert.equal(cast.scene(1, 17.5, offset), undefined);
    assert.equal(cast.scene(19.7, 16, offset), undefined);
    for (const at of [5.7, 19.1]) {
      const now = offset + at * 1000;
      const beat = cast.scene(at - 0.1, at, now);
      if (beat) {
        assert.ok(beat.line);
        assert.notEqual(beat.who, previous);
        assert.ok(now - lastLine >= 13_000);
        speakers.add(beat.who);
        previous = beat.who;
        lastLine = now;
        assert.equal(cast.scene(at - 0.1, at, now + 80), undefined);
      }
      assert.equal(cast.scene(at, at + 0.04, now + 40), undefined);
    }
  }
  assert.deepEqual([...speakers].toSorted(), ['bun', 'dot', 'mo']);
});

test('an active conversation takes priority over movie comments', () => {
  const cast = ensemble(random(11));
  cast.quietUntil(10_000);
  assert.equal(cast.scene(5.6, 5.7, 5700), undefined);
  assert.ok(cast.scene(19, 19.1, 19_100)?.line);
});

test('chat varies across restarts and handles questions without inventing replies', () => {
  const cast = ensemble(random(42));
  const openings = Array.from({ length: 12 }, () => cast.line('welcome'));
  assert.equal(new Set(openings.slice(0, 3)).size, 3);
  assert.ok(openings.every((message, i) => message !== openings[i - 1]));
  assert.match(cast.reply('What movie is this?', true)!.line, /Tears of Steel/);
  assert.equal(cast.reply('What is my name?', true)?.line, undefined);
  assert.ok(cast.reply('brb', false)?.line);
});
