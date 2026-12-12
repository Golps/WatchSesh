import assert from 'node:assert/strict';
import test from 'node:test';
import * as shared from '../packages/shared/src/index';
import type { Follow } from '../apps/extension/src/messaging';
import { PlayerSync } from '../apps/extension/src/player/player-sync';
import type { LinkEvents } from '../apps/extension/src/sesh/room-link';
import type { Sesh } from '../apps/extension/src/sesh/sesh';
import type { SeshState } from '../apps/extension/src/sesh/state';
import { deferred, flush, loadRuntime } from './helpers/runtime';

const room = shared.viewOf(
  shared.openRoom(
    'ABCD2345EF',
    {
      service: 'netflix',
      mediaId: '81234567',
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

const empty = async () => null;
const pressId = '3105ef86-7be4-45b1-90fd-a8063ea186ba';

type Scenario =
  | 'clock'
  | 'offline'
  | 'opening'
  | 'changed'
  | 'replace'
  | 'remote'
  | 'reopen'
  | 'expire'
  | 'peer-seek'
  | 'peer-cue'
  | 'peer-hold'
  | 'reversed'
  | 'restoring';

async function reconnect(when: Scenario, advance: () => void = () => {}) {
  const name = deferred<string>();
  const actions: string[] = [];
  const reading = deferred<void>();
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
    clock = { roundTrip: 10, offset: 0, now: Date.now, reset() {}, observe() {} };
    constructor(
      readonly code: string,
      readonly events: LinkEvents,
    ) {
      connections.push(this);
    }
    keepAlive() {}
    async syncClock() {
      actions.push('sample');
    }
    async opened() {
      this.events.opened();
      return { ok: true };
    }
    async send(
      op: string,
      args: { token?: string; playing?: boolean; pressId?: string; pos?: number },
    ) {
      if (!this.open) return { ok: false, code: 'N04' };
      if (op === 'join') {
        actions.push(args.token ? 'rejoin' : 'join');
        this.admitted = true;
        let snapshot = room;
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
        if (when === 'peer-seek') actions.push(`position ${args.pos}`);
        if (when !== 'reversed' && args.playing && args.pressId !== pressId)
          actions.push('lost receipt');
        actions.push(this.admitted ? (args.playing ? 'play' : 'pause') : 'not admitted');
        if (!this.admitted) return { ok: false, code: 'J09' };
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
        mediaId: room.timeline.mediaId,
        playing: sync ? !video.paused : playing,
        pos: 0,
      };
      await reading.promise;
      return page;
    }
    async follow(_room: unknown, follow: Follow, openOnly: boolean) {
      if (openOnly) return;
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
  if (when === 'reversed') {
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
  if (when === 'clock') {
    await session.pulse();
    advance();
    await session.pulse();
    await session.pulse();
    return actions;
  }
  const link = connections[0]!;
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
  if (sync) {
    video.paused = false;
    sync.noticed('play');
    video.paused = true;
    sync.noticed('pause');
  } else {
    playing = when !== 'peer-seek' && when !== 'peer-cue';
    await session.intent({
      mediaId: room.timeline.mediaId,
      source: shared.playbackSource(room),
      pressId,
      pos: 0,
      playing,
      rolling: playing,
      at: Date.now(),
    });
  }
  if (when === 'changed') playing = false;
  if (when !== 'opening' && when !== 'restoring') await reopen();
  if (when === 'reopen') {
    link.events.dropped();
    await reopen();
  }
  name.resolve('Guest');
  await flush();
  if (when === 'replace') state = { ...state, tabId: 8 };
  if (when === 'peer-cue') link.events.event({ ev: 'timeline', rev: 2, timeline: peerHeld });
  if (when === 'remote') await session.remote('pause', room.code);
  if (when === 'expire') advance();
  reading.resolve();
  chat.resolve();
  await flush();
  assert.equal(state.link, 'live');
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

test('an offline pause respects a peer seek and never cancels a newer cue', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 10_000 });
  assert.deepEqual(await reconnect('peer-seek'), ['join', 'rejoin', 'position 42', 'pause']);
  assert.deepEqual(await reconnect('peer-cue'), ['join', 'rejoin']);
  assert.deepEqual(await reconnect('peer-hold'), ['join', 'rejoin']);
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

  for (const step of [-120_000, -30_000, 30_000, 120_000]) {
    assert.deepEqual(await pulses(10_000 + step, 10_000), ['join', 'sample']);
  }
  assert.deepEqual(await pulses(120_000, 0), ['join', 'sample']);
  assert.deepEqual(await pulses(10_000, 10_001), ['join']);
  assert.deepEqual(await pulses(299_999, 299_999), ['join']);
  assert.deepEqual(await pulses(300_000, 300_000), ['join', 'sample']);
});
