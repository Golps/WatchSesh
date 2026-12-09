import assert from 'node:assert/strict';
import test from 'node:test';
import * as shared from '../packages/shared/src/index';
import { loadRuntime } from './helpers/runtime';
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
    send() {}
  }
  const { RoomClient: Client } = loadRuntime<{ RoomClient: typeof RoomClient }>(
    new URL('../apps/web/src/room-client.ts', import.meta.url),
    {
      partysocket: { PartySocket: Socket },
      '@watchsesh/shared': shared,
      './service-access': { readTesterPass: () => null },
    },
  );
  const client = new Client('QA234DEFGH', 'Viewer', {
    room() {},
    chat() {},
    status() {},
    ended() {},
  });
  return { client, socket: sockets[0]! };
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
