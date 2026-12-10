import assert from 'node:assert/strict';
import test from 'node:test';
import * as usage from '../apps/server/src/call-usage';
import { deferred, flush, loadRuntime } from './helpers/runtime';

function budget(measured: usage.Usage | null) {
  const data = new Map<string, unknown>([['measured', measured]]);
  const background: Promise<void>[] = [];
  const context = {
    storage: {
      get: async (key: string) => structuredClone(data.get(key)),
      put: async (key: string, value: unknown) => {
        data.set(key, structuredClone(value));
      },
    },
    waitUntil: (promise: Promise<void>) => {
      background.push(promise);
    },
  };
  class DurableObject {
    constructor(
      readonly ctx: unknown,
      readonly env: unknown,
    ) {}
  }
  const { RealtimeBudget } = loadRuntime<{
    RealtimeBudget: new (
      ctx: unknown,
      env: unknown,
    ) => {
      record(bytes: number): Promise<usage.CallAllowance>;
      allows(): Promise<usage.CallAllowance>;
    };
  }>(new URL('../apps/server/src/realtime-budget.ts', import.meta.url), {
    'cloudflare:workers': { DurableObject },
    './call-usage': usage,
  });
  return {
    instance: new RealtimeBudget(context, {
      REALTIME_ACCOUNT_ID: 'test',
      REALTIME_ANALYTICS_TOKEN: 'test',
    }),
    data,
    background,
  };
}

test('room reporting finishes while analytics is stalled; admissions share the refresh', async (t) => {
  const pending = deferred<Response>();
  let requests = 0;
  t.mock.method(globalThis, 'fetch', () => {
    requests++;
    return pending.promise;
  });
  const { instance, data, background } = budget({
    at: Date.now() - usage.MEASURE_EVERY - 1,
    bytes: 0,
  });
  let result: string | undefined;
  const recording = instance.record(123).then((value) => {
    result = value;
  });
  await flush();
  assert.equal(result, 'video', 'the room queue must not wait for the analytics response');
  assert.equal(requests, 1);
  assert.equal((data.get('reports') as usage.Usage[])[0]?.bytes, 123);
  let admitted = false;
  const admission = instance.allows().then(() => {
    admitted = true;
  });
  await flush();
  assert.equal(admitted, false, 'new call admission waits for the ongoing refresh');
  assert.equal(requests, 1);
  pending.resolve(
    Response.json({
      data: { viewer: { accounts: [{ sfu: [{ sum: { egressBytes: 10 } }], turn: [] }] } },
    }),
  );
  await Promise.all([recording, admission, ...background]);
  assert.equal(admitted, true);
});

test('stale or missing analytics still stops calls without waiting on a stalled refresh', async (t) => {
  const pending = deferred<Response>();
  t.mock.method(globalThis, 'fetch', () => pending.promise.then((response) => response.clone()));
  for (const measured of [null, { at: Date.now() - usage.MEASUREMENT_TRUSTED_FOR - 1, bytes: 0 }]) {
    const { instance } = budget(measured);
    let result: string | undefined;
    void instance.record(1).then((value) => {
      result = value;
    });
    await flush();
    assert.equal(result, 'none');
  }
  pending.resolve(Response.json({ errors: ['offline'] }, { status: 503 }));
  await flush();
});

test('fresh room reports enforce the budget immediately, even during a refresh', async (t) => {
  const pending = deferred<Response>();
  t.mock.method(globalThis, 'fetch', () => pending.promise.then((response) => response.clone()));
  const { instance, background } = budget({
    at: Date.now() - usage.MEASURE_EVERY - 1,
    bytes: usage.VIDEO_BUDGET_BYTES - 10,
  });
  assert.equal(await instance.record(10), 'voice');
  assert.equal(
    await instance.record(usage.REALTIME_BUDGET_BYTES - usage.VIDEO_BUDGET_BYTES),
    'none',
  );
  pending.resolve(Response.json({ errors: ['offline'] }, { status: 503 }));
  await Promise.all(background);
});

test('partial bandwidth data preserves the last reading and its expiry', async (t) => {
  let account: unknown;
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ data: { viewer: { accounts: [account] } } }),
  );
  for (account of [
    { sfu: [] },
    { turn: [] },
    { sfu: null, turn: [] },
    ...[
      {},
      { sum: {} },
      ...[null, '0', -1, 1.5].map((egressBytes) => ({ sum: { egressBytes } })),
    ].map((badGroup) => ({ sfu: [{ sum: { egressBytes: 0 } }], turn: [badGroup] })),
  ]) {
    const measured = {
      at: Date.now() - usage.MEASURE_EVERY - 1,
      bytes: usage.REALTIME_BUDGET_BYTES,
    };
    const { instance, data } = budget(measured);
    assert.equal(await instance.allows(), 'none');
    assert.deepEqual(data.get('measured'), measured);
  }
  account = { sfu: [], turn: [] };
  const { instance, data } = budget(null);
  assert.equal(
    await instance.allows(),
    'video',
    'both complete datasets can legitimately be empty',
  );
  assert.equal((data.get('measured') as usage.Usage).bytes, 0);
});
