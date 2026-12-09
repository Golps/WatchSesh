import assert from 'node:assert/strict';
import test from 'node:test';
import * as shared from '../packages/shared/src/index';
import { deferred, flush, loadRuntime } from './helpers/runtime';
import type { RoomLink } from '../apps/extension/src/sesh/room-link';
import type { Sesh } from '../apps/extension/src/sesh/sesh';
import type { SeshState } from '../apps/extension/src/sesh/state';
import type { AccessDecision } from '../apps/server/src/service-access';

function roomLink() {
  const sockets: Socket[] = [];
  class Socket extends EventTarget {
    readyState = 1;
    sent: string[] = [];
    reconnects = 0;
    constructor(readonly options: Record<string, unknown>) {
      super();
      sockets.push(this);
    }
    close() {
      this.readyState = 3;
    }
    reconnect() {
      this.reconnects++;
    }
    send(frame: string) {
      this.sent.push(frame);
    }
  }
  const { RoomLink: Link } = loadRuntime<{ RoomLink: typeof RoomLink }>(
    new URL('../apps/extension/src/sesh/room-link.ts', import.meta.url),
    {
      partysocket: { PartySocket: Socket },
      '@watchsesh/shared': shared,
      '../storage/settings': { testerPassItem: { getValue: async () => null } },
    },
  );
  const link = new Link('QA234DEFGH', {
    opened() {},
    dropped() {},
    refused() {},
    event() {},
  });
  return { link, socket: sockets[0]! };
}

test('a dropped room socket retries within a fraction of a second, not after 3 s', () => {
  const { socket } = roomLink();
  assert.equal(socket.options['minReconnectionDelay'], 250);
  assert.ok((socket.options['maxReconnectionDelay'] as number) <= 5_000);
});

test('an unanswered keep-alive restarts the socket; an answered one does not', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const answered = roomLink();
  answered.link.keepAlive();
  answered.socket.dispatchEvent(Object.assign(new Event('message'), { data: 'pong' }));
  t.mock.timers.tick(10_000);
  assert.equal(answered.socket.reconnects, 0);

  const silent = roomLink();
  silent.link.keepAlive();
  silent.link.keepAlive();
  t.mock.timers.tick(10_000);
  assert.equal(
    silent.socket.reconnects,
    1,
    'one restart, however many keep-alives went unanswered',
  );
});

const noop = async () => {};

function joining(access: () => Promise<unknown>, serverTime?: number) {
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
    1,
    0,
  );
  const order: string[] = [];
  const clock = deferred<void>();
  const links: Link[] = [];
  class Link {
    open = true;
    closed = false;
    code = room.code;
    clock = {
      roundTrip: 12,
      offset: 0,
      reset() {},
      observe() {
        order.push('timed-join');
      },
    };
    constructor() {
      order.push('connect');
      links.push(this);
    }
    async opened() {
      return { ok: true, value: null };
    }
    syncClock() {
      order.push('clock');
      return clock.promise;
    }
    async send(op: string) {
      order.push(op);
      return {
        ok: true,
        value: {
          timing: serverTime === undefined ? undefined : { received: serverTime, sent: serverTime },
          memberId: 'viewer',
          token: 'synthetic',
          room,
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
        callIntent: value,
        recallWait: async () => null,
        rememberWait: noop,
      },
      './chat-log': {
        startChatLog: noop,
        mergeChatLines: noop,
        appendActivity: noop,
        clearChatLog: noop,
      },
      './state': {
        readSesh: async () => state,
        updateSesh: async (fn: (current: SeshState) => SeshState) => {
          state = fn(state);
        },
        endedState: () => ({ ...blank }),
      },
      './room-link': { RoomLink: Link },
      './watch-tab': {
        WatchTab: class {
          reset() {}
          async stop() {}
          async follow(_room: unknown, _follow: unknown, openOnly = false) {
            order.push(openOnly ? 'open-tab' : 'follow');
          }
        },
      },
      '../utils/service-access': {
        requireServiceAccess: () => {
          order.push('access');
          return access();
        },
      },
    },
  );
  return { session: new Session(), order, clock, links, state: () => state };
}

test('joining connects while access is checked and opens the show before the clock settles', async () => {
  const allowed = deferred<null>();
  const h = joining(() => allowed.promise);
  const joined = h.session.join('QA234DEFGH', async () => 7);
  await flush();
  assert.deepEqual(h.order, ['access', 'connect'], 'the socket must not wait for the access check');
  allowed.resolve(null);
  await flush();
  assert.ok(h.order.includes('open-tab'), 'the tab starts loading the show right after joining');
  assert.ok(!h.order.includes('follow'), 'the timeline waits for the clock');
  h.clock.resolve();
  await joined;
  assert.deepEqual(h.order.slice(-2), ['follow', 'measure']);
  assert.ok(h.order.indexOf('clock') > h.order.indexOf('join'));
  assert.equal(h.state().link, 'live');
});

test('a timestamped admission starts the player without waiting for a clock probe or measurement acknowledgement', async () => {
  const h = joining(async () => null, Date.now());
  await h.session.join('QA234DEFGH', async () => 7);
  assert.ok(h.order.includes('timed-join'));
  assert.ok(!h.order.includes('clock'));
  assert.deepEqual(h.order.slice(-2), ['follow', 'measure']);
});

test('an access refusal still explains a failed join and leaves no socket behind', async () => {
  const h = joining(async () => {
    throw new shared.WatchSeshError('J18');
  });
  h.clock.resolve();
  await assert.rejects(
    h.session.join('QA234DEFGH', async () => 7),
    { code: 'J18' },
  );
  await flush();
  assert.equal(h.links[0]!.closed, true);
  assert.equal(h.state().membership, null);
});

test('an isolate reuses a recent admission but never a refusal', async () => {
  let asked = 0;
  let allow = true;
  const { authorizeService, forgetAdmissions } = loadRuntime<{
    authorizeService(request: Request, env: unknown): Promise<AccessDecision>;
    forgetAdmissions(): void;
  }>(new URL('../apps/server/src/access-http.ts', import.meta.url), {
    '@watchsesh/shared': shared,
    './service-access': {
      testerHash: async (pass: string) => 'hash-' + pass,
      accessControl: () => ({
        authorize: async () => {
          asked++;
          return { policy: shared.PRIVATE_POLICY, allowed: allow, testerId: allow ? 't' : null };
        },
      }),
    },
  });
  const pass = 'wsb_' + 'b'.repeat(43);
  const request = () =>
    new Request('https://watchsesh.test/', { headers: { [shared.ACCESS_HEADER]: pass } });
  await Promise.all([authorizeService(request(), {}), authorizeService(request(), {})]);
  assert.equal(asked, 1, 'parallel checks from one join share one answer');
  forgetAdmissions();
  allow = false;
  assert.equal((await authorizeService(request(), {})).allowed, false);
  assert.equal((await authorizeService(request(), {})).allowed, false);
  assert.equal(asked, 3, 'refusals are asked again every time');
});
