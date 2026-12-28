import assert from 'node:assert/strict';
import test from 'node:test';
import * as shared from '../packages/shared/src/index';
import type { Follow } from '../apps/extension/src/messaging';
import { PlayerSync } from '../apps/extension/src/player/player-sync';
import type { LinkEvents } from '../apps/extension/src/sesh/room-link';
import type { Sesh } from '../apps/extension/src/sesh/sesh';
import type { SeshState } from '../apps/extension/src/sesh/state';
import { deferred, flush, loadRuntime } from './helpers/runtime';

const initial = shared.openRoom(
  'ABCD2345EF',
  {
    service: 'netflix',
    mediaId: '81234567890', // Also a valid YouTube ID.
    title: '',
    pos: 0,
    playing: false,
    control: 'everyone',
  },
  0,
);
const room = shared.viewOf(initial, 1, 0);

const empty = async () => null;
const pressId = '3105ef86-7be4-45b1-90fd-a8063ea186ba';

type Rejoin = {
  before: shared.RoomView;
  after: shared.RoomView;
  playing: boolean;
  tick?: (ms: number) => void;
};

type Scenario =
  | Rejoin
  | 'retry'
  | 'late-failure'
  | 'clock'
  | 'clock-miss'
  | 'clock-error'
  | 'offline'
  | 'opening'
  | 'changed'
  | 'other-service'
  | 'replace'
  | 'remote'
  | 'reopen'
  | 'expire'
  | 'peer-seek'
  | 'peer-cue'
  | 'peer-hold'
  | 'reversed'
  | 'missing-read'
  | 'wrong-title'
  | 'expired-before-read'
  | 'expired-read'
  | 'restoring';

async function reconnect(
  when: Scenario,
  advance: () => void = () => {},
  drop?: 'join' | 'read' | 'send',
) {
  let interrupted = false;
  const name = deferred<string>();
  const actions: string[] = [];
  const reading = deferred<void>();
  const lateFailure = deferred<void>();
  const chat = deferred<void>();
  const peerSeek = { ...room.timeline, by: 'peer', seq: 2, pos: 42, at: Date.now() };
  const peerHeld = { ...peerSeek, hold: true };
  let rejoining = false;
  let playing = false;
  const video = { currentTime: 0, paused: true, muted: false, volume: 1 };
  let sync: PlayerSync | null = null;
  let state: SeshState = {
    link: 'off',
    membership: null,
    room: null,
    tabId: null,
    notice: null,
    ended: null,
    rejoin: null,
  };
  const connections: Link[] = [];
  class Link {
    open = true;
    admitted = false;
    clock = {
      roundTrip: 10 as number | null,
      offset: 0,
      now: Date.now,
      reset() {},
      observe() {},
    };
    constructor(
      readonly code: string,
      readonly events: LinkEvents,
    ) {
      connections.push(this);
    }
    keepAlive() {}
    async syncClock() {
      actions.push('sample');
      if (when === 'clock-miss') this.clock.roundTrip = null;
      if (when === 'clock-error') throw new Error('Sample failed');
    }
    async opened() {
      this.events.opened();
      return { ok: true };
    }
    async send(
      op: string,
      args: {
        token?: string;
        playing?: boolean;
        pressId?: string;
        pos?: number;
        replaySeq?: number;
        replayControlSeq?: number;
      },
    ) {
      if (!this.open) return { ok: false, code: 'N04' };
      if (op === 'join') {
        actions.push(args.token ? 'rejoin' : 'join');
        this.admitted = true;
        let snapshot = room;
        if (typeof when === 'object') snapshot = args.token ? when.after : when.before;
        if (args.token && drop === 'join' && !interrupted) {
          interrupted = true;
          this.open = false;
          this.admitted = false;
          this.events.dropped();
        }
        if (args.token && when === 'peer-seek')
          snapshot = { ...room, rev: 2, timeline: { ...peerSeek, rate: 1, at: Date.now() } };
        if (args.token && when === 'peer-cue')
          snapshot = { ...room, timeline: { ...room.timeline, rate: 1, at: Date.now() } };
        if (args.token && when === 'peer-hold') snapshot = { ...room, rev: 2, timeline: peerHeld };
        return {
          ok: true,
          value: {
            memberId: 'viewer',
            token: 'fixture',
            timing: { received: Date.now(), sent: Date.now() },
            photos: {},
            room: snapshot,
            chat: [],
          },
        };
      }
      if (op === 'intent') {
        if (when === 'late-failure' && !args.playing) {
          actions.push('pending pause');
          await lateFailure.promise;
          return { ok: false, code: 'N02' };
        }
        if (when === 'retry' && !actions.includes('dropped play')) {
          actions.push('dropped play');
          this.open = false;
          this.admitted = false;
          this.events.dropped();
          return { ok: false, code: 'N02' };
        }
        if (typeof when === 'object')
          assert.equal(args.replayControlSeq, when.before.controlSeq ?? 0);
        if (when === 'peer-seek') {
          assert.equal(args.replaySeq, peerSeek.seq);
          actions.push(`position ${args.pos}`);
          if (drop === 'send' && !interrupted) {
            interrupted = true;
            this.open = false;
            this.admitted = false;
            this.events.dropped();
            return { ok: false, code: 'N02' };
          }
        }
        if (!sync && args.playing && args.pressId !== pressId) actions.push('lost receipt');
        actions.push(this.admitted ? (args.playing ? 'play' : 'pause') : 'not admitted');
        if (!this.admitted) return { ok: false, code: 'J09' };
        if (typeof when === 'object') {
          const { timeline, rev } = when.after;
          const line = { ...timeline, seq: timeline.seq + 1, rate: args.playing ? 1 : 0, pressId };
          return { ok: true, value: { ...when.after, rev: rev + 1, timeline: line } };
        }
        if (when === 'restoring')
          return {
            ok: true,
            value: {
              ...room,
              rev: room.rev + 1,
              timeline: { ...room.timeline, rate: 1, seq: 2 },
            },
          };
      }
      return { ok: true, value: room };
    }
  }
  class Tab {
    reset() {}
    async read() {
      const page = {
        service: when === 'other-service' ? 'youtube' : room.service,
        mediaId: room.timeline.mediaId,
        playing: sync ? !video.paused : playing,
        pos: 0,
      };
      await reading.promise;
      if (when === 'missing-read') return null;
      if (when === 'wrong-title') return { ...page, mediaId: '81234568' };
      return page;
    }
    async follow(_room: unknown, follow: Follow, openOnly: boolean) {
      if (openOnly) return;
      if (typeof when === 'object' && follow.declinedPressId === pressId) actions.push('declined');
      if (sync) sync.follow(follow);
      else playing = false;
    }
  }
  const { Sesh: Session } = loadRuntime<{ Sesh: typeof Sesh }>(
    new URL('../apps/extension/src/sesh/sesh.ts', import.meta.url),
    {
      '@watchsesh/shared': shared,
      '../storage/settings': {
        savedName: { getValue: async () => (rejoining ? name.promise : 'Guest') },
        savedAvatar: { getValue: empty },
        savedAvatarColor: { getValue: empty },
      },
      '../utils/service-access': { requireServiceAccess: empty },
      './chat-log': {
        startChatLog: empty,
        mergeChatLines: async () => {
          if (rejoining && when === 'restoring') await chat.promise;
        },
        appendActivity: empty,
      },
      './room-activity': { describeRoomChange: () => [] },
      './room-link': { RoomLink: Link },
      './watch-tab': { WatchTab: Tab },
      './state': {
        readSesh: async () => state,
        updateSesh: async (update: (current: SeshState) => SeshState) => {
          state = update(state);
        },
      },
    },
  );
  const session = new Session();
  if (
    when === 'reversed' ||
    when === 'missing-read' ||
    when === 'wrong-title' ||
    when === 'expired-before-read' ||
    when === 'expired-read'
  ) {
    sync = new PlayerSync(
      () => video,
      { play() {}, pause() {}, seek() {}, setRate() {} },
      {
        ready() {},
        intent(args) {
          void session.intent({
            ...args,
            mediaId: room.timeline.mediaId,
            source: shared.playbackSource(room),
          });
        },
      },
      () => false,
      () => true,
    );
  }
  await session.join(room.code, async () => 7);
  if (when === 'clock-miss' || when === 'clock-error') {
    for (let i = 0; i < 5; i++) {
      advance();
      await Promise.all([session.pulse(), session.pulse(), session.pulse()]);
    }
    return actions;
  }
  if (when === 'clock') {
    await session.pulse();
    advance();
    await session.pulse();
    await session.pulse();
    return actions;
  }
  const link = connections[0]!;
  const pending =
    when === 'late-failure'
      ? session.intent({
          mediaId: room.timeline.mediaId,
          source: shared.playbackSource(room),
          pos: 0,
          playing: false,
          rolling: false,
          at: Date.now(),
        })
      : undefined;
  link.open = false;
  link.admitted = false;
  link.events.dropped();
  await flush();
  rejoining = true;
  const reopen = async () => {
    link.open = true;
    link.events.opened();
    await flush();
  };
  if (when === 'opening' || when === 'restoring') await reopen();
  if (when === 'restoring') {
    name.resolve('Guest');
    await flush();
  }
  const tick = typeof when === 'object' ? when.tick : undefined;
  let paced: Promise<void> | undefined;
  if (sync) {
    video.paused = false;
    sync.noticed('play');
    video.paused = true;
    sync.noticed('pause');
  } else {
    playing = typeof when === 'object' ? when.playing : when !== 'peer-seek' && when !== 'peer-cue';
    tick?.(shared.DROP_OUT_AFTER - 100);
    const press = {
      mediaId: room.timeline.mediaId,
      source: shared.playbackSource(room),
      pressId,
      pos: 0,
      playing,
      rolling: playing,
      at: Date.now(),
    };
    if (tick) {
      // Five scrubs fill the burst. The sixth command would normally
      // wait 1.5 s, outlasting both the handoff and the reconnect.
      const scrub = { ...press, playing: false, rolling: false };
      for (let pos = 1; pos <= 5; pos++) {
        const scrubId = pressId.slice(0, -1) + pos;
        await session.intent({ ...scrub, pos, pressId: scrubId });
      }
      paced = session.intent(press);
      tick(1_100);
    } else await session.intent(press);
  }
  if (pending) {
    lateFailure.resolve();
    await pending;
  }
  if (when === 'retry') advance();
  if (when === 'changed') playing = false;
  if (when !== 'opening' && when !== 'restoring') await reopen();
  if (when === 'reopen') {
    link.events.dropped();
    await reopen();
  }
  if (when === 'expired-before-read') advance();
  name.resolve('Guest');
  await flush();
  if (drop === 'read') {
    link.open = false;
    link.admitted = false;
    link.events.dropped();
  }
  if (when === 'replace') state = { ...state, tabId: 8 };
  if (when === 'peer-cue') link.events.event({ ev: 'timeline', rev: 2, timeline: peerHeld });
  if (when === 'remote') await session.remote('pause', room.code);
  if (when === 'expire' || when === 'expired-read') advance();
  reading.resolve();
  chat.resolve();
  await flush();
  if (when === 'retry' || drop) {
    assert.equal(state.link, 'reconnecting');
    advance();
    await reopen();
  }
  assert.equal(state.link, 'live');
  if (paced && tick) {
    tick(1_500);
    await paced;
  }
  if (when === 'restoring') {
    assert.equal(state.room?.rev, room.rev + 1);
    assert.equal(state.room?.timeline.rate, 1);
  }
  if (sync) {
    assert.deepEqual(actions, ['join', 'rejoin']);
    video.paused = false;
    sync.noticed('play');
    await flush();
    sync.stop();
  }
  return actions;
}

test('a press during token admission waits for the room before it is sent', async () => {
  assert.deepEqual(await reconnect('opening'), ['join', 'rejoin', 'play']);
});

test('rejoin checks the offline press before applying a corrective pause', async () => {
  assert.deepEqual(await reconnect('offline'), ['join', 'rejoin', 'play']);
  assert.deepEqual(await reconnect('changed'), ['join', 'rejoin']);
  assert.deepEqual(await reconnect('other-service'), ['join', 'rejoin']);
});

test('a delayed player read respects a new website pause or a tab replacement', async () => {
  assert.deepEqual(await reconnect('remote'), ['join', 'rejoin', 'pause']);
  assert.deepEqual(await reconnect('replace'), ['join', 'rejoin']);
});

test('a press that expires during the player read stays local', async (t) => {
  t.mock.timers.enable({ apis: ['Date'] });
  const actions = await reconnect('expire', () => t.mock.timers.tick(15_001));
  assert.deepEqual(actions, ['join', 'rejoin']);
});

test('a second reopen during profile lookup admits the latest socket once', async () => {
  assert.deepEqual(await reconnect('reopen'), ['join', 'rejoin', 'play']);
});

test('a play accepted during chat restore survives the older admission snapshot', async () => {
  assert.deepEqual(await reconnect('restoring'), ['join', 'rejoin', 'play']);
});

test('reversing Play offline leaves the next Play free to send after reconnect', async () => {
  assert.deepEqual(await reconnect('reversed'), ['join', 'rejoin', 'play']);
});

test('a missing, mismatched or expired read leaves the next Play free to send', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 10_000 });
  const expected = ['join', 'rejoin', 'play'];
  assert.deepEqual(await reconnect('missing-read'), expected);
  assert.deepEqual(await reconnect('wrong-title'), expected);
  const expire = () => t.mock.timers.tick(15_001);
  assert.deepEqual(await reconnect('expired-before-read', expire), expected);
  assert.deepEqual(await reconnect('expired-read', expire), expected);
});

test('an offline press needs uninterrupted control even across repeated drops', async (t) => {
  const at = shared.DROP_OUT_AFTER;
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: at + 1_000 });
  const join = (id: string): shared.RoomInput => ({ kind: 'join', id, name: id, key: id });
  const view = (state: shared.Room, rev: number) =>
    shared.roomViewSchema.parse(shared.viewOf(state, rev, Date.now()));
  for (const control of ['host', 'everyone'] as const) {
    let before: shared.Room = { ...initial, control };
    for (const id of ['viewer', 'peer', 'guest']) before = shared.step(before, join(id), 0);
    const away = shared.step(before, { kind: 'lost', id: 'viewer' }, 0);
    const handed = shared.step(away, { kind: 'tick' }, at);
    assert.equal(shared.hostOf(handed), 'peer');
    const back = (state: shared.Room) => shared.step(state, join('viewer'), at + 1_000);
    const returned = back(handed);
    assert.equal(shared.hostOf(returned), 'viewer');
    assert.equal(returned.timeline.seq, before.timeline.seq);
    const silent = { before: view(before, 1), after: view(returned, 2), playing: true };
    const play = control === 'host' ? 'declined' : 'play';
    assert.deepEqual(await reconnect(silent), ['join', 'rejoin', play]);
    const scrubbed = { ...silent, tick: (ms: number) => t.mock.timers.tick(ms) };
    assert.deepEqual(await reconnect(scrubbed), ['join', 'rejoin', play]);
    assert.deepEqual(await reconnect(silent, undefined, 'join'), [
      'join',
      'rejoin',
      'rejoin',
      play,
    ]);

    for (const playing of [true, false]) {
      const intent = { mediaId: initial.timeline.mediaId, pos: 0, playing, rolling: false, at };
      const changed = shared.step(handed, { kind: 'intent', id: 'peer', intent }, at);
      const replay = { ...silent, after: view(back(changed), 2), playing: !playing };
      const expected = control === 'host' ? 'declined' : playing ? 'pause' : 'play';
      assert.deepEqual(await reconnect(replay), ['join', 'rejoin', expected]);
    }

    // A peer's wait and automatic resume can change the timeline without a handoff.
    const running: shared.Room = { ...before, timeline: { ...before.timeline, rate: 1 } };
    const offline = shared.step(running, { kind: 'lost', id: 'viewer' }, 0);
    const held = shared.step(offline, { kind: 'wait', id: 'peer', wait: 'buffering' }, 100);
    const clear = shared.step(held, { kind: 'wait', id: 'peer', wait: null }, 500);
    const early = shared.step(clear, join('viewer'), 1_000);
    assert.equal(early.timeline.by, 'peer');
    const pause = { before: view(running, 1), after: view(early, 2), playing: false };
    assert.deepEqual(await reconnect(pause), ['join', 'rejoin', 'pause']);
  }
});

test('a control change while a replay is in flight cannot hide behind the same timeline', () => {
  const joined = shared.step(initial, { kind: 'join', id: 'viewer', key: 'k', name: 'Viewer' }, 0);
  const args = {
    mediaId: joined.timeline.mediaId,
    pos: 0,
    playing: true,
    rolling: false,
    at: 0,
    replaySeq: joined.timeline.seq,
    replayControlSeq: 0,
  };
  const parsed = shared.readRequest(JSON.stringify({ id: 1, op: 'intent', args }));
  assert.ok(parsed.ok && parsed.request.op === 'intent');
  const replay = { kind: 'intent', id: 'viewer', intent: parsed.request.args } as const;
  assert.equal(shared.step(joined, replay, 1).timeline.rate, 1);
  const restricted = shared.step(joined, { kind: 'control', control: 'host' }, 1);
  const restored = shared.step(restricted, { kind: 'control', control: 'everyone' }, 2);
  assert.equal(restored.timeline.seq, joined.timeline.seq);
  assert.equal(shared.step(restored, replay, 3), restored);
});

test('an offline pause respects a peer seek and never cancels a newer cue', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 10_000 });
  assert.deepEqual(await reconnect('peer-seek'), ['join', 'rejoin', 'position 42', 'pause']);
  assert.deepEqual(await reconnect('peer-cue'), ['join', 'rejoin']);
  assert.deepEqual(await reconnect('peer-hold'), ['join', 'rejoin']);
});

for (const drop of ['read', 'send'] as const) {
  test(`a second drop during replay ${drop} preserves the peer seek`, async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: 10_000 });
    assert.deepEqual(await reconnect('peer-seek', undefined, drop), [
      'join',
      'rejoin',
      ...(drop === 'send' ? ['position 42'] : []),
      'rejoin',
      'position 42',
      'pause',
    ]);
  });
}

test('a second disconnect keeps the original press deadline', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 10_000 });
  const retry = (firstDelay: number) => {
    let delay = firstDelay;
    return reconnect('retry', () => {
      t.mock.timers.tick(delay);
      delay = 6_000;
    });
  };
  const attempts = ['join', 'rejoin', 'dropped play', 'rejoin'];
  assert.deepEqual(await retry(4_000), [...attempts, 'play']);
  assert.deepEqual(await retry(14_000), attempts);
});

test('a late failed pause cannot overwrite a newer offline play', async () => {
  assert.deepEqual(await reconnect('late-failure'), ['join', 'pending pause', 'rejoin', 'play']);
});

test('a host seek arriving before an in-flight replay keeps the new position', () => {
  let joined = initial;
  for (const id of ['host', 'viewer']) {
    joined = shared.step(joined, { kind: 'join', id, key: id, name: id }, 0);
  }
  const source = shared.playbackSource(joined);
  const args = {
    mediaId: source.mediaId,
    source,
    pressId,
    replaySeq: joined.timeline.seq,
    pos: 0.367,
    playing: true,
    rolling: true,
    at: 367,
  };
  const parsed = shared.readRequest(JSON.stringify({ id: 1, op: 'intent', args }));
  assert.ok(parsed.ok && parsed.request.op === 'intent');
  const replay = { kind: 'intent', id: 'viewer', intent: parsed.request.args } as const;
  assert.equal(shared.step(joined, replay, 511).timeline.rate, 1);

  const sought = shared.step(
    joined,
    {
      kind: 'intent',
      id: 'host',
      intent: { mediaId: source.mediaId, pos: 350, playing: false, rolling: false, at: 415 },
    },
    415,
  );
  assert.equal(sought.timeline.pos, 350);
  assert.equal(shared.step(sought, replay, 511), sought);
});

test('an open socket resamples once after a clock jump or sleep', async (t) => {
  let wall = 1_000_000;
  let steady = 0;
  t.mock.method(Date, 'now', () => wall);
  t.mock.method(performance, 'now', () => steady);
  const pulses = (wallMs: number, steadyMs: number) =>
    reconnect('clock', () => {
      wall += wallMs;
      steady += steadyMs;
    });

  for (const step of [-120_000, -30_000, -250, 250, 30_000, 120_000]) {
    assert.deepEqual(await pulses(10_000 + step, 10_000), ['join', 'sample']);
  }
  assert.deepEqual(await pulses(120_000, 0), ['join', 'sample']);
  assert.deepEqual(await pulses(10_000, 10_001), ['join']);
  assert.deepEqual(await pulses(10_000, 10_249), ['join']);
  assert.deepEqual(await pulses(299_999, 299_999), ['join']);
  assert.deepEqual(await pulses(300_000, 300_000), ['join', 'sample']);
});

test('a lost clock sample gets one delayed retry even with overlapping pulses', async (t) => {
  let wall = 1_000_000;
  let steady = 0;
  t.mock.method(Date, 'now', () => wall);
  t.mock.method(performance, 'now', () => steady);
  for (const failure of ['clock-miss', 'clock-error'] as const) {
    let count = 0;
    const attempts = await reconnect(failure, () => {
      wall += count++ === 0 ? 70_000 : 10_000;
      steady += 10_000;
    });
    assert.deepEqual(attempts, ['join', 'sample', 'sample']);
  }
});
