import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import * as shared from '../packages/shared/src/index';
import type { WatchTab } from '../apps/extension/src/sesh/watch-tab';
import { deferred, flush, loadRuntime } from './helpers/runtime';

const code = 'QA234DEFGH';
const movie = 'https://www.netflix.com/watch/81234567';
const nextMovie = 'https://www.netflix.com/watch/81234568';
const elsewhere = 'https://example.test/';
const closed = () => undefined;
const loaded = async () => undefined;

type WaitMessage = {
  data: shared.Wait | null;
  sender: { url?: string; tab?: { id: number; url?: string } };
};

type NewWatchTab = new (
  onClose: () => void,
  onLoad: () => Promise<void>,
  onLeave: () => void,
) => WatchTab;

function harness(t: TestContext) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: 10_000 });
  let room = shared.openRoom(
    code,
    {
      service: 'netflix',
      mediaId: '81234567',
      title: '',
      pos: 10,
      playing: true,
      control: 'everyone',
    },
    Date.now(),
  );
  for (const id of ['viewer', 'peer'])
    room = shared.step(room, { kind: 'join', id, name: id, key: id }, Date.now());

  let state = {
    tabId: 7,
    membership: { code, memberId: 'viewer', token: 'fixture' },
    room: shared.viewOf(room, 0, Date.now()),
    notice: null as string | null,
  };
  let updated!: (tabId: number, change: { url?: string }) => void;
  let queuedRead: ReturnType<typeof deferred<typeof state>> | undefined;
  let url = movie;
  let pendingUrl: string | undefined;
  let lookupFails = false;
  const handlers = new Map<string, (message: WaitMessage) => Promise<void>>();
  const browser = {
    tabs: {
      onRemoved: { addListener() {} },
      onReplaced: { addListener() {} },
      onUpdated: { addListener: (listener: typeof updated) => (updated = listener) },
      async get() {
        if (lookupFails) throw new Error('temporarily unavailable');
        return { id: 7, url, pendingUrl };
      },
    },
    runtime: { onInstalled: { addListener() {} }, onConnect: { addListener() {} } },
    alarms: {
      onAlarm: { addListener() {} },
      async get() {
        return true;
      },
    },
  };
  const storage = {
    async readSesh() {
      const queued = queuedRead;
      queuedRead = undefined;
      return queued ? queued.promise : state;
    },
    async updateSesh(change: (current: typeof state) => typeof state) {
      state = change(state);
    },
    withNotice: (current: typeof state, notice: string) => ({ ...current, notice }),
    withoutNotice: (current: typeof state, notice: string) =>
      current.notice === notice ? { ...current, notice: null } : current,
  };
  const watchTabFile = new URL('../apps/extension/src/sesh/watch-tab.ts', import.meta.url);
  const { WatchTab: Tab } = loadRuntime<{ WatchTab: NewWatchTab }>(watchTabFile, {
    'wxt/browser': { browser },
    './state': storage,
    '../messaging': {},
  });
  class Sesh {
    tab = new Tab(closed, loaded, () => void this.wait(null));
    async wait(wait: shared.Wait | null) {
      room = shared.step(room, { kind: 'wait', id: 'viewer', wait }, Date.now());
      state = { ...state, room: shared.viewOf(room, state.room.rev + 1, Date.now()) };
    }
    async resume() {}
  }
  loadRuntime(new URL('../apps/extension/src/entrypoints/background.ts', import.meta.url), {
    'wxt/browser': { browser },
    'wxt/utils/define-background': { defineBackground: (init: () => void) => init() },
    '../messaging': {
      onMessage: (name: string, handler: (message: WaitMessage) => Promise<void>) =>
        handlers.set(name, handler),
    },
    '../storage/host': { onHostChange() {} },
    '../storage/pairing': { configurePairing() {} },
    '../sesh/sesh': { Sesh },
    '../sesh/watch-tab': {},
    '../sesh/chat-log': {},
    '../sesh/state': { ...storage, seshState: { watch() {} } },
    '../storage/overlay': {},
    '../storage/settings': {},
  });
  return {
    get room() {
      return room;
    },
    report(wait: shared.Wait | null, sender?: WaitMessage['sender']) {
      const reporting = sender ?? { url, tab: { id: 7, url } };
      return handlers.get('player:wait')!({ data: wait, sender: reporting });
    },
    deferRead() {
      const before = state;
      const pending = deferred<typeof state>();
      queuedRead = pending;
      return () => pending.resolve(before);
    },
    navigate(target: string) {
      url = target;
      updated(7, { url });
    },
    failLookup(unavailable: boolean) {
      lookupFails = unavailable;
    },
    pending(target: string) {
      pendingUrl = target;
    },
  };
}

test('a wait from a departing watch document cannot pause the room after navigation', async (t) => {
  const h = harness(t);
  await flush();
  const release = h.deferRead();
  const late = h.report('ad');
  h.navigate(elsewhere);
  await flush();
  assert.equal(h.room.timeline.hold, false);
  release();
  await late;
  assert.equal(h.room.timeline.hold, false);
  assert.equal(h.room.members[0]?.wait, null);
});

test('only the current title can report or clear its wait during a same-tab change', async (t) => {
  const h = harness(t);
  await flush();
  h.navigate(nextMovie);
  await h.report('ad');
  assert.equal(h.room.timeline.hold, true);
  await h.report(null, { url: movie, tab: { id: 7, url: movie } });
  assert.equal(h.room.timeline.hold, true);
  await h.report(null);
  assert.equal(h.room.timeline.hold, false);
});

test('an outgoing ad report cannot interrupt a pending navigation away', async (t) => {
  const h = harness(t);
  await flush();
  h.pending(elsewhere);
  await h.report('ad');
  assert.equal(h.room.timeline.hold, false);
});

test('a transient tab lookup failure can be retried by the current document', async (t) => {
  const h = harness(t);
  await flush();
  const sender = { tab: { id: 7, url: movie } };
  h.failLookup(true);
  await assert.rejects(h.report('ad', sender), /temporarily unavailable/);
  assert.equal(h.room.timeline.hold, false);
  h.failLookup(false);
  await h.report('ad', sender);
  assert.equal(h.room.timeline.hold, true);
  await h.report(null, sender);
  assert.equal(h.room.timeline.hold, false);
});

test('a final clear can release the original wait while leaving the service', async (t) => {
  const h = harness(t);
  await flush();
  await h.report('ad');
  assert.equal(h.room.timeline.hold, true);
  h.pending(elsewhere);
  await h.report(null);
  assert.equal(h.room.timeline.hold, false);
});
