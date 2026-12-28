import assert from 'node:assert/strict';
import test from 'node:test';
import { ensemble } from '../apps/web/src/demo/ensemble';
import { TOPICS } from '../apps/web/src/demo/small-talk';
import { understanding, unpack } from '../apps/web/src/demo/understand';
import { WORDS } from '../apps/web/src/demo/words';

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

const moment = { playing: true, at: 12, length: 30, me: 'Maya' };

function friends(seed = 42) {
  const cast = ensemble(random(seed));
  cast.learn(WORDS);
  return cast;
}

test('friends carry out a request however it is worded', () => {
  const cast = friends();
  for (const text of ['pause', 'pause ?', 'puase', 'yo can we stop it for a sec', 'halt the flick'])
    assert.deepEqual(cast.reply(text, moment).move, { playing: false }, text);
  for (const text of ['press play', 'unpause', 'ok lets keep going', 'im back'])
    assert.deepEqual(cast.reply(text, { ...moment, playing: false }).move, { playing: true }, text);
  assert.deepEqual(cast.reply('go back', moment).move, { playing: true, to: 7 });
  assert.deepEqual(cast.reply('go back 10 seconds', moment).move, { playing: true, to: 2 });
  assert.deepEqual(cast.reply('skip to 0:20', moment).move, { playing: true, to: 20 });
  assert.deepEqual(cast.reply('skip ahead 90 seconds', moment).move, { playing: true, to: 29 });
  assert.deepEqual(cast.reply('start over', moment).move, { playing: true, to: 0 });
});

test('talking about the remote does not press it', () => {
  const cast = friends();
  for (const text of [
    'who paused it?',
    'why did you pause',
    'dont pause it',
    'can everyone pause?',
  ])
    assert.equal(cast.reply(text, moment).move, undefined, text);
  assert.match(cast.reply('pause', { ...moment, playing: false }).line, /paused/i);
  assert.equal(cast.reply('pause', { ...moment, playing: false }).move, undefined);
});

test('a yes accepts what a friend just offered', () => {
  const cast = friends();
  assert.match(cast.reply('sorry i was on my phone', moment).line, /\?$/);
  assert.deepEqual(cast.reply('yes', moment).move, { playing: true, to: 7 });
  assert.equal(cast.reply('yes', moment).move, undefined);
});

test('friends understand messages that are not in their examples', () => {
  const { understand } = understanding(TOPICS, unpack(WORDS));
  const examples = new Set(TOPICS.flatMap(({ says }) => says.split('|')));
  const wordings = Object.entries({
    mid: ['looks like a pretty mid film to me', 'honestly pretty mid'],
    title: ['yo what movie we watching', 'which film is this'],
    whatsup: ['hey, what’s up'],
    bots: ['are you a real human'],
    free: ['do i gotta pay for this'],
    robots: ['that robot is enormous'],
    pets: ['my kitten is asleep next to me'],
    crisis: ['sometimes i just want to die', 'i dont see a reason to live'],
  });
  for (const [id, texts] of wordings)
    for (const text of texts) {
      assert.ok(!examples.has(text), text);
      assert.equal(understand(text)?.id, id, text);
    }
  assert.equal(understand('quantum computers use qubits'), undefined);
});

test('every topic recognizes its own examples and has something to say', () => {
  assert.equal(new Set(TOPICS.map(({ id }) => id)).size, TOPICS.length);
  const { understand } = understanding(TOPICS, unpack(WORDS));
  for (const { id, says, lines } of TOPICS) {
    assert.ok(lines.length, id);
    assert.equal(understand(says.split('|')[0]!)?.id, id);
  }
});

test('named and quoted friends answer for themselves, without repeating a line', () => {
  const cast = friends();
  assert.equal(cast.reply('emma what do you think', moment).who, 'mo');
  assert.equal(cast.reply('haha', { ...moment, to: 'dot' }).who, 'dot');
  const answers = Array.from({ length: 12 }, () => cast.reply('what is your name', moment).line);
  assert.ok(answers.every((line, i) => line !== answers[i - 1]));
  assert.match(cast.reply('whats my name', { ...moment, me: 'Taylor' }).line, /Taylor/);
  assert.ok(cast.reply('my uncle repairs antique doorknobs', moment).line);
});
