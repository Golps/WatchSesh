import { openRoom, step, type Room, type ServicePolicy } from '../../packages/shared/src/index';
import type { SeshRoom } from '../../apps/server/src/sesh-room';
import { newSeat, type Seat } from '../../apps/server/src/seat';
import { loadRuntime } from './runtime';

export type Inspect = () => Promise<ServicePolicy>;

export class FakeSocket {
  readyState = 1;
  state: Seat;
  readonly sent: Array<Record<string, unknown>> = [];
  closed: string | null = null;
  /** When its last keep-alive was answered; null for a client that sends none. */
  answeredAt: number | null = null;
  constructor(
    seat: Seat,
    readonly id = 'socket',
  ) {
    this.state = seat;
  }
  setState(seat: Seat): void {
    this.state = seat;
  }
  send(frame: string): void {
    this.sent.push(JSON.parse(frame));
  }
  close(_code: number, reason: string): void {
    this.closed = reason;
    this.readyState = 3;
  }
}

/** A real SeshRoom over in-memory storage, with a control plane the test scripts. */
export async function roomWith(
  inspect: { now: Inspect; grant?: string | null },
  stored = new Map<string, unknown>(),
  env: Record<string, unknown> = {},
) {
  const storage = {
    get: async (key: string) => stored.get(key),
    put: async (key: string | Record<string, unknown>, value?: unknown) => {
      if (typeof key === 'string') stored.set(key, value);
      else for (const [name, each] of Object.entries(key)) stored.set(name, each);
    },
    list: async (options?: { prefix?: string }) =>
      new Map([...stored].filter(([key]) => key.startsWith(options?.prefix ?? ''))),
    delete: async (key: string | string[]) => {
      for (const each of [key].flat()) stored.delete(each);
    },
    deleteAll: async () => stored.clear(),
    setAlarm: async () => undefined,
    deleteAlarm: async () => undefined,
    transaction: async <T>(work: (txn: unknown) => Promise<T>): Promise<T> => work(storage),
  };
  const sockets: FakeSocket[] = [];
  const pending: Promise<unknown>[] = [];
  class Server {
    readonly name = 'QA234DEFGH';
    readonly ctx = {
      storage,
      setWebSocketAutoResponse: () => undefined,
      getWebSocketAutoResponseTimestamp: ({ answeredAt }: FakeSocket) =>
        answeredAt === null ? null : new Date(answeredAt),
      waitUntil: (work: Promise<unknown>) => {
        pending.push(work);
      },
    };
    readonly env = env;
    getConnections(): FakeSocket[] {
      return sockets.filter((socket) => socket.readyState === 1);
    }
  }
  Object.assign(globalThis, {
    WebSocketRequestResponsePair: Object,
    WebSocket: { OPEN: 1 },
  });
  const { SeshRoom: Room } = loadRuntime<{ SeshRoom: new () => SeshRoom }>(
    new URL('../../apps/server/src/sesh-room.ts', import.meta.url),
    {
      partyserver: { Server },
      // Calls aren't exercised here, and their library loads only inside a Worker.
      './call': { CALL_PATH: 'call' },
      './service-access': {
        ACCESS_CHANGED_PATH: 'access-changed',
        accessControl: () => ({
          inspect: () => inspect.now(),
          consumeRoomGrant: async () => inspect.grant ?? null,
        }),
      },
    },
  );
  const now = Date.now();
  let room: Room = openRoom(
    'QA234DEFGH',
    { service: 'netflix', mediaId: '1', title: '', pos: 0, playing: false, control: 'everyone' },
    now,
  );
  room = step(room, { kind: 'join', id: 'sam', name: 'Sam', key: 'k' }, now);
  if (!stored.has('sesh')) {
    stored.set('sesh', { room, rev: 1 });
  }
  const socket = new FakeSocket({ ...newSeat(now), memberId: 'sam' });
  sockets.push(socket);
  const server = new Room();
  await server.onStart();
  let id = 0;
  const ask = async () => {
    await server.onMessage(socket as never, JSON.stringify({ id: ++id, op: 'time' }));
    return socket.sent.at(-1);
  };
  const settleAccess = async () => {
    await Promise.all(pending.splice(0));
  };
  /** What the control plane sends a room when access changed. */
  const tellChanged = () =>
    server.onRequest(
      new Request('https://rooms/parties/rooms/QA234DEFGH/access-changed', { method: 'POST' }),
    );
  return { ask, socket, stored, sockets, settleAccess, tellChanged, server, storage };
}
