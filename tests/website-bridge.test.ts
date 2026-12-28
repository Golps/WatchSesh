import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { BRIDGE_MARK, type SiteAnswer } from '../packages/shared/src/index';
import { flush, loadRuntime } from './helpers/runtime';

const origin = 'https://watchsesh.example';
const status = {
  ok: true,
  status: { version: '1.7.4', link: 'off', code: null, notice: null, name: null },
} satisfies SiteAnswer;

function start(t: TestContext, unavailable: 'storage' | 'message' | 'status' | 'refused') {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const location = new URL('/join', origin);
  const window = { location, top: null as unknown };
  window.top = window;
  const marked = new Set<string>();
  const document = {
    documentElement: {
      setAttribute: (name: string) => marked.add(name),
      removeAttribute: (name: string) => marked.delete(name),
    },
  };
  for (const [name, value] of Object.entries({ window, location, document })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, name, previous);
      else Reflect.deleteProperty(globalThis, name);
    });
  }
  let reads = 0;
  let probes = 0;
  const listeners: string[] = [];
  const invalidated: (() => void)[] = [];
  const ctx = {
    isInvalid: false,
    onInvalidated(listener: () => void) {
      invalidated.push(listener);
    },
    addEventListener(_target: unknown, event: string) {
      listeners.push(event);
    },
    abort() {
      this.isInvalid = true;
      for (const invalidate of invalidated) invalidate();
    },
    setTimeout,
  };
  const { default: script } = loadRuntime<{ default: { main(ctx: unknown): Promise<void> } }>(
    new URL('../apps/extension/src/entrypoints/watchsesh.content.ts', import.meta.url),
    {
      'wxt/utils/define-content-script': { defineContentScript: (value: unknown) => value },
      '../storage/host': {
        async loadHost() {
          if (++reads === 1 && unavailable === 'storage') throw new Error('storage opening');
          return { origin };
        },
        pairingItem: { watch: () => () => undefined },
      },
      '../messaging': {
        async sendMessage(): Promise<SiteAnswer> {
          if (++probes === 1) {
            if (unavailable === 'message') throw new Error('background opening');
            if (unavailable === 'status') return { ok: false, code: 'S01' };
          }
          return unavailable === 'refused' ? { ok: false, code: 'E01' } : status;
        },
      },
      '../utils/railway-dashboard': { watchRailwayDashboard() {} },
    },
  );
  return { run: () => script.main(ctx), marked, listeners, ctx, probes: () => probes };
}

for (const unavailable of ['storage', 'message', 'status'] as const) {
  test(`a transient ${unavailable} failure cannot strand an invite without its bridge`, async (t) => {
    const h = start(t, unavailable);
    const ready = h.run().catch(() => undefined);
    await flush();
    assert.equal(h.marked.has(BRIDGE_MARK), false);
    t.mock.timers.tick(1_000);
    await ready;
    assert.equal(h.marked.has(BRIDGE_MARK), true);
    assert.deepEqual(h.listeners, ['message']);
  });
}

test('a refused or invalidated bridge startup never marks the page', async (t) => {
  const h = start(t, 'refused');
  await h.run();
  t.mock.timers.tick(1_000);
  assert.equal(h.probes(), 1);
  assert.equal(h.marked.has(BRIDGE_MARK), false);
  assert.deepEqual(h.listeners, []);
});

test('invalidating the bridge before retry prevents a second status request', async (t) => {
  const h = start(t, 'message');
  const ready = h.run();
  await flush();
  h.ctx.abort();
  t.mock.timers.tick(1_000);
  await ready;
  assert.equal(h.probes(), 1);
  assert.equal(h.marked.has(BRIDGE_MARK), false);
  assert.deepEqual(h.listeners, []);
});
