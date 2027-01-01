import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import * as shared from '../packages/shared/src/index';
import type { PlayerWait, WaitReply } from '../apps/extension/src/messaging';
import type { WatchTab } from '../apps/extension/src/sesh/watch-tab';
import { deferred, flush, loadRuntime } from './helpers/runtime';

const code = 'QA234DEFGH';
const movie = 'https://www.netflix.com/watch/81234567';
const nextMovie = 'https://www.netflix.com/watch/81234568';
const elsewhere = 'https://example.test/';
const closed = () => undefined;
const loaded = async () => undefined;

type WaitMessage = {
  data: PlayerWait;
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
  let replaced!: (added: number, removed: number) => void;
  let updated!: (tabId: number, change: { url?: string }) => void;
  let queuedRead: ReturnType<typeof deferred<typeof state>> | undefined;
  let url = movie;
  let pendingUrl: string | undefined;
  let lookupFails = false;
  let pausedLookup: ReturnType<typeof deferred<void>> | undefined;
  let afterLookup: (() => void) | undefined;
  const handlers = new Map<string, (message: WaitMessage) => Promise<WaitReply>>();
  const browser = {
    tabs: {
      onRemoved: { addListener() {} },
      onReplaced: { addListener: (listener: typeof replaced) => (replaced = listener) },
      onUpdated: { addListener: (listener: typeof updated) => (updated = listener) },
      async get(id: number) {
        if (lookupFails) throw new Error('temporarily unavailable');
        const pause = pausedLookup;
        pausedLookup = undefined;
        if (pause) await pause.promise;
        const done = afterLookup;
        afterLookup = undefined;
        done?.();
        return { id, url, pendingUrl };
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
      onMessage: (name: string, handler: (message: WaitMessage) => Promise<WaitReply>) =>
        handlers.set(name, handler),
    },
    '../storage/host': { onHostChange() {}, hostRevision: () => 0 },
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
    report(wait: shared.Wait | null, sender?: WaitMessage['sender'], sampled = url) {
      const reporting = sender ?? { url, tab: { id: 7, url } };
      const mediaId = shared.servicePage(sampled)?.mediaId ?? null;
      return handlers.get('player:wait')!({
        data: { service: 'netflix', mediaId, wait },
        sender: reporting,
      });
    },
    deferRead() {
      const before = state;
      const pending = deferred<typeof state>();
      queuedRead = pending;
      return () => pending.resolve(before);
    },
    deferReadAfterLookup() {
      const pending = deferred<typeof state>();
      const reached = deferred<void>();
      afterLookup = () => {
        queuedRead = pending;
        reached.resolve();
      };
      return { reached: reached.promise, release: () => pending.resolve(state) };
    },
    replace(target: string) {
      url = target;
      replaced(8, 7);
    },
    navigate(target: string) {
      url = target;
      updated(7, { url });
    },
    failLookup(unavailable: boolean) {
      lookupFails = unavailable;
    },
    deferLookup() {
      const pending = deferred<void>();
      pausedLookup = pending;
      return () => pending.resolve();
    },
    pending(target: string | undefined) {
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
  await h.report(null, { url: movie, tab: { id: 7, url: movie } }, movie);
  assert.equal(h.room.timeline.hold, true);
  await h.report(null);
  assert.equal(h.room.timeline.hold, false);
});

test('SPA playback can report and clear a wait when sender URL still names the old title', async (t) => {
  const h = harness(t);
  await flush();
  const sender = { url: movie, tab: { id: 7, url: movie } };
  h.navigate(nextMovie);
  await h.report('ad', sender);
  assert.equal(h.room.timeline.hold, true);
  await h.report(null, sender);
  assert.equal(h.room.timeline.hold, false);
});

test('a committed departure invalidates a wait whose tab check already finished', async (t) => {
  const h = harness(t);
  await flush();
  await h.report('ad');
  const { reached, release } = h.deferReadAfterLookup();
  const late = h.report('buffering');
  await reached;
  await flush();
  h.navigate(elsewhere);
  await flush();
  assert.equal(h.room.members[0]?.wait, null);
  release();
  await late;
  assert.equal(h.room.members[0]?.wait, null);
  assert.equal(h.room.timeline.hold, false);
});

test('a delayed departure cannot clear an ad after the same tab returns', async (t) => {
  const h = harness(t);
  await flush();
  const release = h.deferRead();
  h.navigate(elsewhere);
  h.navigate(movie);
  await flush();
  await h.report('ad');
  assert.equal(h.room.members[0]?.wait, 'ad');
  release();
  await flush();
  assert.equal(h.room.members[0]?.wait, 'ad');
  assert.equal(h.room.timeline.hold, true);
});

test('a slow older tab lookup cannot restore a wait after it has cleared', async (t) => {
  const h = harness(t);
  await flush();
  const release = h.deferLookup();
  const older = h.report('ad');
  await flush();
  await h.report(null);
  release();
  await older;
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

test('a preloaded replacement off the service releases the old player’s hold', async (t) => {
  const h = harness(t);
  await flush();
  await h.report('buffering');
  assert.equal(h.room.timeline.hold, true);
  h.replace(elsewhere);
  await flush();
  assert.equal(h.room.members[0]?.wait, null);
  assert.equal(h.room.timeline.hold, false);
});

test('a canceled title navigation can retry the original player’s wait change', async (t) => {
  const h = harness(t);
  await flush();
  for (const wait of ['ad', null] as const) {
    h.pending(nextMovie);
    assert.equal(await h.report(wait), 'navigating');
    assert.equal(h.room.timeline.hold, wait === null);
    h.pending(undefined);
    await h.report(wait);
    assert.equal(h.room.timeline.hold, wait === 'ad');
  }
});
