import assert from 'node:assert/strict';
import test from 'node:test';
import { checkSequences } from './helpers/sequences';

test('sequence checks cover every order including repeated events', async () => {
  const seen: string[] = [];
  await checkSequences(['a', 'b'], 2, (trace) => {
    seen.push(trace.join(''));
  });
  assert.deepEqual(seen, ['aa', 'ab', 'ba', 'bb']);
});

test('reduction skips unrelated failures and can remove several events at once', async () => {
  await assert.rejects(
    checkSequences(['a', 'b'], 4, async (trace) => {
      if (!trace.length) throw new Error('unrelated');
      if (trace.join('') === 'aaba' || trace.join('') === 'ba') throw new Error('out of order');
    }),
    (error: Error) => {
      assert.equal(error.message, 'Failing events: ["b","a"] (from ["a","a","b","a"])');
      assert.ok(error.cause instanceof Error);
      assert.equal(error.cause.message, 'out of order');
      return true;
    },
  );
});
