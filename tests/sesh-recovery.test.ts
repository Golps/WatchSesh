import assert from 'node:assert/strict';
import test from 'node:test';
import * as shared from '../packages/shared/src/index';
import { PlayerSync } from '../apps/extension/src/player/player-sync';
import { watchWaits } from '../apps/extension/src/player/waits';
import { deferred, flush, loadRuntime } from './helpers/runtime';
import type { LinkEvents } from '../apps/extension/src/sesh/room-link';
import type { Follow, PlayerState } from '../apps/extension/src/messaging';
import type { SeshState } from '../apps/extension/src/sesh/state';
import type { ChatLog } from '../apps/extension/src/sesh/chat-log';
import type { Sesh } from '../apps/extension/src/sesh/sesh';

test('a saved session retries admission after waking offline without duplicating sockets', async () => {
  let state = {
    membership: { code: 'QA234DEFGH', memberId: 'viewer', token: 'synthetic' },
    link: 'live',
  };
  let available = false;
  let checks = 0;
  let sockets = 0;
  class Link {
    open = false;
    constructor() {
      sockets++;
    }
  }
  const { Sesh: Session } = loadRuntime<{ Sesh: new () => Sesh }>(
    new URL('../apps/extension/src/sesh/sesh.ts', import.meta.url),
    {
      '@watchsesh/shared': shared,
      '../storage/settings': { recallWait: async () => null, rememberWait: async () => {} },
      './chat-log': {},
      './state': {
        readSesh: async () => state,
        updateSesh: async (change: (value: typeof state) => typeof state) => {
          state = change(state);
        },
      },
      './room-link': { RoomLink: Link },
      './watch-tab': {
        WatchTab: class {
          reset() {}
        },
      },
      '../utils/service-access': {
        requireServiceAccess: async () => {
          checks++;
          if (!available) throw new shared.WatchSeshError('N01');
        },
      },
    },
  );
  const session = new Session();
  await assert.rejects(session.resume(), { code: 'N01' });
  assert.equal(state.link, 'reconnecting');
  assert.equal(sockets, 0);
  available = true;
  await Promise.all([session.pulse(), session.pulse()]);
  assert.equal(checks, 2);
  assert.equal(sockets, 1);
});

const noop = async () => {};

function joiningSession(
  chatLog: Record<string, unknown> = {},
  runtime: Record<string, unknown> = {},
) {
  const blank: SeshState = {
    link: 'off',
    membership: null,
    room: null,
    tabId: null,
    notice: null,
    ended: null,
    rejoin: null,
  };
  let state: SeshState = { ...blank };
  const room = shared.viewOf(
    shared.step(
      shared.openRoom(
        'QA234DEFGH',
        {
          service: 'youtube',
          mediaId: 'aqz-KE-bpKQ',
          title: '',
          pos: 0,
          playing: false,
          control: 'everyone',
        },
        0,
      ),
      { kind: 'join', id: 'viewer', name: 'Viewer', key: 'synthetic' },
      0,
    ),
    1,
    0,
  );
  const io = {
    stateReads: 0,
    savedWait: null as shared.Wait | null,
    away: false,
    messages: [] as string[],
    follow: async (_room?: shared.RoomView, _follow?: Follow) => {},
    read: async (): Promise<PlayerState | null> => null,
    leave: async (): Promise<unknown> => ({ ok: true, value: null }),
    opened: async (): Promise<shared.Outcome<null>> => ({ ok: true, value: null }),
    /** Answers a request instead of the stand-in room, when set. */
    send: null as null | ((op: string, link: Link) => Promise<unknown> | null),
  };
  const links: Link[] = [];
  class Link {
    open = true;
    closed = false;
    clock = { roundTrip: 1, offset: 0, now: Date.now };
    restarts = 0;
    readonly sent: Array<{ op: string; args: unknown }> = [];
    constructor(
      readonly code: string,
      readonly events: LinkEvents,
    ) {
      links.push(this);
    }
    restart() {
      this.restarts++;
    }
    opened() {
      if (this.open) this.events.opened();
      return io.opened();
    }
    keepAlive() {}
    async syncClock() {}
    async send(op: string, args?: unknown) {
      this.sent.push({ op, args });
      const scripted = io.send?.(op, this);
      if (scripted) return scripted;
      if (op === 'leave') return io.leave();
      return {
        ok: true,
        value: {
          memberId: 'viewer',
          token: 'synthetic',
          room: { ...room, code: this.code },
          photos: {},
          chat: [],
        },
      };
    }
    close() {
      this.closed = true;
      this.open = false;
    }
  }
  const value = { getValue: async () => null, setValue: async () => {} };
  const { Sesh: Session } = loadRuntime<{ Sesh: new () => Sesh }>(
    new URL('../apps/extension/src/sesh/sesh.ts', import.meta.url),
    {
      '@watchsesh/shared': shared,
      '../storage/settings': {
        savedName: value,
        savedAvatar: value,
        savedAvatarColor: value,
        recallWait: async () => io.savedWait,
        rememberWait: async (wait: shared.Wait | null) => {
          io.savedWait = wait;
        },
      },
      './chat-log': {
        startChatLog: noop,
        mergeChatLines: noop,
        appendActivity: noop,
        appendChatLines: async (_code: string, lines: shared.ChatLine[]) => {
          io.messages.push(...lines.map((line) => line.text));
        },
        clearChatLog: noop,
        ...chatLog,
      },
      './state': {
        readSesh: async () => {
          io.stateReads++;
          return state;
        },
        updateSesh: async (fn: (current: SeshState) => SeshState) => {
          state = fn(state);
        },
        endedState: (ended: SeshState['ended']) => ({ ...blank, ended }),
      },
      './room-link': { RoomLink: Link },
      './watch-tab': {
        WatchTab: class {
          constructor(
            _closed: unknown,
            _loaded: unknown,
            readonly away: () => void,
          ) {}
          chose() {
            return true;
          }
          rejoined() {}
          read() {
            return io.read();
          }
          reset() {}
          async stop() {}
          follow(view: shared.RoomView, follow: Follow) {
            if (io.away) this.away();
            return io.follow(view, follow);
          }
        },
      },
      '../utils/service-access': { requireServiceAccess: noop },
      ...runtime,
    },
  );
  return {
    session: new Session(),
    restore(membership: SeshState['membership'], tabId: number | null) {
      state = { ...state, membership, tabId, room, link: 'reconnecting' };
    },
    room,
    io,
    links,
    get state() {
      return state;
    },
  };
}

test('heartbeats share a stalled wake without delaying Leave behind another access check', async () => {
  const started = deferred<void>();
  const release = deferred<void>();
  let checks = 0;
  const h = joiningSession(
    {},
    {
      '../utils/service-access': {
        requireServiceAccess: async () => {
          checks++;
          started.resolve();
          await release.promise;
          throw new shared.WatchSeshError('N01');
        },
      },
    },
  );
  h.restore({ code: h.room.code, memberId: 'viewer', token: 'old' }, 7);
  const waking = h.session.resume();
  await started.promise;
  const pulses = Array.from({ length: 5 }, () => h.session.pulse());
  const leaving = h.session.leave();
  const afterLeave = h.session.resume();
  release.resolve();
  await Promise.all([waking, ...pulses].map((p) => assert.rejects(p, { code: 'N01' })));
  await leaving;
  await afterLeave;
  assert.equal(checks, 1);
  assert.equal(h.state.membership, null);
  assert.equal(h.links.length, 0);
});

test('an old access check cannot end or connect the seat on a different host', async () => {
  for (const refused of [true, false]) {
    const started = deferred<void>();
    const release = deferred<void>();
    let revision = 0;
    const h = joiningSession(
      {},
      {
        '../storage/host': { hostRevision: () => revision },
        '../utils/service-access': {
          requireServiceAccess: async () => {
            if (revision !== 0) return;
            started.resolve();
            await release.promise;
            if (refused) throw new shared.WatchSeshError('J19');
          },
        },
      },
    );
    h.restore({ code: h.room.code, memberId: 'viewer', token: 'old' }, 7);
    const waking = h.session.resume();
    await started.promise;
    revision++;
    const current = { code: 'AB234DEFGH', memberId: 'viewer', token: 'replacement' };
    h.restore(current, 8);
    const now = h.session.resume();
    release.resolve();
    await assert.rejects(waking, { code: 'E01' });
    await now;
    assert.equal(h.state.membership, current);
    assert.deepEqual(
      h.links.map((link) => link.code),
      [current.code],
    );
  }
});

for (const code of ['J18', 'J19'] as const) {
  test(`a confirmed ${code} ends the saved seat and permits a later fresh join`, async () => {
    let checks = 0;
    const h = joiningSession(
      {},
      {
        '../utils/service-access': {
          requireServiceAccess: async () => {
            if (++checks === 1) throw new shared.WatchSeshError(code);
          },
        },
      },
    );
    const seat = { code: h.room.code, memberId: 'viewer', token: 'old' };
    h.restore(seat, 7);
    await assert.rejects(h.session.restoredSeat(seat), { code });
    assert.equal(h.state.membership, null);
    assert.equal(h.state.ended, code);
    assert.equal(h.state.link, 'off');
    await h.session.pulse();
    await h.session.pulse();
    assert.equal(checks, 1);
    assert.equal(h.links.length, 0);
    await h.session.join(h.room.code, async () => 8);
    assert.equal(h.state.link, 'live');
    assert.equal(h.state.tabId, 8);
  });
}

test('a gateway 503 during wake preserves the seat for the next heartbeat', async (t) => {
  let checks = 0;
  t.mock.method(globalThis, 'fetch', async () =>
    ++checks === 1
      ? new Response('<html>Service unavailable</html>', { status: 503 })
      : Response.json({ mode: 'private', callsEnabled: true, allowed: true }),
  );
  const h = joiningSession(
    {},
    {
      '../utils/service-access': loadRuntime(
        new URL('../apps/extension/src/utils/service-access.ts', import.meta.url),
        { '@watchsesh/shared': shared },
      ),
    },
  );
  const seat = { code: h.room.code, memberId: 'viewer', token: 'old' };
  h.restore(seat, 7);
  await assert.rejects(h.session.resume(), { code: 'S02' });
  assert.equal(h.state.membership, seat);
  assert.equal(h.state.link, 'reconnecting');
  await h.session.pulse();
  assert.equal(checks, 2);
  assert.equal(h.links.length, 1);
});

for (const code of ['S02', 'N02', 'N05', 'J09'] as const) {
  test(`the player retries an ad clear only for a transient failure (${code})`, async (t) => {
    t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: 100_000 });
    const h = joiningSession();
    await h.session.join(h.room.code, async () => 7);
    const waits: (shared.Wait | null)[] = [];
    h.io.send = (op, link) => {
      if (op !== 'wait') return null;
      waits.push((link.sent.at(-1)!.args as shared.ArgsOf<'wait'>).wait);
      return Promise.resolve(waits.length === 2 ? { ok: false, code } : { ok: true, value: null });
    };
    let ad = true;
    t.after(
      watchWaits({
        video: () => null,
        hidden: () => false,
        ad: () => ad,
        report: (wait) => h.session.wait(wait),
      }),
    );
    t.mock.timers.tick(250);
    await flush();
    ad = false;
    t.mock.timers.tick(250);
    await flush();
    assert.deepEqual(waits, ['ad', null]);
    t.mock.timers.tick(1_000);
    await flush();
    t.mock.timers.tick(5_000);
    await flush();
    assert.deepEqual(waits, code === 'J09' ? ['ad', null] : ['ad', null, null]);
  });
}

test('a departed player gets just one retry to clear a wait on its live seat', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const code of ['S02', 'N02', 'N05', 'J09'] as const) {
    const h = joiningSession();
    await h.session.join(h.room.code, async () => 7);
    await h.session.wait('ad');
    const clears: unknown[] = [];
    h.io.send = (op, link) => {
      if (op !== 'wait') return null;
      clears.push(link.sent.at(-1)!.args);
      return Promise.resolve({ ok: false, code });
    };
    h.io.away = true;
    await h.session.pageLoaded(7);
    await flush();
    t.mock.timers.tick(999);
    assert.deepEqual(clears, [{ wait: null }]);
    t.mock.timers.tick(1);
    await flush();
    t.mock.timers.tick(5_000);
    await flush();
    assert.deepEqual(clears, code === 'J09' ? [{ wait: null }] : [{ wait: null }, { wait: null }]);
  }
});

test('rejoining retries a refused wait once unless the player already recovered', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const wait of ['ad', 'buffering'] as const) {
    for (const recovered of [false, true]) {
      const h = joiningSession();
      await h.session.join(h.room.code, async () => 7);
      const link = h.links[0]!;
      await h.session.wait(wait);
      link.events.dropped();
      h.io.send = (op, current) => {
        if (op !== 'wait') return null;
        const args = current.sent.at(-1)!.args as shared.ArgsOf<'wait'>;
        return args.wait ? Promise.resolve({ ok: false, code: 'S02' }) : null;
      };
      link.events.opened();
      await flush();
      const reports = () => link.sent.filter((m) => m.op === 'wait').map((m) => m.args);
      assert.deepEqual(reports(), [{ wait }, { wait }]);
      if (recovered) await h.session.wait(null);
      t.mock.timers.tick(1_000);
      await flush();
      t.mock.timers.tick(5_000);
      await flush();
      assert.deepEqual(reports(), [{ wait }, { wait }, { wait: recovered ? null : wait }]);
    }
  }
});

test('a pending departure clear cannot outlive a newer report or a new admission', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const next of ['ad', 'clear', 'reconnect', 'another room']) {
    const h = joiningSession();
    await h.session.join(h.room.code, async () => 7);
    const link = h.links[0]!;
    await h.session.wait('buffering');
    h.io.send = (op) => (op === 'wait' ? Promise.resolve({ ok: false, code: 'S02' }) : null);
    h.io.away = true;
    await h.session.pageLoaded(7);
    await flush();
    h.io.away = false;
    h.io.send = null;
    if (next === 'reconnect') {
      link.events.dropped();
      link.events.opened();
      await flush();
    } else if (next === 'another room') {
      await h.session.leave();
      await h.session.join('QB234DEFGH', async () => 8);
    } else await h.session.wait(next === 'ad' ? 'ad' : null);
    const waits = () =>
      h.links.flatMap((current) => current.sent.filter(({ op }) => op === 'wait'));
    const before = waits();
    t.mock.timers.tick(1_000);
    await flush();
    assert.deepEqual(waits(), before, next);
  }
});

test('a superseded wait, a dropped link and a tab departure do not request player retries', async () => {
  const h = joiningSession();
  await h.session.join(h.room.code, async () => 7);
  const link = h.links[0]!;
  const late = deferred<unknown>();
  h.io.send = (op) => (op === 'wait' ? late.promise : null);
  const old = h.session.wait('ad');
  h.io.send = null;
  await h.session.wait('buffering');
  late.resolve({ ok: false, code: 'N05' });
  await old;

  h.io.send = (op) => (op === 'wait' ? Promise.resolve({ ok: false, code: 'S02' }) : null);
  h.io.away = true;
  await h.session.pageLoaded(7);
  await flush();
  assert.equal(h.io.savedWait, null);
  link.events.dropped();
  await h.session.wait('ad');
  assert.equal(h.io.savedWait, 'ad');
});

test('a waking background verifies the tab before replaying a saved ad wait', async () => {
  for (const away of [false, true]) {
    const h = joiningSession();
    h.restore({ code: h.room.code, memberId: 'viewer', token: 'old' }, 7);
    h.io.savedWait = 'ad';
    h.io.away = away;
    await h.session.resume();
    const link = h.links[0]!;
    link.events.opened();
    await flush();
    assert.equal(h.state.link, 'live');
    const holds = link.sent.filter((m) => m.op === 'wait' && (m.args as { wait: unknown }).wait);
    assert.equal(holds.length, away ? 0 : 1);
    assert.equal(h.io.savedWait, away ? null : 'ad');
  }
});

test('the first invite after restart waits for the room to accept or refuse the saved seat', async () => {
  for (const result of ['accepted', 'J01', 'J09', 'dropped'] as const) {
    const h = joiningSession();
    const expected = { code: h.room.code, memberId: 'viewer', token: 'old' };
    h.restore(expected, 7);
    const connected = deferred<shared.Outcome<null>>();
    const answer = deferred<unknown>();
    h.io.opened = () => connected.promise;
    h.io.send = (op) => (op === 'join' ? answer.promise : null);
    await h.session.resume();
    const link = h.links[0]!;
    link.open = false;
    const check = h.session.restoredSeat(expected);
    let settled = false;
    void check.then(
      () => (settled = true),
      () => (settled = true),
    );
    await flush();
    assert.equal(settled, false);
    link.open = true;
    link.events.opened();
    connected.resolve({ ok: true, value: null });
    await flush();
    assert.equal(settled, false);
    assert.equal(h.links.length, 1);
    assert.equal(link.sent.filter((m) => m.op === 'join').length, 1);
    if (result === 'accepted') {
      // The browser replaced the tab while the rejoin was pending.
      h.restore(expected, 11);
      answer.resolve({
        ok: true,
        value: { memberId: 'viewer', token: 'renewed', room: h.room, photos: {}, chat: [] },
      });
      assert.equal((await check).tabId, 11);
      assert.equal((await h.session.restoredSeat(expected)).membership?.token, 'renewed');
      assert.equal(link.sent.filter((m) => m.op === 'join').length, 1);
      await assert.rejects(h.session.restoredSeat({ ...expected, memberId: 'another' }), {
        code: 'J03',
      });
    } else if (result === 'dropped') {
      link.open = false;
      link.events.dropped();
      answer.resolve({ ok: false, code: 'N02' });
      await assert.rejects(check, { code: 'N04' });
      assert.equal(h.state.link, 'reconnecting');
    } else {
      answer.resolve({ ok: false, code: result });
      await assert.rejects(check, { code: result === 'J01' ? 'J08' : 'J09' });
      assert.equal(h.state.membership, null);
    }
  }
});

test('a stalled rejoin returns before the invite deadline without a duplicate join', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = joiningSession();
  const expected = { code: h.room.code, memberId: 'viewer', token: 'old' };
  h.restore(expected, null);
  const answer = deferred<unknown>();
  h.io.send = (op) => (op === 'join' ? answer.promise : null);
  await h.session.resume();
  h.links[0]!.events.opened();
  const pending = h.session.restoredSeat(expected);
  await flush();
  t.mock.timers.tick(14_000);
  await assert.rejects(pending, { code: 'N04' });
  answer.resolve({ ok: false, code: 'J01' });
  await flush();
  assert.equal(h.state.ended, 'J08');
  assert.equal(h.state.tabId, null);
  assert.equal(h.links[0]!.sent.filter((m) => m.op === 'join').length, 1);
});

test('a single offline arrival offers the current episode and clock only on a matching tab', async () => {
  for (const mode of ['ready', 'ad', 'other title', 'pending', 'left']) {
    const player = {
      service: 'youtube' as const,
      mediaId: 'M7lc1UVf-VE',
      title: 'Next',
      pos: 24,
      playing: true,
    };
    const watch = shared.SERVICES.youtube.watchUrl;
    let url = '';
    let pendingUrl: string | undefined;
    let read: () => SeshState;
    const tab = loadRuntime(new URL('../apps/extension/src/sesh/watch-tab.ts', import.meta.url), {
      '@watchsesh/shared': shared,
      'wxt/browser': { browser: { tabs: { get: async () => ({ id: 7, url, pendingUrl }) } } },
      '../messaging': {
        sendMessage: async (kind: string) => {
          if (kind !== 'sync:read' || mode === 'ad') return null;
          return mode === 'other title' ? { ...player, mediaId: 'dQw4w9WgXcQ' } : player;
        },
      },
      './state': { readSesh: async () => read() },
    });
    const h = joiningSession({}, { './watch-tab': tab });
    read = () => h.state;
    url = watch(h.room.timeline.mediaId);
    await h.session.join(h.room.code, async () => 7);
    const link = h.links[0]!;
    link.open = false;
    link.events.dropped();
    const source = shared.playbackSource(h.room);
    url = watch(player.mediaId);
    await h.session.arrived({ ...player, source, pos: 0, playing: false });
    if (mode === 'pending') pendingUrl = watch('dQw4w9WgXcQ');
    if (mode === 'left') url = 'https://example.com/';
    link.open = true;
    link.events.opened();
    await flush();
    const joins = link.sent.filter((frame) => frame.op === 'join');
    assert.equal(joins.length, 2);
    const request = joins[1]!.args as shared.ArgsOf<'join'>;
    assert.deepEqual(
      request.resumeTitle,
      mode === 'ready'
        ? {
            mediaId: player.mediaId,
            pos: 24,
            playing: true,
            title: 'Next',
            source,
            controlSeq: 0,
          }
        : undefined,
      mode,
    );
    assert.equal(
      link.sent.some((frame) => frame.op === 'intent'),
      false,
    );
  }
});

test('the extension distinguishes choosing a different title from an old watch-tab playback event', async () => {
  const h = joiningSession();
  let followed: shared.ServiceId | undefined;
  h.io.follow = async (_room, follow) => {
    followed = follow?.service;
  };
  await h.session.join('QA234DEFGH', async () => 7);
  const room = h.state.room!;
  const link = h.links[0]!;
  const source = shared.playbackSource(room);
  const state = {
    service: 'youtube' as const,
    mediaId: 'M7lc1UVf-VE',
    title: 'Next',
    pos: 12,
    playing: false,
  };
  h.io.send = (op) => (op === 'intent' ? Promise.resolve({ ok: false, code: 'N04' }) : null);
  await h.session.intent({ ...state, rolling: false, at: Date.now() });
  await h.session.arrived({ ...state, source: { ...source, since: source.since + 1 } });
  // The same ID can be valid for both Prime Video and YouTube.
  await h.session.arrived({ ...state, source, service: 'primevideo', mediaId: 'dQw4w9WgXcQ' });
  assert.equal(link.sent.filter((m) => m.op === 'intent').length, 0);
  assert.equal(followed, room.service);
  await h.session.arrived({ ...state, source });
  const sent = link.sent.filter((m) => m.op === 'intent').map((m) => m.args as shared.Intent);
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.mediaId, state.mediaId);
  assert.deepEqual(sent[0]!.source, source);
});

test('rejoining corrects interrupted choices without overriding a new live choice', async () => {
  for (const stage of [
    'offline',
    'alone',
    'older host',
    'in flight',
    'accepted',
    'live',
    'ad',
    'handoff',
    'accepted retry',
  ]) {
    const moves: string[] = [];
    const hidden = stage === 'ad' || stage === 'handoff';
    const adopted = stage === 'alone' || stage === 'accepted retry';
    const offers: number[] = [];
    let url = '';
    let read: () => SeshState;
    const tabs = {
      get: async () => ({ id: 7, url }),
      update: async (_id: number, change: { url: string }) => {
        moves.push(change.url);
        url = change.url;
      },
    };
    const tab = loadRuntime(new URL('../apps/extension/src/sesh/watch-tab.ts', import.meta.url), {
      '@watchsesh/shared': shared,
      'wxt/browser': { browser: { tabs } },
      '../messaging': {
        sendMessage: async (kind: string, data?: Follow) => {
          if (kind === 'sync:read') return hidden ? null : arrival;
          if (kind === 'sync:follow' && data?.resumeControlSeq !== undefined)
            offers.push(data.resumeControlSeq);
        },
      },
      './state': { readSesh: async () => read() },
    });
    const history = deferred<void>();
    let rejoining = false;
    const h = joiningSession(
      { mergeChatLines: () => (rejoining ? history.promise : Promise.resolve()) },
      { './watch-tab': tab },
    );
    read = () => h.state;
    const watch = shared.SERVICES.youtube.watchUrl;
    const original = watch(h.room.timeline.mediaId);
    url = original;
    await h.session.join(h.room.code, async () => 7);
    const link = h.links[0]!;
    const arrival = {
      service: 'youtube' as const,
      mediaId: 'M7lc1UVf-VE',
      title: 'Next',
      pos: 0,
      playing: true,
      source: shared.playbackSource(h.room),
    };
    const peer = { ...h.room.members[0]!, id: 'peer', name: 'Peer' };
    const group = { ...h.room, members: [...h.room.members, peer] };
    const chosen = {
      ...(adopted ? h.room : group),
      rev: h.room.rev + 1,
      timeline: { ...h.room.timeline, mediaId: arrival.mediaId },
    };
    const prior = deferred<unknown>();
    h.io.send = (op) => {
      if (op === 'intent') return prior.promise;
      if (op !== 'join' || stage === 'older host') return null;
      const args = link.sent.at(-1)!.args as shared.ArgsOf<'join'>;
      const keep = adopted && args.resumeTitle?.mediaId === arrival.mediaId;
      const current = stage === 'handoff' ? { ...h.room, controlSeq: 2 } : h.room;
      const room = stage === 'accepted' || keep ? chosen : adopted || hidden ? current : group;
      return Promise.resolve({
        ok: true,
        value: {
          ...h.state.membership,
          room,
          photos: {},
          chat: [],
          ...(keep && { resumedTitle: true }),
          ...(hidden && { canRetryTitle: true }),
        },
      });
    };
    url = watch(arrival.mediaId);
    const lost = stage === 'in flight' || stage === 'accepted' ? h.session.arrived(arrival) : null;
    await flush();
    link.open = false;
    link.events.dropped();
    prior.resolve({ ok: false, code: 'N02' });
    await lost;
    await flush();
    const solo = adopted || hidden || stage === 'older host';
    const offline = stage === 'offline' || solo;
    if (offline) await h.session.arrived(arrival);
    rejoining = true;
    link.open = true;
    link.events.opened();
    await flush();
    // A content script can finish loading after admission, while history
    // is still restoring and the saved room still points at the old title.
    if (stage === 'alone') {
      await h.session.pageLoaded(7);
      assert.deepEqual(moves, [], 'never send the tab back to the old episode');
    }
    // The socket already has its seat. A duplicate offline arrival must not
    // move the room, but a fresh choice can still be waiting on the server.
    const answer = deferred<unknown>();
    h.io.send = (op) => (op === 'intent' ? answer.promise : null);
    // The loaded solo episode has already been announced once by the page.
    const pending = solo ? null : h.session.arrived(arrival);
    await flush();
    history.resolve();
    await flush();
    answer.resolve({ ok: true, value: chosen });
    await pending;
    assert.equal(link.sent.filter((frame) => frame.op === 'intent').length, offline ? 0 : 1, stage);
    // Watching alone, the viewer keeps the episode they moved on to.
    assert.deepEqual(offers, adopted || stage === 'ad' ? [0] : [], stage);
    if (stage === 'ad') {
      assert.deepEqual(moves, [], 'wait for a readable content frame');
      continue;
    }
    const kept = adopted || ['live', 'accepted'].includes(stage);
    assert.deepEqual(moves, kept ? [] : [original], stage);
    assert.equal(url, watch(h.state.room!.timeline.mediaId));

    if (adopted) {
      const receipt = deferred<unknown>();
      h.io.send = (op) => (op === 'intent' ? receipt.promise : null);
      const newer = 'abcdefghijk';
      url = watch(newer);
      const retry = h.session.arrived({
        ...arrival,
        mediaId: newer,
        source: shared.playbackSource(chosen),
        replaySeq: chosen.timeline.seq,
        replayControlSeq: chosen.controlSeq ?? 0,
      });
      await flush();
      assert.equal(link.sent.at(-1)?.op, 'intent');
      url = 'https://www.youtube.com/feed/subscriptions';
      receipt.resolve({
        ok: true,
        value: {
          ...chosen,
          ...(stage === 'accepted retry'
            ? { timeline: { ...chosen.timeline, mediaId: newer } }
            : { members: group.members }),
          rev: chosen.rev + 1,
        },
      });
      await retry;
      assert.deepEqual(moves, [], 'a retry reply cannot replace a newer page');
    }
  }
});

test('offline playback replays only unguarded presses for the same title visit', async () => {
  for (const scenario of ['same visit', 'later visit', 'guarded follow-up', 'targeted press']) {
    const sameVisit = scenario !== 'later visit';
    const h = joiningSession();
    await h.session.join('QA234DEFGH', async () => 7);
    const original = h.state.room!;
    const source = shared.playbackSource(original);
    const link = h.links[0]!;
    const player = {
      service: original.service,
      mediaId: source.mediaId,
      pos: 42,
      title: '',
      playing: true,
    };
    h.io.read = async () => player;
    h.io.send = (op) => (op === 'intent' ? Promise.resolve({ ok: false, code: 'N04' }) : null);
    await h.session.intent({
      ...player,
      source,
      rolling: true,
      at: Date.now(),
      ...(scenario === 'guarded follow-up' && { afterSeq: original.timeline.seq }),
      ...(scenario === 'targeted press' && { replaySeq: original.timeline.seq }),
    });
    const returned = {
      ...original,
      rev: original.rev + 2,
      timeline: { ...original.timeline, mediaSince: sameVisit ? source.since : source.since + 1 },
    };
    h.io.send = (op) => {
      if (op === 'join')
        return Promise.resolve({
          ok: true,
          value: { memberId: 'viewer', token: 'synthetic', room: returned, photos: {}, chat: [] },
        });
      if (op === 'intent') return Promise.resolve({ ok: true, value: returned });
      return null;
    };
    link.events.opened();
    await flush();
    assert.equal(h.state.room?.rev, returned.rev);
    assert.equal(
      link.sent.filter((m) => m.op === 'intent').length,
      scenario === 'same visit' ? 2 : 1,
    );
  }
});

test('failed navigation rolls back an admitted join so the next attempt is not already joined', async () => {
  const h = joiningSession();
  h.io.follow = async () => {
    throw new shared.WatchSeshError('P04');
  };
  await assert.rejects(
    h.session.join('QA234DEFGH', async () => 7),
    { code: 'P04' },
  );
  assert.equal(h.state.membership, null);
  assert.equal(h.state.room, null);
  assert.equal(h.state.link, 'off');
  h.io.follow = async () => {};
  await h.session.join('QA234DEFGH', async () => 7);
  assert.equal(h.state.link, 'live');
});

test('a failed goodbye cannot mask the original join error or strand its socket', async () => {
  const h = joiningSession();
  h.io.leave = async () => {
    throw new Error('Transport closed');
  };
  await assert.rejects(
    h.session.join('QA234DEFGH', async () => {
      throw new shared.WatchSeshError('P04');
    }),
    { code: 'P04' },
  );
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(h.links[0]!.closed, true);
  assert.equal(h.state.membership, null);
});

test('leaving an offline session stops retrying a permanently closed connection', async (t) => {
  const h = joiningSession();
  await h.session.join('QA234DEFGH', async () => 7);
  h.links[0]!.open = false;
  let attempts = 0;
  h.io.opened = async () => {
    attempts++;
    return { ok: false, code: 'N02' };
  };
  // Bound the old busy loop without actually freezing the test for a minute.
  let now = 0;
  t.mock.method(Date, 'now', () => {
    now += 10_000;
    return now;
  });
  await h.session.leave();
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(attempts, 1);
  assert.equal(h.links[0]!.closed, true);
});

test('an offline goodbye can outlast the normal idle timer without polling after it ends', async (t) => {
  const h = joiningSession();
  await h.session.join(h.room.code, async () => 7);
  const link = h.links[0]!;
  link.open = false;
  let now = 0;
  t.mock.method(Date, 'now', () => now);
  let next = deferred<shared.Outcome<null>>();
  h.io.opened = () => next.promise;
  await h.session.leave();
  assert.equal(h.state.membership, null);
  for (let i = 0; i < 5; i++) {
    const reads = h.io.stateReads;
    now += 8_000;
    next.resolve({ ok: false, code: 'N01' });
    next = deferred<shared.Outcome<null>>();
    await flush();
    assert.equal(h.io.stateReads, reads + 1);
  }
  link.open = true;
  next.resolve({ ok: true, value: null });
  await flush();
  assert.deepEqual(
    link.sent.slice(-2).map(({ op }) => op),
    ['join', 'leave'],
  );
  assert.equal(link.closed, true);
  assert.equal(h.state.membership, null);
});

test('an offline goodbye cannot rejoin the old host with a different host’s profile', async () => {
  let revision = 0;
  const h = joiningSession(
    {},
    {
      '../storage/host': { hostRevision: () => revision },
      '../storage/settings': {
        savedName: { getValue: async () => (revision ? 'Second site' : 'First site') },
        savedAvatar: { getValue: async () => null },
        savedAvatarColor: { getValue: async () => null },
        rememberWait: noop,
      },
    },
  );
  await h.session.join(h.room.code, async () => 7);
  const link = h.links[0]!;
  link.open = false;
  const reconnect = deferred<shared.Outcome<null>>();
  h.io.opened = () => reconnect.promise;
  await h.session.leave();
  const sent = link.sent.length;
  revision++;
  link.open = true;
  reconnect.resolve({ ok: true, value: null });
  await flush();
  assert.deepEqual(link.sent.slice(sent), []);
  assert.equal(link.closed, true);
});

test('a pending goodbye stops if the same seat has been reclaimed', async () => {
  const h = joiningSession();
  await h.session.join(h.room.code, async () => 7);
  const link = h.links[0]!;
  link.open = false;
  const attempt = deferred<shared.Outcome<null>>();
  let attempts = 0;
  h.io.opened = async () => (++attempts === 1 ? attempt.promise : { ok: false, code: 'N02' });
  await h.session.leave();
  h.restore({ code: h.room.code, memberId: 'viewer', token: 'reclaimed' }, 7);
  await h.session.resume();
  attempt.resolve({ ok: false, code: 'N01' });
  await flush();
  assert.equal(attempts, 1);
  assert.equal(link.closed, true);
  assert.equal(h.state.membership?.token, 'reclaimed');
});

test('an unacknowledged goodbye does not delay retrying after a failed join', async () => {
  const h = joiningSession();
  const goodbye = deferred<unknown>();
  h.io.leave = () => goodbye.promise;
  const joining = h.session.join('QA234DEFGH', async () => {
    throw new shared.WatchSeshError('P04');
  });
  let settled = false;
  const failed = assert.rejects(joining, { code: 'P04' }).then(() => {
    settled = true;
  });
  await flush();
  try {
    assert.equal(settled, true);
    await h.session.join('QA234DEFGH', async () => 7);
    assert.equal(h.state.link, 'live');
  } finally {
    goodbye.resolve({ ok: true, value: null });
    await failed;
  }
  await flush();
  assert.equal(h.links[0]!.closed, true);
  assert.equal(h.links[1]!.closed, false);
});

test('a rejoin cut off by another drop waits for the socket instead of dropping it again', async () => {
  const h = joiningSession();
  await h.session.join('QA234DEFGH', async () => 7);
  const link = h.links[0]!;
  // The socket reopens, and drops again while the rejoin is on its way.
  h.io.send = (op, on) => {
    if (op !== 'join') return null;
    on.open = false;
    return Promise.resolve({ ok: false, code: 'N02' });
  };
  link.events.opened();
  await flush();
  assert.equal(link.restarts, 0);
  assert.notEqual(h.state.membership, null);
  // A rejoin refused on a socket that stays open does restart it.
  link.open = true;
  h.io.send = (op) => (op === 'join' ? Promise.resolve({ ok: false, code: 'N05' }) : null);
  link.events.opened();
  await flush();
  assert.equal(link.restarts, 1);
  assert.notEqual(h.state.membership, null);
});

test('playback and chat received during tab selection follow the admission snapshot', async () => {
  const h = joiningSession();
  const tab = deferred<number>();
  const joining = h.session.join(h.room.code, () => tab.promise);
  await flush();
  const link = h.links[0]!;
  const timeline = { ...h.room.timeline, seq: 2, pos: 85 };
  link.events.event({ ev: 'timeline', rev: 2, timeline });
  link.events.event({
    ev: 'chat',
    line: { id: '1', from: null, name: 'Sam', text: 'Welcome', at: 1 },
  });
  await flush();
  tab.resolve(7);
  await joining;
  await flush();
  assert.equal(h.state.room?.timeline.pos, 85);
  assert.deepEqual(h.io.messages, ['Welcome']);
  assert.equal(link.sent.filter((each) => each.op === 'join').length, 1);
  link.events.event({ ev: 'closed' });
  await flush();
  assert.equal(h.state.membership, null);
});

test('queued chat writes batch without crossing playback or losing the newest lines', async () => {
  let saved: ChatLog = { code: null, entries: [] };
  let writes = 0;
  let fail: 'before' | 'after' | null = null;
  const h = joiningSession(
    loadRuntime(new URL('../apps/extension/src/sesh/chat-log.ts', import.meta.url), {
      '../storage/host': {
        hostRevision: () => 0,
        hostItem: () => ({
          getValue: async () => saved,
          setValue: async (log: ChatLog) => {
            writes++;
            const failure = fail;
            fail = null;
            if (failure === 'before') throw new Error('write failed');
            saved = log;
            if (failure === 'after') throw new Error('acknowledgement lost');
          },
        }),
      },
    }),
  );
  await h.session.join(h.room.code, async () => 7);
  writes = 0;
  const link = h.links[0]!;
  const say = (n: number) =>
    link.events.event({
      ev: 'chat',
      line: { id: String(n), from: null, name: 'Sam', text: String(n), at: n },
    });
  for (let i = 0; i < 160; i++) say(i);
  const timeline = { ...h.room.timeline, seq: 2, rate: 1 as const, by: 'viewer' };
  link.events.event({ ev: 'timeline', rev: 2, timeline });
  say(160);
  say(161);
  await flush();
  assert.equal(writes, 4); // Two bounded chat batches, the activity and the final two lines.
  const messages = () => saved.entries.map((entry) => entry.text);
  assert.deepEqual(messages(), [
    ...Array.from({ length: 147 }, (_, i) => String(i + 13)),
    'You pressed play',
    '160',
    '161',
  ]);
  // A transient error may arrive before or after the store applies the write.
  fail = 'before';
  say(162);
  say(163);
  await flush();
  fail = 'after';
  say(164);
  say(165);
  await flush();
  assert.equal(writes, 8);
  assert.deepEqual(messages().slice(-5), ['161', '162', '163', '164', '165']);
});

test('slow or failed activity storage cannot block a playback update', async () => {
  const pending = deferred<void>();
  let slow = false;
  const h = joiningSession({ appendActivity: () => (slow ? pending.promise : noop()) });
  await h.session.join(h.room.code, async () => 7);
  slow = true;
  const seen: number[] = [];
  h.io.follow = async (room) => {
    if (room) seen.push(room.timeline.seq);
  };
  const link = h.links[0]!;
  const timeline = { ...h.room.timeline, seq: 2, rate: 1 as const, by: 'viewer' };
  link.events.event({ ev: 'timeline', rev: 2, timeline });
  await flush();
  assert.deepEqual(seen, [2]);
  link.events.event({ ev: 'timeline', rev: 3, timeline: { ...timeline, seq: 3, rate: 0 } });
  await flush();
  const whilePending = [...seen];
  pending.reject(new Error('activity storage failed'));
  await flush();
  assert.deepEqual(whilePending, [2, 3]);
});

test('opening the playback session does not wait for its chat activity note', async () => {
  const pending = deferred<void>();
  const h = joiningSession({ appendActivity: () => pending.promise });
  let joined = false;
  const joining = h.session.join(h.room.code, async () => 7);
  const completed = joining.then(() => {
    joined = true;
  });
  await flush();
  const whilePending = joined;
  pending.resolve();
  await completed;
  assert.equal(whilePending, true);
});

test('a reconnect keeps the chat in order on a computer whose clock is wrong', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 10_000_000 });
  let saved: ChatLog = { code: null, entries: [] };
  const h = joiningSession(
    loadRuntime(new URL('../apps/extension/src/sesh/chat-log.ts', import.meta.url), {
      '../storage/host': {
        hostRevision: () => 0,
        hostItem: () => ({
          getValue: async () => saved,
          setValue: async (log: ChatLog) => {
            saved = log;
          },
        }),
      },
    }),
  );
  // This computer runs three minutes fast. The room stamps messages with its own time.
  const fast = 180_000;
  const roomNow = () => Date.now() - fast;
  const chat: shared.ChatLine[] = [];
  let room = h.room;
  h.io.send = async (op, link) => {
    link.clock = { roundTrip: 1, offset: -fast, now: roomNow };
    const value = { memberId: 'viewer', token: 'synthetic', room, photos: {}, chat: [...chat] };
    return { ok: true, value: op === 'join' ? value : null };
  };
  const say = (text: string, heard = true) => {
    t.mock.timers.tick(5_000);
    const line = { id: text, from: null, name: 'Sam', text, at: roomNow() };
    chat.push(line);
    if (heard) h.links[0]!.events.event({ ev: 'chat', line });
  };
  const said = () => saved.entries.map((entry) => entry.text);
  await h.session.join(h.room.code, async () => 7);
  say('one');
  t.mock.timers.tick(5_000);
  room = {
    ...room,
    rev: 2,
    timeline: { ...room.timeline, seq: 2, rate: 1, at: roomNow(), by: 'viewer' },
  };
  h.links[0]!.events.event({ ev: 'timeline', rev: 2, timeline: room.timeline });
  say('two');
  await flush();
  const before = said();
  assert.deepEqual(before, ['You joined. Say hi!', 'one', 'You pressed play', 'two']);

  h.links[0]!.events.dropped();
  say('missed', false);
  h.links[0]!.events.opened();
  await flush();
  assert.deepEqual(said(), [...before, 'missed']);
});

test('a socket reopened during tab selection uses the newly saved token once', async () => {
  const h = joiningSession();
  const tab = deferred<number>();
  const joining = h.session.join(h.room.code, () => tab.promise);
  await flush();
  const link = h.links[0]!;
  link.events.dropped();
  link.events.opened();
  await flush();
  tab.resolve(7);
  await joining;
  await flush();
  const joins = link.sent.filter((each) => each.op === 'join');
  assert.equal(joins.length, 2);
  assert.equal((joins[1]!.args as shared.ArgsOf<'join'>).token, 'synthetic');
  assert.equal(h.state.link, 'live');
});

test('an old lobby cannot control or leave a new room, even across a queued join', async () => {
  const h = joiningSession();
  const first = h.room.code;
  const next = 'QB234DEFGH';
  await h.session.join(first, async () => 7);
  const leaving = h.session.leave();
  const joining = h.session.join(next, async () => 8);
  const stale = h.session.leave(false, first);
  await Promise.all([leaving, joining, stale]);

  const link = h.links[1]!;
  assert.equal(h.state.membership?.code, next);
  await assert.rejects(h.session.remote('play', first), { code: 'J09' });
  assert.equal(
    link.sent.some(({ op }) => op === 'leave' || op === 'intent'),
    false,
  );
  assert.equal(link.closed, false);

  h.io.send = (op) => (op === 'intent' ? Promise.resolve({ ok: true, value: h.state.room }) : null);
  await h.session.remote('play', next);
  assert.equal(link.sent.at(-1)?.op, 'intent');
  await h.session.leave(false, next);
  assert.equal(link.sent.at(-1)?.op, 'leave');
  assert.equal(h.state.membership, null);
});

test('a delayed chat submit stays with the seat that composed it', async () => {
  const h = joiningSession();
  const code = h.room.code;
  await h.session.join(code, async () => 7);
  const message = { code, memberId: h.state.membership!.memberId, text: 'Private draft' };
  await h.session.leave();
  const next = 'QB234DEFGH';
  await h.session.join(next, async () => 8);
  const link = h.links[1]!;
  await assert.rejects(h.session.chat(message), { code: 'J09' });
  await assert.rejects(h.session.chat({ ...message, code: next, memberId: 'former' }), {
    code: 'J09',
  });
  assert.deepEqual(
    link.sent.filter(({ op }) => op === 'chat'),
    [],
  );

  // Reconnecting the same seat preserves a reply. Only the chat fields go to the room.
  const reply = { ...message, code: next, text: 'Back', replyTo: 'previous' };
  link.open = false;
  link.events.dropped();
  await flush();
  await assert.rejects(h.session.chat(reply), { code: 'N04' });
  link.open = true;
  link.events.opened();
  await flush();
  await h.session.chat(reply);
  assert.deepEqual(
    link.sent.filter(({ op }) => op === 'chat'),
    [{ op: 'chat', args: { text: 'Back', replyTo: 'previous' } }],
  );
});

test('rapid lobby skips accumulate from the previous acknowledgement', async () => {
  const h = joiningSession();
  const { code } = h.room;
  await h.session.join(code, async () => 7);
  const first = deferred<void>();
  const positions: number[] = [];
  h.io.send = (op, link) => {
    if (op !== 'intent') return null;
    const intent = link.sent.at(-1)!.args as shared.Intent;
    const rev = h.state.room!.rev + 1;
    positions.push(intent.pos);
    const timeline = { ...h.room.timeline, seq: rev, pos: intent.pos };
    return first.promise.then(() => ({ ok: true, value: { ...h.room, rev, timeline } }));
  };
  const one = h.session.remote('forward', code);
  await flush();
  const two = h.session.remote('forward', code);
  const back = h.session.remote('back', code);
  await flush();
  first.resolve();
  await Promise.all([one, two, back]);
  assert.deepEqual(positions, [10, 20, 10]);
  assert.equal(h.state.room?.timeline.pos, 10);
});

test('a queued lobby skip does not wait for the preceding chat activity write', async () => {
  const pending = deferred<void>();
  let slow = false;
  const appendActivity = async (_code: string, lines: string[]) => {
    if (slow && lines.length) await pending.promise;
  };
  const h = joiningSession({ appendActivity });
  await h.session.join(h.room.code, async () => 7);
  const link = h.links[0]!;
  const peer = { ...h.room.members[0]!, id: 'peer', name: 'Peer' };
  const room = { ...h.room, rev: 2, members: [...h.room.members, peer] };
  link.events.event({ ev: 'room', room });
  await flush();
  slow = true;
  const positions: number[] = [];
  h.io.send = (op) => {
    if (op !== 'intent') return null;
    const { pos } = link.sent.at(-1)!.args as shared.Intent;
    positions.push(pos);
    const rev = h.state.room!.rev + 1;
    const timeline = { ...room.timeline, seq: rev, pos, by: 'viewer' };
    return Promise.resolve({ ok: true, value: { ...room, rev, timeline } });
  };
  const one = h.session.remote('forward', room.code);
  await flush();
  const two = h.session.remote('forward', room.code);
  await flush();
  const whilePending = [...positions];
  pending.resolve();
  await Promise.all([one, two]);
  assert.deepEqual(whilePending, [10, 20]);
});

test('a queued skip expires on a new title, native press, disconnect or handoff', async () => {
  for (const interrupt of ['title', 'tab', 'drop', 'handoff']) {
    const h = joiningSession();
    const { code, timeline } = h.room;
    await h.session.join(code, async () => 7);
    const link = h.links[0]!;
    const host = { ...h.room, control: 'host' as const, controlSeq: 2, rev: 2 };
    if (interrupt === 'handoff') {
      link.events.event({ ev: 'room', room: host });
      await flush();
    }
    const pending = deferred<void>();
    const positions: number[] = [];
    h.io.send = (op) => {
      if (op !== 'intent') return null;
      const sent = link.sent.at(-1)!.args as shared.Intent;
      positions.push(sent.pos);
      if (positions.length === 1) {
        return pending.promise.then(() => ({ ok: true, value: h.room }));
      }
      return Promise.resolve({ ok: true, value: h.room });
    };
    const one = h.session.remote('forward', code);
    await flush();
    const two = h.session.remote('forward', code);
    await flush();
    if (interrupt === 'title') {
      const next = { ...timeline, seq: 2, mediaSince: 2, mediaId: 'dQw4w9WgXcQ' };
      link.events.event({ ev: 'timeline', rev: 2, timeline: next });
    } else if (interrupt === 'handoff') {
      const other = { ...host, hostId: 'original', controlSeq: 3, rev: 3 };
      const paused = { ...timeline, seq: 2, pos: 42, by: 'original' };
      link.events.event({ ev: 'room', room: other });
      link.events.event({ ev: 'room', room: { ...host, timeline: paused, controlSeq: 4, rev: 4 } });
    } else if (interrupt === 'tab') {
      await h.session.intent({
        source: shared.playbackSource(h.room),
        mediaId: timeline.mediaId,
        at: Date.now(),
        pos: 4,
        playing: false,
        rolling: false,
      });
    } else {
      link.open = false;
      link.events.dropped();
    }
    await flush();
    pending.resolve();
    await Promise.all([one, two]);
    assert.deepEqual(positions, interrupt === 'tab' ? [10, 4] : [10], interrupt);
  }
});

const join = (id: string): shared.RoomInput => ({ kind: 'join', id, name: id, key: id });

test('a lost lobby skip cannot replay as Play or Pause over a newer command', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000 });
  for (const press of ['back', 'forward'] as const) {
    for (const saved of [false, true]) {
      const playing = press === 'forward';
      const h = joiningSession();
      const {
        code,
        service,
        timeline: { mediaId },
      } = h.room;
      await h.session.join(code, async () => 7);
      const link = h.links[0]!;
      let room = shared.openRoom(
        code,
        { service, mediaId, title: '', pos: 50, playing, control: 'everyone' },
        0,
      );
      for (const id of ['viewer', 'peer']) room = shared.step(room, join(id), 0);
      link.events.event({ ev: 'room', room: shared.viewOf(room, 2, Date.now()) });
      await flush();
      const reply = deferred<unknown>();
      h.io.read = async () => ({ service, mediaId, title: '', pos: 51, playing });
      h.io.send = (op) => {
        if (op === 'intent') return reply.promise;
        if (op !== 'join') return null;
        return Promise.resolve({
          ok: true,
          value: {
            ...h.state.membership,
            room: shared.viewOf(room, 5, Date.now()),
            photos: {},
            chat: [],
          },
        });
      };
      const skip = h.session.remote(press, code);
      await flush();
      const intents = () => link.sent.filter((frame) => frame.op === 'intent');
      const intent = intents()[0]!.args as shared.Intent;
      assert.equal(intent.pos, playing ? 61 : 40);
      assert.equal('positionOnly' in intent, false);
      // The socket can close on either side of the server committing the skip.
      if (saved) room = shared.step(room, { kind: 'intent', id: 'viewer', intent }, Date.now());
      link.open = false;
      link.events.dropped();
      reply.resolve({ ok: false, code: 'N02' });
      await skip;
      room = shared.step(room, { kind: 'lost', id: 'viewer' }, Date.now());
      room = shared.step(
        room,
        {
          kind: 'intent',
          id: 'peer',
          intent: { mediaId, pos: 110, playing: !playing, rolling: false, at: Date.now() },
        },
        Date.now(),
      );
      room = shared.step(room, join('viewer'), Date.now());
      link.open = true;
      link.events.opened();
      await flush();
      assert.equal(h.state.link, 'live');
      assert.equal(h.state.room?.timeline.by, 'peer');
      assert.equal(intents().length, 1);
    }
  }
});

test('offline seeks and clock reports do not create or extend a Play press', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 10_000 });
  for (const action of ['seek', 'clock', 'press then seek', 'expired press then seek']) {
    const h = joiningSession();
    const { service, timeline } = h.room;
    const source = shared.playbackSource(h.room);
    const follows: Follow[] = [];
    h.io.follow = async (_room, follow) => {
      follows.push(follow!);
    };
    await h.session.join(h.room.code, async () => 7);
    const link = h.links[0]!;
    const started = action === 'seek' || action === 'clock';
    const video = { currentTime: 0, paused: !started, muted: false, volume: 1 };
    const reports: shared.Intent[] = [];
    const player = new PlayerSync(
      () => video,
      { play() {}, pause() {}, seek() {}, setRate() {} },
      {
        ready() {},
        intent(args) {
          const report = { ...args, mediaId: timeline.mediaId, source };
          reports.push(report);
          void h.session.intent(report);
        },
      },
      () => false,
      () => true,
    );
    player.follow({
      ...follows.at(-1)!,
      line: { ...timeline, rate: started ? 1 : 0, at: Date.now() },
    });
    link.open = false;
    link.events.dropped();
    if (!started) {
      video.paused = false;
      player.noticed('play');
      t.mock.timers.tick(250);
    }
    if (action !== 'clock') player.userSeeking();
    video.currentTime = 90;
    if (action === 'clock') player.tick();
    else player.noticed('seeked');
    await flush();
    assert.equal(reports.length, started ? 1 : 2);
    assert.equal(reports.at(-1)!.pos, 90);
    if (action.startsWith('expired')) t.mock.timers.tick(14_900);
    // A peer paused elsewhere before this tab came back.
    const room = { ...h.room, rev: 2, timeline: { ...timeline, by: 'peer', seq: 2, pos: 40 } };
    h.io.read = async () => ({
      service,
      mediaId: timeline.mediaId,
      title: '',
      pos: 90,
      playing: true,
    });
    h.io.send = (op) => {
      if (op === 'intent') return Promise.resolve({ ok: true, value: room });
      if (op !== 'join') return null;
      return Promise.resolve({
        ok: true,
        value: { ...h.state.membership, room, photos: {}, chat: [] },
      });
    };
    link.open = true;
    link.events.opened();
    await flush();
    assert.equal(h.state.link, 'live');
    const replay = link.sent.filter((m) => m.op === 'intent');
    assert.equal(replay.length, action === 'press then seek' ? 1 : 0, action);
    if (replay.length) assert.equal((replay[0]!.args as shared.Intent).pos, 40);
    if (action !== 'clock') assert.equal(follows.at(-1)?.declinedPressId, reports.at(-1)!.pressId);
    player.stop();
  }
});

test('a lobby skip during admission cannot displace an offline player press', async () => {
  const h = joiningSession();
  const {
    code,
    service,
    timeline: { mediaId },
  } = h.room;
  await h.session.join(code, async () => 7);
  const link = h.links[0]!;
  link.open = false;
  link.events.dropped();
  const player = { service, mediaId, title: '', pos: 42, playing: true };
  h.io.read = async () => player;
  await h.session.intent({
    ...player,
    source: shared.playbackSource(h.room),
    rolling: true,
    at: Date.now(),
  });
  const seat = deferred<unknown>();
  h.io.send = (op) => (op === 'join' ? seat.promise : Promise.resolve({ ok: true, value: h.room }));
  link.open = true;
  link.events.opened();
  await flush();
  await assert.rejects(h.session.remote('forward', code), { code: 'N04' });
  seat.resolve({ ok: true, value: { ...h.state.membership, room: h.room, photos: {}, chat: [] } });
  await flush();
  const intents = link.sent.filter((frame) => frame.op === 'intent');
  assert.equal(intents.length, 1);
  assert.equal((intents[0]!.args as shared.Intent).playing, true);
});

test('lobby skips preserve a pending restart without unpausing a manual pause', async () => {
  const h = joiningSession();
  const code = h.room.code;
  await h.session.join(code, async () => 7);
  const link = h.links[0]!;
  h.io.send = (op) => (op === 'intent' ? Promise.resolve({ ok: true, value: h.state.room }) : null);
  for (const hold of [true, false]) {
    const rev = h.state.room!.rev + 1;
    const timeline = { ...h.room.timeline, seq: rev, pos: 40, hold };
    link.events.event({ ev: 'timeline', rev, timeline });
    await flush();
    for (const press of ['back', 'forward', 'pause', 'play'] as const) {
      await h.session.remote(press, code);
      const sent = link.sent.at(-1)!;
      assert.equal(sent.op, 'intent');
      const intent = sent.args as shared.Intent;
      assert.equal(intent.pos, press === 'back' ? 30 : press === 'forward' ? 50 : 40);
      assert.equal(intent.playing, press === 'play' || (press !== 'pause' && hold));
    }
  }
});

test('the lobby uses a scheduled start point until playback begins', async () => {
  const h = joiningSession();
  const code = h.room.code;
  await h.session.join(code, async () => 7);
  const link = h.links[0]!;
  h.io.send = (op) => (op === 'intent' ? Promise.resolve({ ok: true, value: h.state.room }) : null);
  const timeline = { ...h.room.timeline, seq: 2, pos: 40, rate: 1 as const, at: 11_000 };
  link.clock.now = () => 10_000;
  link.events.event({ ev: 'timeline', rev: 2, timeline });
  await flush();
  for (const press of ['pause', 'back', 'forward', 'play'] as const) {
    await h.session.remote(press, code);
    const intent = link.sent.at(-1)!.args as shared.Intent;
    assert.equal(intent.pos, press === 'back' ? 30 : press === 'forward' ? 50 : 40);
    assert.equal(intent.replaySeq, press === 'pause' ? timeline.seq : undefined);
  }

  link.clock.now = () => 11_250;
  await h.session.remote('pause', code);
  const pause = link.sent.at(-1)!.args as shared.Intent;
  assert.equal(pause.pos, 40.25);
  assert.equal(pause.replaySeq, undefined);
});

test('a host-only refusal reaches the lobby while a native press restores the player', async () => {
  const h = joiningSession();
  await h.session.join(h.room.code, async () => 7);
  h.io.send = (op) => (op === 'intent' ? Promise.resolve({ ok: false, code: 'J12' }) : null);
  let restored = 0;
  h.io.follow = async () => {
    restored++;
  };
  await assert.rejects(h.session.remote('play', h.room.code), { code: 'J12' });
  await h.session.intent({
    source: shared.playbackSource(h.room),
    mediaId: h.room.timeline.mediaId,
    pos: 5,
    playing: true,
    rolling: true,
    at: Date.now(),
  });
  assert.equal(restored, 1);
});

/** A viewer's skip, as the watch tab reports it. */
const skip = (room: shared.RoomView, pos: number, pressId?: string) => ({
  source: shared.playbackSource(room),
  mediaId: room.timeline.mediaId,
  at: Date.now(),
  pos,
  playing: true,
  rolling: true,
  ...(pressId && { pressId }),
});

test('a quick reconnect cancels the paced seek but keeps a deliberate press before it', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 10_000 });
  for (const play of [false, true]) {
    const h = joiningSession();
    await h.session.join(h.room.code, async () => 7);
    const link = h.links[0]!;
    const view = h.room;
    const title = view.timeline.mediaId;
    const sent: shared.Intent[] = [];
    h.io.read = async () => ({
      service: view.service,
      mediaId: title,
      pos: 80,
      playing: true,
      title: '',
    });
    h.io.send = (op) => {
      if (op !== 'intent') return null;
      sent.push(link.sent.at(-1)!.args as shared.Intent);
      return Promise.resolve({ ok: true, value: view });
    };
    for (let pos = 1; pos <= 5; pos++) await h.session.intent(skip(view, pos));
    sent.length = 0;
    const press = play ? h.session.intent(skip(view, 5)) : undefined;
    const seek = h.session.intent({ ...skip(view, 80), positionOnly: true });
    assert.equal(sent.length, 0);
    link.open = false;
    link.events.dropped();
    await flush();
    t.mock.timers.tick(250);
    link.open = true;
    link.events.opened();
    await flush();
    t.mock.timers.tick(1_500);
    await Promise.all([press, seek]);
    assert.deepEqual(
      sent.map((intent) => intent.replaySeq),
      play ? [view.timeline.seq] : [],
    );
  }
});

test('a held skip key stays within what a room takes, and its last stop always arrives', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 0 });
  const h = joiningSession();
  await h.session.join(h.room.code, async () => 7);
  h.io.send = (op) => (op === 'intent' ? Promise.resolve({ ok: true, value: h.room }) : null);
  const sent: { at: number; pos: number }[] = [];
  const seen = h.links[0]!.sent;
  const collect = () => {
    for (const { op, args } of seen.splice(0))
      if (op === 'intent') sent.push({ at: Date.now(), pos: (args as shared.Intent).pos });
  };
  // One skip on its own, then the key is held for twenty seconds.
  void h.session.intent(skip(h.room, 5));
  await flush();
  collect();
  assert.deepEqual(sent, [{ at: 0, pos: 5 }]);
  for (let n = 1; n <= 200; n++) {
    t.mock.timers.tick(100);
    void h.session.intent(skip(h.room, 5 + n));
    await flush();
    collect();
  }
  // The first few taps go out at once.
  assert.deepEqual(
    sent.slice(0, 5).map(({ at }) => at),
    [0, 100, 200, 300, 400],
  );
  for (let n = 0; n < 20; n++) {
    t.mock.timers.tick(100);
    await flush();
    collect();
  }
  assert.equal(sent.at(-1)!.pos, 205);
  assert.ok(sent.at(-1)!.at <= 20_000 + 1_500);
  // Hosts still on 1.5.2 or older take 30 frames in ten seconds, and a skip costs two.
  for (const { at } of sent) {
    const frames = 2 * sent.filter((other) => other.at >= at && other.at < at + 10_000).length;
    assert.ok(frames <= 24, `${frames} frames in the ten seconds from ${at} ms`);
  }
});

test('a paced Play is declined if control changes hands and comes back', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 10_000 });
  const h = joiningSession();
  await h.session.join(h.room.code, async () => 7);
  const link = h.links[0]!;
  const follows: Follow[] = [];
  h.io.follow = async (_room, follow) => {
    follows.push(follow!);
  };
  const view = { ...h.room, control: 'host' as const, controlSeq: 2, rev: 2 };
  link.events.event({ ev: 'room', room: view });
  await flush();
  h.io.send = (op) => (op === 'intent' ? Promise.resolve({ ok: true, value: view }) : null);
  for (let pos = 1; pos <= 5; pos++)
    await h.session.intent({ ...skip(view, pos), playing: false, rolling: false });
  const id = '3105ef86-7be4-45b1-90fd-a8063ea186ba';
  const play = h.session.intent(skip(view, 5, id));
  t.mock.timers.tick(200);
  // The original host returns and leaves again while the link stays open.
  link.events.event({ ev: 'room', room: { ...view, hostId: 'original', controlSeq: 3, rev: 3 } });
  link.events.event({ ev: 'room', room: { ...view, controlSeq: 4, rev: 4 } });
  await flush();
  t.mock.timers.tick(1_500);
  await play;
  assert.equal(link.sent.filter(({ op }) => op === 'intent').length, 5);
  assert.equal(follows.at(-1)?.declinedPressId, id);
});

test('a pause during a held skip key takes its place in line', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 0 });
  const h = joiningSession();
  await h.session.join(h.room.code, async () => 7);
  h.io.send = (op) => (op === 'intent' ? Promise.resolve({ ok: true, value: h.room }) : null);
  for (let n = 1; n <= 8; n++) void h.session.intent(skip(h.room, n));
  void h.session.intent({ ...skip(h.room, 9), playing: false, rolling: false });
  await flush();
  // Setting the computer's clock back must not leave the viewer waiting for it.
  t.mock.timers.setTime(0);
  t.mock.timers.tick(1_500);
  await flush();
  const intents = h.links[0]!.sent.filter(({ op }) => op === 'intent');
  const last = intents.at(-1)!.args as shared.Intent;
  assert.equal(intents.length, 6);
  assert.deepEqual([last.pos, last.playing], [9, false]);
});

test('a skip still waiting its turn is not sent into a sesh the viewer has left', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 0 });
  const h = joiningSession();
  await h.session.join(h.room.code, async () => 7);
  h.io.send = (op) => (op === 'intent' ? Promise.resolve({ ok: true, value: h.room }) : null);
  for (let n = 1; n <= 6; n++) void h.session.intent(skip(h.room, n));
  await flush();
  await h.session.leave();
  await h.session.join('QB234DEFGH', async () => 8);
  t.mock.timers.tick(1_500);
  await flush();
  assert.equal(h.links[0]!.sent.filter(({ op }) => op === 'intent').length, 5);
  assert.equal(h.links[1]!.sent.filter(({ op }) => op === 'intent').length, 0);
});

test('the tab learns that its skip was answered even when a later change hid the answer', async () => {
  const h = joiningSession();
  await h.session.join(h.room.code, async () => 7);
  const pressId = '3105ef86-7be4-45b1-90fd-a8063ea186ba';
  const lines: Follow[] = [];
  h.io.follow = async (_room, follow) => {
    lines.push(follow!);
  };
  const link = h.links[0]!;
  const at = (seq: number, change: Partial<shared.Timeline>) => ({
    ...h.room,
    rev: seq,
    timeline: { ...h.room.timeline, seq, ...change },
  });
  const reply = deferred<unknown>();
  h.io.send = (op) => (op === 'intent' ? reply.promise : null);
  const pending = h.session.intent(skip(h.room, 90, pressId));
  // Someone else's change that the room made before it heard the skip.
  link.events.event({ ev: 'timeline', rev: 2, timeline: at(2, { pos: 40 }).timeline });
  await flush();
  assert.equal(lines.at(-1)!.declinedPressId, undefined);
  // The skip is taken as revision 3, and a friend's pause follows on its heels.
  reply.resolve({ ok: true, value: at(3, { pos: 90, pressId }) });
  link.events.event({ ev: 'timeline', rev: 4, timeline: at(4, { pos: 90 }).timeline });
  await pending;
  await flush();
  assert.equal(lines.at(-1)!.line.seq, 4);
  assert.equal(lines.at(-1)!.declinedPressId, pressId);
});

test('a player wait reported during wake wins over the saved wait', async () => {
  for (const [saved, live] of [
    ['ad', null],
    [null, 'buffering'],
  ] as const) {
    const started = deferred<void>();
    const storage = deferred<shared.Wait | null>();
    const item = { getValue: noop };
    const settings = {
      savedName: item,
      savedAvatar: item,
      savedAvatarColor: item,
      recallWait: () => {
        started.resolve();
        return storage.promise;
      },
      rememberWait: noop,
    };
    const h = joiningSession({}, { '../storage/settings': settings });
    h.restore({ code: h.room.code, memberId: 'viewer', token: 'old' }, 7);
    const waking = h.session.resume();
    await started.promise;
    await h.session.wait(live);
    storage.resolve(saved);
    await waking;
    const link = h.links[0]!;
    link.events.opened();
    await flush();
    assert.equal(h.state.link, 'live');
    const reported = link.sent.filter(({ op }) => op === 'wait').map(({ args }) => args);
    assert.deepEqual(reported, live === null ? [] : [{ wait: live }]);
  }
});
