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
    sent: string[] = [];
    pings = 0;
    reconnects = 0;
    send(frame: string) {
      if (frame === shared.KEEPALIVE.ping) this.pings += 1;
      else {
        const request = JSON.parse(frame) as { id: number; op: string };
        this.request = request.id;
        this.sent.push(request.op);
      }
    }
    reconnect() {
      this.reconnects += 1;
      this.readyState = 0;
      this.dispatchEvent(Object.assign(new Event('close'), { code: 1000, reason: '' }));
    }
    open() {
      this.readyState = 1;
      this.dispatchEvent(new Event('open'));
    }
    drop(code = 1006, reason = '') {
      this.readyState = 3;
      this.dispatchEvent(Object.assign(new Event('close'), { code, reason }));
    }
    reply(outcome: object) {
      this.hear(JSON.stringify({ re: this.request, ...outcome }));
    }
    hear(data: string) {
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
  const chat: string[] = [];
  const client = new Client('QA234DEFGH', 'Viewer', {
    room() {},
    chat: (line) => chat.push(line.text),
    status: (status) => statuses.push(status),
    ended: (code) => ended.push(code),
  });
  return { client, socket: sockets[0]!, statuses, ended, chat };
}

for (const code of ['J02', 'J18', 'J19', 'N05', 'N06'] as const) {
  for (const stage of ['opening', 'watching'] as const) {
    test(`website admission preserves ${code} while ${stage}`, async (t) => {
      const { client, socket, statuses, ended } = setup(t);
      const starting = client.start();
      if (stage === 'watching') {
        socket.open();
        await flush();
        assert.deepEqual(socket.sent, ['watch']);
      }
      socket.drop(code === 'J02' ? 1013 : 1008, code);
      await assert.rejects(starting, { code });
      assert.deepEqual(ended, []);
      assert.deepEqual(statuses, []);
    });
  }
}

const create = {
  service: 'netflix',
  mediaId: '1',
  pos: 0,
  playing: false,
  control: 'everyone',
  proof: 'once',
} as const;

for (const stage of ['before', 'after'] as const) {
  test(`a refusal ${stage} sending create preserves the admission error`, async (t) => {
    const { client, socket, ended } = setup(t);
    const starting = client.start(create);
    socket.open();
    if (stage === 'after') await flush();
    socket.drop(1008, 'J18');
    await assert.rejects(starting, { code: 'J18' });
    assert.deepEqual(socket.sent, stage === 'after' ? ['create'] : []);
    assert.deepEqual(ended, []);
  });
}

test('closing a website lobby immediately cancels its pending join', async (t) => {
  const { client } = setup(t);
  const starting = client.start();
  client.close();
  await assert.rejects(starting, { code: 'N02' });
});

const success = {
  ok: true,
  value: shared.viewOf(
    shared.openRoom(
      'QA234DEFGH',
      { service: 'netflix', mediaId: '1', title: '', pos: 0, playing: false, control: 'everyone' },
      0,
    ),
    1,
    0,
  ),
};

/** A website viewer already in the room. */
async function watching(t: test.TestContext) {
  const started = setup(t);
  const starting = started.client.start();
  started.socket.open();
  await flush();
  started.socket.reply(success);
  await starting;
  return started;
}

const line = (text: string) => ({ id: text, text, at: 1, name: 'Sam', from: 'sam' });

function watchCursor(frame: string | undefined) {
  assert.ok(frame);
  return (JSON.parse(frame) as { args: { afterChat?: string | null } }).args.afterChat;
}

test('a reconnect fills the lobby chat gap and advances the cursor', async (t) => {
  const { socket, chat, statuses } = await watching(t);
  const send = t.mock.method(socket, 'send');
  socket.hear(JSON.stringify({ ev: 'chat', line: line('live') }));
  socket.drop();
  socket.open();
  const cursor = watchCursor(send.mock.calls.at(-1)?.arguments[0]);
  socket.reply({
    ok: true,
    value: {
      ...success.value,
      chat: { cursor: 'missed 2', lines: [line('missed 1'), line('missed 2')] },
    },
  });
  await flush();
  assert.deepEqual(chat, ['live', 'missed 1', 'missed 2']);
  assert.equal(cursor, 'live');
  assert.equal(statuses.at(-1), 'live');

  socket.drop();
  socket.open();
  assert.equal(watchCursor(send.mock.calls.at(-1)?.arguments[0]), 'missed 2');
  socket.reply({ ok: true, value: { ...success.value, chat: { cursor: 'missed 2', lines: [] } } });
  await flush();
  assert.deepEqual(chat, ['live', 'missed 1', 'missed 2']);
});

test('initial admission saves the chat cursor without showing old messages', async (t) => {
  const { client, socket, chat } = setup(t);
  const send = t.mock.method(socket, 'send');
  const started = client.start();
  socket.open();
  await flush();
  assert.equal(watchCursor(send.mock.calls.at(-1)?.arguments[0]), undefined);
  socket.reply({
    ok: true,
    value: { ...success.value, chat: { cursor: 'before joining', lines: [] } },
  });
  await started;
  assert.deepEqual(chat, []);
  socket.drop();
  socket.open();
  assert.equal(watchCursor(send.mock.calls.at(-1)?.arguments[0]), 'before joining');
  socket.reply(success); // An older room can still admit the page.
  await flush();
});

test('a host rejoins and opens video with the password submitted at creation', async (t) => {
  const { client, socket } = setup(t);
  const send = t.mock.method(socket, 'send');
  // The dashboard grant can arrive after the form changed.
  const starting = client.start({ ...create, password: 'submitted' }, 'later edit');
  socket.open();
  await flush();
  socket.reply(success);
  await starting;
  socket.drop();
  socket.open();
  const watch = JSON.parse(send.mock.calls.at(-1)!.arguments[0]);
  assert.equal(watch.op, 'watch');
  assert.equal(watch.args.password, 'submitted');
  socket.reply(success);
  await flush();
  assert.deepEqual(client.videoJoin(), {
    do: 'join',
    code: client.code,
    name: 'Viewer',
    password: 'submitted',
    tab: 'new',
  });
});

test('a second drop during a lobby rejoin recovers but a refusal still ends it', async (t) => {
  const { socket, statuses, ended } = await watching(t);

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

test('a lost rewatch reply reconnects and ignores the late answer', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { socket, statuses, ended } = await watching(t);
  socket.drop();
  socket.open();
  const stale = socket.request;
  t.mock.timers.tick(shared.REPLY_WITHIN);
  await flush();
  assert.equal(socket.reconnects, 1);
  assert.deepEqual(ended, []);
  socket.open();
  socket.hear(JSON.stringify({ re: stale, ...success }));
  await flush();
  assert.equal(statuses.at(-1), 'reconnecting');
  socket.reply(success);
  await flush();
  assert.equal(statuses.at(-1), 'live');
});

test('a throttled lobby and a sleeping rejoin never repeat create or chat', async (t) => {
  const { client, socket, statuses, ended } = setup(t);
  const starting = client.start(create);
  socket.open();
  await flush();
  socket.reply(success);
  await starting;
  const sending = client.chat('Hello');
  socket.drop(1008, 'N06');
  await assert.rejects(sending, { code: 'N02' });
  socket.open();
  socket.drop(1008, 'N05');
  await flush();
  assert.deepEqual(ended, []);
  assert.equal(socket.reconnects, 0); // PartySocket already reconnects after a close.
  assert.equal(statuses.at(-1), 'reconnecting');
  socket.open();
  socket.reply(success);
  await flush();
  assert.deepEqual(socket.sent, ['create', 'chat', 'watch', 'watch']);
  assert.equal(statuses.at(-1), 'live');
  socket.drop(1008, 'J15');
  assert.deepEqual(ended, ['J15']);
});

test('rewatch retries are bounded and a successful rejoin resets the count', async (t) => {
  const { socket, ended } = await watching(t);
  for (let i = 0; i < 6; i++) {
    socket.drop(1008, 'N05');
    socket.open();
    socket.reply(success);
    await flush();
    assert.deepEqual(ended, []);
  }
  for (let i = 0; i < 5; i++) {
    socket.drop(1008, 'N05');
    if (!ended.length) socket.open();
    await flush();
  }
  assert.deepEqual(ended, ['N05']);
});

test('leaving before the rewatch timeout is handled cancels the retry', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { client, socket, ended } = await watching(t);
  socket.drop();
  socket.open();
  t.mock.timers.tick(shared.REPLY_WITHIN);
  client.close();
  await flush();
  assert.equal(socket.reconnects, 0);
  assert.deepEqual(ended, []);
});

// After a phone is unlocked or changes network, the browser can keep showing a
// dead connection as open for minutes: nothing arrives and nothing is sent.
test('a website chat whose connection died quietly reconnects by itself', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { client, socket, statuses, ended } = await watching(t);
  client.keepAlive();
  t.mock.timers.tick(4_000);
  client.keepAlive(); // Asking again must not put the verdict off.
  assert.equal(socket.reconnects, 0);
  t.mock.timers.tick(1_000);
  assert.equal(socket.reconnects, 1);
  assert.equal(statuses.at(-1), 'reconnecting');

  socket.open();
  await flush();
  socket.reply(success);
  await flush();
  assert.equal(statuses.at(-1), 'live');
  assert.deepEqual(ended, []);
});

test('a website chat that still works is left connected', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { client, socket } = await watching(t);
  client.keepAlive();
  socket.hear(shared.KEEPALIVE.pong);
  t.mock.timers.tick(60_000);
  assert.equal(socket.pings, 1);
  assert.equal(socket.reconnects, 0);

  // Leaving while an answer is due must not bring the room back.
  client.keepAlive();
  client.close();
  t.mock.timers.tick(60_000);
  assert.equal(socket.reconnects, 0);
  client.keepAlive();
  assert.equal(socket.pings, 2);
});

test('sending a message also finds out that the connection is dead', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { client, socket } = await watching(t);
  const sending = client.chat('Hello?');
  t.mock.timers.tick(5_000);
  await assert.rejects(sending, { code: 'N02' });
  assert.equal(socket.reconnects, 1);
});
