import assert from 'node:assert/strict';
import test from 'node:test';
import * as shared from '../packages/shared/src/index';
import { flush, loadRuntime } from './helpers/runtime';
import type { RoomClient } from '../apps/web/src/room-client';

function setup(t: test.TestContext) {
  const location = Object.getOwnPropertyDescriptor(globalThis, 'location');
  Object.defineProperty(globalThis, 'location', {
    configurable: true,
    value: { host: 'watchsesh.test' },
  });
  t.after(() => {
    if (location) Object.defineProperty(globalThis, 'location', location);
    else Reflect.deleteProperty(globalThis, 'location');
  });
  const sockets: Socket[] = [];
  class Socket extends EventTarget {
    readyState = 0;
    constructor() {
      super();
      sockets.push(this);
    }
    close() {
      this.readyState = 3;
    }
    request = -1;
    send(frame: string) {
      this.request = (JSON.parse(frame) as { id: number }).id;
    }
    open() {
      this.readyState = 1;
      this.dispatchEvent(new Event('open'));
    }
    drop() {
      this.readyState = 3;
      this.dispatchEvent(Object.assign(new Event('close'), { code: 1006, reason: '' }));
    }
    reply(outcome: object) {
      const data = JSON.stringify({ re: this.request, ...outcome });
      this.dispatchEvent(new MessageEvent('message', { data }));
    }
  }
  const { RoomClient: Client } = loadRuntime<{ RoomClient: typeof RoomClient }>(
    new URL('../apps/web/src/room-client.ts', import.meta.url),
    {
      partysocket: { PartySocket: Socket },
      '@watchsesh/shared': shared,
    },
  );
  const statuses: string[] = [];
  const ended: string[] = [];
  const client = new Client('QA234DEFGH', 'Viewer', {
    room() {},
    chat() {},
    status: (status) => statuses.push(status),
    ended: (code) => ended.push(code),
  });
  return { client, socket: sockets[0]!, statuses, ended };
}

for (const code of ['J18', 'J19'] as const) {
  test(`website admission preserves ${code} instead of reporting a generic network error`, async (t) => {
    const { client, socket } = setup(t);
    const starting = client.start();
    socket.dispatchEvent(Object.assign(new Event('close'), { code: 1008, reason: code }));
    await assert.rejects(starting, { code });
  });
}

test('closing a website lobby immediately cancels its pending join', async (t) => {
  const { client } = setup(t);
  const starting = client.start();
  client.close();
  await assert.rejects(starting, { code: 'N02' });
});

test('a second drop during a lobby rejoin recovers but a refusal still ends it', async (t) => {
  const { client, socket, statuses, ended } = setup(t);
  const room = shared.openRoom(
    client.code,
    { service: 'netflix', mediaId: '1', title: '', pos: 0, playing: false, control: 'everyone' },
    0,
  );
  const success = { ok: true, value: shared.viewOf(room, 1, 0) };
  const starting = client.start();
  socket.open();
  await flush();
  socket.reply(success);
  await starting;

  socket.drop();
  socket.open();
  socket.drop();
  await flush();
  assert.deepEqual(ended, []);
  assert.equal(statuses.at(-1), 'reconnecting');
  socket.open();
  socket.reply(success);
  await flush();
  assert.equal(statuses.at(-1), 'live');

  socket.drop();
  socket.open();
  socket.reply({ ok: false, code: 'J15' });
  await flush();
  assert.deepEqual(ended, ['J15']);
});
