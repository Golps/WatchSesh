import assert from 'node:assert/strict';
import test from 'node:test';
import * as shared from '../packages/shared/src/index';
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

async function reconnect(when: 'offline' | 'opening' | 'changed') {
  const name = deferred<string>();
  const actions: string[] = [];
  let rejoining = false;
  let playing = false;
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
    clock = { roundTrip: 10, now: Date.now, reset() {}, observe() {} };
    constructor(
      readonly code: string,
      readonly events: LinkEvents,
    ) {
      connections.push(this);
    }
    async opened() {
      this.events.opened();
      return { ok: true };
    }
    async send(op: string, args: { token?: string; playing?: boolean }) {
      if (!this.open) return { ok: false, code: 'N04' };
      if (op === 'join') {
        actions.push(args.token ? 'rejoin' : 'join');
        this.admitted = true;
        return {
          ok: true,
          value: {
            memberId: 'viewer',
            token: 'fixture',
            timing: { received: Date.now(), sent: Date.now() },
            photos: {},
            room,
            chat: [],
          },
        };
      }
      if (op === 'intent') {
        actions.push(this.admitted ? (args.playing ? 'play' : 'pause') : 'not admitted');
        if (!this.admitted) return { ok: false, code: 'J09' };
      }
      return { ok: true, value: room };
    }
  }
  class Tab {
    reset() {}
    async read() {
      return { mediaId: room.timeline.mediaId, playing, pos: 0 };
    }
    async follow(_room: unknown, _follow: unknown, openOnly: boolean) {
      if (!openOnly) playing = false;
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
      './chat-log': { startChatLog: empty, mergeChatLines: empty, appendActivity: empty },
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
  await session.join(room.code, async () => 7);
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
  if (when === 'opening') await reopen();
  playing = true;
  await session.intent({
    mediaId: room.timeline.mediaId,
    source: shared.playbackSource(room),
    pos: 0,
    playing,
    rolling: true,
    at: Date.now(),
  });
  if (when === 'changed') playing = false;
  if (when !== 'opening') await reopen();
  name.resolve('Guest');
  await flush();
  return actions;
}

test('a press during token admission waits for the room before it is sent', async () => {
  assert.deepEqual(await reconnect('opening'), ['join', 'rejoin', 'play']);
});

test('rejoin checks the offline press before applying a corrective pause', async () => {
  assert.deepEqual(await reconnect('offline'), ['join', 'rejoin', 'play']);
  assert.deepEqual(await reconnect('changed'), ['join', 'rejoin']);
});
