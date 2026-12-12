import assert from 'node:assert/strict';
import test from 'node:test';
import { CHANNELS, FrameClock, program } from '../apps/web/src/bot-program';
import { EXCHANGES, SIGHTINGS } from '../apps/web/src/bot-lines';

test('every sighting gets a turn and all its lines play before an encore', () => {
  const show = program();
  let last = '';
  const seen = new Set<string>();
  for (let pass = 0; pass < 8; pass++) {
    const round = new Set<string>();
    for (let turn = 0; turn < CHANNELS.length; turn++) {
      const { sighting, dialogue } = show.tune();
      assert.notEqual(sighting, last);
      assert.ok(SIGHTINGS[sighting].includes(dialogue));
      assert.notEqual(dialogue.by, dialogue.to);
      assert.ok(!round.has(sighting));
      round.add(sighting);
      last = sighting;
      seen.add(dialogue.say + dialogue.reply);
    }
    assert.equal(round.size, 10);
  }
  assert.equal(seen.size, 80);
  assert.equal(new Set(EXCHANGES.map(() => show.exchange())).size, EXCHANGES.length);
});

test('TV events and games have breathing room, even at the extremes of the shuffle', () => {
  for (const fixed of [0, 0.49, 0.999]) {
    const show = program(() => fixed);
    let last = '';
    let gap = 0;
    for (let i = 0; i < 200; i++) {
      const next = show.next();
      assert.notEqual(next, last);
      if (next === 'tv') {
        if (last) assert.ok(gap > 0 && gap < 4);
        gap = 0;
        show.tune();
      } else gap++;
      last = next;
    }
  }
});

test('idle rendering stays capped on high refresh displays and resumes without a burst', () => {
  for (const hz of [60, 90, 120, 144]) {
    for (const fps of [20, 24, 30, 48]) {
      const clock = new FrameClock();
      let rendered = 0;
      for (let i = 0; i < hz * 10; i++) {
        if (clock.take((i * 1000) / hz, fps)) rendered++;
      }
      assert.equal(rendered, fps * 10);
      clock.reset(60_000);
      assert.ok(clock.take(60_010, fps) <= 0.011);
      assert.equal(clock.take(60_011, fps), 0);
    }
  }
});
