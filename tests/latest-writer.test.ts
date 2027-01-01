import assert from 'node:assert/strict';
import test from 'node:test';
import { LatestWriter } from '../apps/extension/src/utils/latest-writer';

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

test('call state writes serialize, coalesce toggles, and finish with leave', async () => {
  const sent: (string | null)[] = [];
  let release!: () => void;
  const writer = new LatestWriter<string | null>(
    async (value) => {
      sent.push(value);
      if (sent.length === 1)
        await new Promise<void>((resolve) => {
          release = resolve;
        });
    },
    () => assert.fail('unexpected write failure'),
  );
  writer.set('camera-on');
  writer.set('muted');
  writer.set('camera-off');
  assert.deepEqual(sent, ['camera-on']);
  writer.set(null);
  release();
  await flush();
  assert.deepEqual(sent, ['camera-on', null]);
});

test('a failed call state write does not prevent the next state', async () => {
  const sent: number[] = [];
  const errors: unknown[] = [];
  const writer = new LatestWriter<number>(
    async (value) => {
      sent.push(value);
      if (value === 1) throw new Error('offline');
    },
    (error) => errors.push(error),
  );
  writer.set(1);
  writer.set(2);
  await flush();
  assert.deepEqual(sent, [1, 2]);
  assert.equal(errors.length, 1);
});

const retryDelays = [0, 20];

// Let each failed write schedule its retry before advancing the clock.
async function finishRetries(t: test.TestContext) {
  await flush();
  for (const delay of retryDelays) {
    t.mock.timers.tick(delay);
    await flush();
  }
}

test('transient state failures retry without another user action', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let writes = 0;
  const writer = new LatestWriter(
    async () => {
      if (++writes < 3) throw new Error('offline');
    },
    () => assert.fail('recovered failures must not exhaust retries'),
    { delays: retryDelays, when: () => true },
  );
  writer.set('muted');
  await finishRetries(t);
  assert.equal(writes, 3);
});

test('leave supersedes a failed toggle immediately during retry backoff', async () => {
  const sent: (string | null)[] = [];
  const writer = new LatestWriter<string | null>(
    async (value) => {
      sent.push(value);
      if (value !== null) throw new Error('offline');
    },
    () => assert.fail('superseded retry should not fail'),
    { delays: [60_000], when: () => true },
  );
  writer.set('camera-on');
  await flush();
  writer.set(null);
  await flush();
  assert.deepEqual(sent, ['camera-on', null]);
});

test('retries are bounded and terminal failures are not retried', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const retryable of [true, false]) {
    let writes = 0;
    let errors = 0;
    const writer = new LatestWriter(
      async () => {
        writes++;
        throw new Error('failure');
      },
      () => {
        errors++;
      },
      { delays: retryDelays, when: () => retryable },
    );
    writer.set('state');
    await finishRetries(t);
    assert.equal(writes, retryable ? 3 : 1);
    assert.equal(errors, 1);
  }
});
