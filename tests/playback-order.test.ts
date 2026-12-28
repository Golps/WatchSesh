import assert from 'node:assert/strict';
import test from 'node:test';
import { CUE_LIMIT, openRoom, step, type RoomInput } from '../packages/shared/src/index';
import { checkSequences } from './helpers/sequences';

const events = [
  'play',
  'nudge',
  'pause',
  'ready a',
  'ready b',
  'old ready',
  'old replay',
  'ad',
  'buffering',
  'recover',
] as const;

for (const start of ['seek', 'media'] as const) {
  test(`overlapping controls respect the ${start} cue and its original deadline`, async () => {
    const movie = '81234567';
    const mediaId = start === 'seek' ? movie : '81234568';
    let viewers = openRoom(
      'QA234DEFGH',
      {
        service: 'netflix',
        mediaId: movie,
        title: '',
        pos: 40,
        playing: true,
        control: 'everyone',
      },
      0,
    );
    for (const id of ['a', 'b']) {
      viewers = step(viewers, { kind: 'join', id, name: id, key: id }, 0);
    }
    const wish = { mediaId, pos: 0, playing: true, rolling: false, at: 0 };
    const cued = step(viewers, { kind: 'intent', id: 'a', intent: wish }, 0);

    await checkSequences(events, 4, (trace) => {
      let room = cued;
      let now = 0;
      let pos = 0;
      let paused = false;
      let interrupted = false;
      let waiting = false;
      const pending = new Set(['a', 'b']);
      const apply = (input: RoomInput) => {
        room = step(room, input, now);
      };
      const check = () => {
        const blocked = waiting || pending.size > 0;
        assert.equal(room.timeline.pos, pos, 'the latest target wins');
        assert.equal(room.timeline.hold, !paused && blocked, 'wait for outstanding players');
        assert.equal(room.timeline.rate, paused || blocked ? 0 : 1, 'only a clear start can play');
      };

      for (const event of trace) {
        now += 10;
        const seq = room.timeline.seq;
        if (event === 'play' || event === 'pause' || event === 'nudge') {
          // A second skip back can land at zero again while a peer is still seeking.
          // Only a different target needs fresh acknowledgements from both players.
          paused = event === 'pause';
          if (paused) {
            // A paused player reports nothing, so a peer may still be seeking.
            interrupted ||= pending.size > 0;
            pending.clear();
          } else if (interrupted) {
            interrupted = false;
            pending.add('a').add('b');
          }
          if (event === 'nudge') {
            pos++;
            if (pending.size) pending.add('a').add('b');
          }
          const pressId = `press-${now}`;
          const intent = { ...wish, pos, playing: !paused, at: now, pressId };
          apply({ kind: 'intent', id: 'a', intent });
          assert.equal(room.timeline.seq, seq + 1, 'a new command gets a new revision');
          assert.equal(room.timeline.pressId, pressId, 'acknowledge the latest press');
        } else if (event === 'ready a' || event === 'ready b') {
          const id = event === 'ready a' ? 'a' : 'b';
          pending.delete(id);
          apply({ kind: 'ready', id, seq });
        } else if (event === 'old ready') {
          apply({ kind: 'ready', id: 'b', seq: seq - 1 });
        } else if (event === 'old replay') {
          apply({ kind: 'intent', id: 'b', intent: { ...wish, pos: 40, replaySeq: seq - 1 } });
        } else {
          waiting = event !== 'recover';
          apply({ kind: 'wait', id: 'b', wait: event === 'recover' ? null : event });
        }
        check();
      }

      now = CUE_LIMIT[start] - 1;
      apply({ kind: 'tick' });
      check();
      now++;
      pending.clear();
      apply({ kind: 'tick' });
      check();
    });
  });
}
