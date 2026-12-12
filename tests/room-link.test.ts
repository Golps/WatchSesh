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
  [1008, 'J04'],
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
  test(`a terminal ${reason} after open reaches both pending and late joins`, async () => {
    const { link, socket } = setup();
    socket.readyState = WebSocket.OPEN;
    socket.dispatchEvent(new Event('open'));
    const args = { code: link.code, name: 'Guest' };
    const admission = link.send('join', args);
    socket.readyState = WebSocket.CLOSED;
    socket.dispatchEvent(Object.assign(new Event('close'), { code, reason }));
    assert.deepEqual(await admission, { ok: false, code: reason });
    assert.deepEqual(await link.send('join', args), { ok: false, code: reason });
  });
}
test('a transient drop still reports a lost request and allows a new opening', async () => {
  const { link, socket } = setup();
  socket.readyState = WebSocket.OPEN;
  socket.dispatchEvent(new Event('open'));
  const admission = link.send('join', { code: link.code, name: 'Guest' });
  socket.readyState = WebSocket.CLOSED;
  socket.dispatchEvent(Object.assign(new Event('close'), { code: 1006, reason: '' }));
  assert.deepEqual(await admission, { ok: false, code: 'N02' });
  assert.deepEqual(await link.send('time'), { ok: false, code: 'N04' });
  socket.readyState = WebSocket.OPEN;
  socket.dispatchEvent(new Event('open'));
  assert.deepEqual(await link.opened(), { ok: true, value: null });
  link.close();
});

test('intentional close cancels a pending socket-open wait', async () => {
  const { link } = setup();
  const opening = link.opened();
  link.close();
  assert.deepEqual(await opening, { ok: false, code: 'N02' });
});
