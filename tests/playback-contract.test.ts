import assert from 'node:assert/strict';
import test from 'node:test';
import { openRoom, step, viewOf, type RoomInput } from '../packages/shared/src/index';

// Independent examples of the playback contract. Neither the expected position
// nor the start time uses the reducer's projection or deadline helpers.
test('a ready subset cannot start a held room before the last blocker clears', () => {
  for (let size = 2; size <= 10; size++) {
    const ids = Array.from({ length: size }, (_, i) => String(i));
    for (const last of ['ready', 'ad', 'buffering'] as const) {
      for (const pause of [false, true]) {
        let room = openRoom(
          'QA234DEFGH',
          {
            service: 'netflix',
            mediaId: '12345678',
            title: '',
            playing: true,
            pos: 60,
            control: 'everyone',
          },
          0,
        );
        const apply = (input: RoomInput, at: number) => {
          room = step(room, input, at);
        };
        const check = (at: number, pos: number, hold: boolean, rate: number) => {
          const line = viewOf(room, 1, at).timeline;
          assert.deepEqual(
            [line.pos, line.hold, line.rate],
            [pos, hold, rate],
            `${size} ${last} ${pause} at ${at}`,
          );
        };
        for (const id of ids) apply({ kind: 'join', id, key: id, name: id }, 0);
        const press = (playing: boolean, pos: number, at: number) =>
          apply(
            {
              kind: 'intent',
              id: '0',
              intent: { mediaId: '12345678', pos, playing, rolling: false, at },
            },
            at,
          );
        check(1_125, 61.125, false, 1);
        apply({ kind: 'wait', id: '0', wait: 'buffering' }, 1_125);
        apply({ kind: 'wait', id: '1', wait: 'ad' }, 1_300);
        check(2_000, 61.125, true, 0);
        press(true, 90, 2_000);
        const seq = room.timeline.seq;
        for (const id of ids.slice(1)) apply({ kind: 'ready', id, seq }, 2_100);
        apply({ kind: 'ready', id: '0', seq: seq - 1 }, 2_200);
        const clear = (key: typeof last, at: number) => {
          if (key === 'ready') apply({ kind: 'ready', id: '0', seq }, at);
          else apply({ kind: 'wait', id: key === 'ad' ? '1' : '0', wait: null }, at);
        };
        for (const key of ['ad', 'buffering', 'ready'] as const) {
          if (key !== last) clear(key, 2_400);
        }
        apply({ kind: 'tick' }, 2_500);
        check(2_500, 90, true, 0);
        if (pause) press(false, 85, 2_550);
        clear(last, 2_600);
        apply({ kind: 'tick' }, 5_001);
        // With the default 250 ms lead a resumed film starts at 2,850 ms.
        // A manual pause replaces the seek and stays put across the old deadline.
        if (pause) check(5_001, 85, false, 0);
        else check(5_001, 92.151, false, 1);
      }
    }
  }
});
