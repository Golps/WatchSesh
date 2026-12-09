import assert from 'node:assert/strict';
import test from 'node:test';
import * as shared from '../packages/shared/src/index';
import { loadRuntime } from './helpers/runtime';
import type { RoomLink } from '../apps/extension/src/sesh/room-link';

function setup() {
  const sockets: Socket[] = [];
  class Socket extends EventTarget {
    readyState = 0;
    closed = false;
    constructor() {
      super();
      sockets.push(this);
    }
    close() {
      this.closed = true;
      this.readyState = 3;
    }
    send() {}
  }
  const { RoomLink: Link } = loadRuntime<{ RoomLink: typeof RoomLink }>(
    new URL('../apps/extension/src/sesh/room-link.ts', import.meta.url),
    {
      partysocket: { PartySocket: Socket },
      '@watchsesh/shared': shared,
      '../storage/settings': { testerPassItem: { getValue: async () => null } },
    },
  );
  let refused = '';
  const link = new Link('QA234DEFGH', {
    opened() {},
    dropped() {},
    refused(code) {
      refused = code;
    },
    event() {},
  });
  return { link, socket: sockets[0]!, refused: () => refused };
}
for (const [code, reason] of [
  [1008, 'J18'],
  [1013, 'J02'],
] as const) {
  test(`terminal ${reason} immediately settles opening and stops reconnects`, async () => {
    const { link, socket, refused } = setup();
    const opening = link.opened();
    socket.dispatchEvent(Object.assign(new Event('close'), { code, reason }));
    assert.deepEqual(await opening, { ok: false, code: reason });
    assert.deepEqual(await link.opened(), { ok: false, code: reason });
    assert.equal(refused(), reason);
    assert.equal(socket.closed, true);
  });
}
test('intentional close cancels a pending socket-open wait', async () => {
  const { link } = setup();
  const opening = link.opened();
  link.close();
  assert.deepEqual(await opening, { ok: false, code: 'N02' });
});
