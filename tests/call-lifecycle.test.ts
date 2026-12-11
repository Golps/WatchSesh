import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { createRequire } from 'node:module';
import type { CallSession } from '../apps/extension/src/call/call-session.svelte';
import { LatestWriter } from '../apps/extension/src/utils/latest-writer';
import { deferred, flush, loadRuntime } from './helpers/runtime';

const source = new URL('../apps/extension/src/call/call-session.svelte.ts', import.meta.url);
const { BehaviorSubject, Subject, of } = createRequire(source)('rxjs');

const media = () => ({
  broadcastTrack$: new BehaviorSubject({ kind: 'audio' }),
  localMonitorTrack$: new Subject(),
  error$: new Subject(),
  isBroadcasting$: new BehaviorSubject(true),
  disableSource() {},
  enableSource() {},
  toggleBroadcasting() {},
});

function setup(t: TestContext, heartbeat = 45_000, startMuted = false) {
  let state = {
    link: 'on',
    membership: { code: 'ABC234DEFG', memberId: 'me', token: 'secret' },
    room: {
      code: 'ABC234DEFG',
      members: [{ id: 'me', call: null }],
      callVideoPaused: false,
    },
  };
  const watchers = new Set<(state: unknown) => void>();
  const permission = deferred<MediaStream>();
  let stopped = 0;
  let created = 0;
  let pushes = 0;
  const writes: unknown[] = [];
  const track = Object.assign(new EventTarget(), {
    enabled: true,
    readyState: 'live',
    stop() {
      stopped++;
    },
  });
  const mic = media();
  const camera = media();
  class PartyTracks {
    sessionError$ = new Subject();
    peerConnectionState$ = new Subject();
    peerConnection$ = new Subject();
    constructor() {
      created++;
    }
    push() {
      pushes++;
      return of({ sessionId: 'session', trackName: 'track' });
    }
  }
  const navigatorBefore = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const windowBefore = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { mediaDevices: { getUserMedia: () => permission.promise } },
  });
  Object.defineProperty(globalThis, 'window', { configurable: true, value: new EventTarget() });
  t.after(() => {
    call.leave();
    if (navigatorBefore) Object.defineProperty(globalThis, 'navigator', navigatorBefore);
    else Reflect.deleteProperty(globalThis, 'navigator');
    if (windowBefore) Object.defineProperty(globalThis, 'window', windowBefore);
    else Reflect.deleteProperty(globalThis, 'window');
  });
  t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
    if (url.endsWith('/state')) {
      writes.push(JSON.parse(init?.body as string));
      return Response.json({ ok: true });
    }
    return Response.json({ iceServers: [] });
  });
  const { CallSession: Session } = loadRuntime<{ CallSession: typeof CallSession }>(source, {
    'webrtc-adapter': {},
    './frame-messages': { takeCallStart: () => ({ withVideo: false, startMuted }) },
    'partytracks/client': { getMic: () => mic, getCamera: () => camera, PartyTracks },
    '@watchsesh/shared': {
      CALL_HEARTBEAT_MS: heartbeat,
      userError: (code: string) => ({ code }),
      toUserError: (_: unknown, code: string) => ({ code }),
    },
    '../sesh/state': {
      seshState: {
        getValue: async () => state,
        watch: (fn: (state: unknown) => void) => {
          watchers.add(fn);
          return () => watchers.delete(fn);
        },
      },
    },
    '../storage/settings': { peopleVolumes: { getValue: async () => null, watch: () => () => {} } },
    '../utils/latest-writer': { LatestWriter },
    '../utils/service-access': { requireServiceAccess: async () => null },
    './speaking': {
      SpeakingMeter: class {
        unwatch() {}
        watch() {}
        stop() {}
      },
    },
    './quality': {
      initialQuality: () => ({}),
      LinkStats: class {
        async read() {
          return null;
        }
      },
      QUALITY_SAMPLE_MS: 60_000,
      VIDEO_LAYER: { high: 'high', low: 'low' },
    },
  });
  const call = new Session({ withVideo: false });

  return {
    call,
    track,
    mic,
    writes,
    created: () => created,
    pushes: () => pushes,
    stopped: () => stopped,
    allow: () =>
      permission.resolve({
        getTracks: () => [track],
        getAudioTracks: () => [track],
      } as unknown as MediaStream),
    changeMembership: () => {
      state = { ...state, membership: { ...state.membership, memberId: 'new' } };
      for (const fn of watchers) fn(state);
    },
  };
}

test('leaving during permissions cannot resurrect a call or retain probe tracks', async (t) => {
  const h = setup(t);
  const starting = h.call.start();
  await flush();
  h.call.leave();
  h.allow();
  await starting;
  assert.equal(h.call.status, 'ended');
  assert.equal(h.created(), 0);
  assert.equal(h.stopped(), 1);
  await h.call.start();
  assert.equal(h.created(), 0, 'ended sessions cannot restart');
});

test('membership changes while permissions are pending cancel startup', async (t) => {
  const h = setup(t);
  const starting = h.call.start();
  await flush();
  h.changeMembership();
  h.allow();
  await starting;
  assert.equal(h.call.status, 'ended');
  assert.equal(h.created(), 0);
});

test('leaving during ICE setup aborts the request and cannot start media', async (t) => {
  const h = setup(t);
  const ice = deferred<Response>();
  let signal: AbortSignal | null | undefined;
  t.mock.method(globalThis, 'fetch', (_url: string, init?: RequestInit) => {
    signal = init?.signal;
    return ice.promise;
  });
  h.allow();
  const starting = h.call.start();
  await flush();
  assert.ok(signal);
  h.call.leave();
  assert.equal(signal.aborted, true);
  ice.resolve(Response.json({ iceServers: [] }));
  await starting;
  assert.equal(h.call.status, 'ended');
  assert.equal(h.pushes(), 0);
});

test('duplicate start calls create only one media session', async (t) => {
  const h = setup(t);
  const first = h.call.start();
  const second = h.call.start();
  h.allow();
  await Promise.all([first, second]);
  assert.equal(h.call.status, 'live');
  assert.equal(h.created(), 1);
  assert.equal(h.pushes(), 1);
});

test('a transient call state error retries and clears its error without another toggle', async (t) => {
  const h = setup(t);
  let attempts = 0;
  t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
    assert.ok(init?.signal, 'both setup and state requests have a deadline');
    if (!url.endsWith('/state')) return Response.json({ iceServers: [] });
    attempts++;
    return Response.json({}, { status: attempts === 1 ? 503 : 200 });
  });
  h.allow();
  await h.call.start();
  await new Promise((resolve) => setTimeout(resolve, 350));
  assert.equal(attempts, 2);
  assert.equal(h.call.error, null);
});

test('terminal authorization failures end the call without retrying', async (t) => {
  const h = setup(t);
  let attempts = 0;
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (!url.endsWith('/state')) return Response.json({ iceServers: [] });
    attempts++;
    return Response.json({ errorCode: 'C09' }, { status: 401 });
  });
  h.allow();
  await h.call.start();
  await flush();
  assert.equal(h.call.status, 'ended');
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(attempts, 1);
});

test('a stalled state request times out and retries instead of blocking later writes', async (t) => {
  const h = setup(t);
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  t.mock.method(AbortSignal, 'timeout', () => timeout(5));
  let attempts = 0;
  t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
    if (!url.endsWith('/state')) return Response.json({ iceServers: [] });
    // An earlier test's teardown hang-up may still be retrying; count only this call's.
    if (JSON.parse(init?.body as string) === null) return Response.json({ ok: true });
    if (++attempts === 1) {
      await new Promise((_resolve, reject) =>
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true }),
      );
    }
    return Response.json({ ok: true });
  });
  h.allow();
  await h.call.start();
  await new Promise((resolve) => setTimeout(resolve, 350));
  assert.equal(attempts, 2);
  assert.equal(h.call.status, 'live');
});

test('a stalled ICE request becomes unavailable instead of joining forever', async (t) => {
  const h = setup(t);
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  t.mock.method(AbortSignal, 'timeout', () => timeout(5));
  t.mock.method(
    globalThis,
    'fetch',
    (_url: string, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
      }),
  );
  h.allow();
  // AbortSignal's timer is unref'd in Node; keep the harness alive until it fires.
  await Promise.all([h.call.start(), new Promise((resolve) => setTimeout(resolve, 20))]);
  assert.equal(h.call.status, 'unavailable');
  assert.equal(h.created(), 0);
});

test('hang-up replaces a failed publication during backoff', async (t) => {
  const h = setup(t);
  const sent: unknown[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
    if (!url.endsWith('/state')) return Response.json({ iceServers: [] });
    const value = JSON.parse(init?.body as string);
    sent.push(value);
    return Response.json({}, { status: value === null ? 200 : 503 });
  });
  h.allow();
  await h.call.start();
  await flush();
  const beforeLeave = sent.length;
  h.call.leave();
  await flush();
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(sent.length, beforeLeave + 1);
  assert.equal(sent.at(-1), null);
  assert.equal(h.call.status, 'ended');
});

test('a live call repeats its state so the room can tell a page that vanished', async (t) => {
  const h = setup(t, 40);
  const sent: unknown[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
    if (!url.endsWith('/state')) return Response.json({ iceServers: [] });
    sent.push(JSON.parse(init?.body as string));
    return Response.json({ ok: true });
  });
  h.allow();
  await h.call.start();
  await flush();
  const first = sent.length;
  assert.ok(first >= 1);
  await new Promise((resolve) => setTimeout(resolve, 130));
  assert.ok(sent.length >= first + 2, 'repeats while live');
  assert.ok(sent.slice(first).every((value) => value !== null));
  h.call.leave();
  await flush();
  const afterLeave = sent.length;
  assert.equal(sent.at(-1), null);
  await new Promise((resolve) => setTimeout(resolve, 130));
  assert.equal(sent.length, afterLeave, 'stops once the call ends');
});

test('the granted microphone stays open, mute uses the same track, and leave releases it', async (t) => {
  const h = setup(t);
  h.allow();
  await h.call.start();
  assert.equal(h.stopped(), 0);
  h.call.toggleMute();
  assert.equal(h.track.enabled, false);
  h.call.toggleMute();
  assert.equal(h.track.enabled, true);
  assert.equal(h.pushes(), 1);
  h.track.dispatchEvent(new Event('ended'));
  assert.equal(h.call.error?.code, 'C05');
  h.call.leave();
  assert.equal(h.stopped(), 1);
});

test('a restored call publishes only muted audio until explicit unmute', async (t) => {
  const h = setup(t, 45_000, true);
  h.allow();
  await h.call.start();
  await flush();
  assert.equal(h.track.enabled, false);
  assert.equal(h.call.cameraOn, false);
  assert.equal(h.pushes(), 1);
  assert.equal((h.writes[0] as { muted: boolean }).muted, true);
  h.call.toggleMute();
  assert.equal(h.track.enabled, true);
});
