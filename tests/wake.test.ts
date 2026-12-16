import assert from 'node:assert/strict';
import test from 'node:test';
import * as shared from '../packages/shared/src/index';
import { flush, loadRuntime } from './helpers/runtime';
import type { RoomClient } from '../apps/web/src/room-client';

const site = 'https://guest.up.railway.app';
const always = () => true;
const { readBeforeJoin, railwayHost } = shared;
test('only direct generated hosts enter cold-start handling', () => {
  assert.equal(railwayHost('guest.up.railway.app'), true);
  for (const host of [
    'guest.up.railway.app.evil.test',
    'a.b.up.railway.app',
    'example.workers.dev',
    'up.railway.app',
    'a.up.railway.app:8080',
    '-a.up.railway.app',
  ])
    assert.equal(railwayHost(host), false);
});

for (const status of [502, 503, 504]) {
  test('cold read recovers once after ' + status, async (t) => {
    let calls = 0;
    const signals = new Set();
    t.mock.method(globalThis, 'fetch', async (url: string, opts: RequestInit) => {
      calls++;
      assert.equal(url, site + '/api/instance');
      assert.equal(opts.method ?? 'GET', 'GET');
      assert.equal(opts.redirect, 'error');
      assert.equal(opts.credentials, 'omit');
      assert.equal(opts.referrerPolicy, 'no-referrer');
      assert.equal(opts.body, undefined);
      signals.add(opts.signal);
      return new Response('', { status: calls === 1 ? status : 200 });
    });
    assert.equal((await readBeforeJoin(site, '/api/instance', always)).status, 200);
    assert.equal(calls, 2);
    assert.equal(signals.size, 1);
  });
}

test('normal visit, terminal errors, long Retry-After and real maintenance each make one request', async (t) => {
  let calls = 0;
  let response = new Response();
  t.mock.method(globalThis, 'fetch', async () => {
    calls++;
    return response;
  });
  for (response of [
    new Response(),
    new Response(null, { status: 401 }),
    new Response(null, { status: 403 }),
    new Response(null, { status: 404 }),
    new Response(null, { status: 429 }),
    new Response(null, { status: 500 }),
    Response.json({ mode: 'maintenance', allowed: false, callsEnabled: false }, { status: 503 }),
    Response.json({ errorCode: 'J19' }, { status: 503 }),
    new Response(null, { status: 503, headers: { 'retry-after': '60' } }),
  ]) {
    calls = 0;
    assert.equal(await readBeforeJoin(site, '/api/access', always), response);
    assert.equal(calls, 1);
    assert.ok(!response.bodyUsed);
  }
});

test('existing hosts stay single-attempt, even on 502', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 502 }));
  for (const origin of [
    'https://example.workers.dev',
    'https://watchsesh.com',
    'http://localhost:8080',
  ]) {
    assert.equal((await readBeforeJoin(origin, '/api/access', always)).status, 502);
  }
  assert.equal(fetch.mock.callCount(), 3);
});

test('the last response wins after two retries; no additional work is scheduled', async (t) => {
  const attempt = t.mock.method(
    globalThis,
    'fetch',
    async () => new Response(null, { status: 504 }),
  );
  const got = await readBeforeJoin(site, '/api/access', always);
  assert.equal(got.status, 504);
  assert.equal(attempt.mock.callCount(), 3);
});

test('permission removal or a host change during backoff cancels the next read', async (t) => {
  const attempt = t.mock.method(
    globalThis,
    'fetch',
    async () => new Response(null, { status: 502 }),
  );
  await assert.rejects(
    readBeforeJoin(site, '/api/instance', async () => false),
    /permission changed/,
  );
  assert.equal(attempt.mock.callCount(), 1);
});

test('the original deadline cancels the pending delay and no new request goes out', async (t) => {
  const controller = new AbortController();
  t.mock.method(AbortSignal, 'timeout', () => controller.signal);
  const attempt = t.mock.method(
    globalThis,
    'fetch',
    async () => new Response(null, { status: 502 }),
  );
  const p = readBeforeJoin(site, '/api/access', always);
  await flush();
  controller.abort();
  await assert.rejects(p, { name: 'AbortError' });
  assert.equal(attempt.mock.callCount(), 1);
});

test('owner authentication has no POST retry path', async (t) => {
  const key = crypto.randomUUID();
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (url: string, opts: RequestInit) => {
    assert.equal(url, site + '/api/admin/access');
    assert.equal(opts.mode, 'same-origin');
    assert.equal(opts.credentials, 'omit');
    assert.equal(opts.redirect, 'error');
    assert.equal(opts.method ?? 'GET', 'GET');
    assert.equal(opts.body, undefined);
    assert.ok(new Headers(opts.headers).get('Authorization') === 'Bearer ' + key);
    return new Response(null, { status: ++calls === 1 ? 503 : 200 });
  });
  assert.equal((await readBeforeJoin(site, { ownerKey: key }, always)).status, 200);
  assert.equal(calls, 2);
});

function lobby(t: test.TestContext) {
  const before = Object.getOwnPropertyDescriptor(globalThis, 'location');
  Object.defineProperty(globalThis, 'location', { configurable: true, value: new URL(site) });
  t.after(() => {
    if (before) Object.defineProperty(globalThis, 'location', before);
    else Reflect.deleteProperty(globalThis, 'location');
  });
  class Socket extends EventTarget {
    readyState = 0;
    sends = 0;
    id = -1;
    constructor() {
      super();
      sockets.push(this);
    }
    open() {
      this.readyState = 1;
      this.dispatchEvent(new Event('open'));
    }
    drop(code = 1006, reason = '') {
      this.readyState = 3;
      this.dispatchEvent(Object.assign(new Event('close'), { code, reason }));
    }
    send(s: string) {
      this.sends++;
      this.id = JSON.parse(s).id;
    }
    close() {
      this.readyState = 3;
    }
  }
  const sockets: Socket[] = [];
  const { RoomClient: Client } = loadRuntime<{ RoomClient: typeof RoomClient }>(
    new URL('../apps/web/src/room-client.ts', import.meta.url),
    { partysocket: { PartySocket: Socket }, '@watchsesh/shared': shared },
  );
  const client = new Client('QA234DEFGH', 'Guest', {
    chat() {},
    room() {},
    status() {},
    ended() {},
  });
  t.after(() => client.close());
  return { socket: sockets[0]!, client };
}

test('transient first upgrade failures wait for the existing socket before the single watch', async (t) => {
  const { socket, client } = lobby(t);
  const p = client.start();
  socket.drop(1000);
  socket.drop();
  await flush();
  assert.equal(socket.sends, 0);
  socket.open();
  await flush();
  assert.equal(socket.sends, 1);
  socket.drop();
  await assert.rejects(p, { code: 'N02' });
  socket.open();
  await flush();
  assert.equal(socket.sends, 1);
});

test('pre-open retry count is bounded and never sends on a failed socket', async (t) => {
  const { socket, client } = lobby(t);
  const p = client.start();
  for (let i = 0; i < 4; i++) socket.drop();
  await assert.rejects(p, { code: 'N01' });
  assert.equal(socket.sends, 0);
});

test('an explicit refusal during cold start wins immediately', async (t) => {
  const { socket, client } = lobby(t);
  const p = client.start();
  socket.drop(1000);
  socket.drop(1008, 'J19');
  await assert.rejects(p, { code: 'J19' });
  assert.equal(socket.sends, 0);
});

// Chromium + PartySocket 1.2.0 cloneEventBrowser(new Events.CloseEvent(...))
// constructs the library's event with ("close", innerEvent).
test('a browser-wrapped handshake error is recoverable before admission', async (t) => {
  const { socket, client } = lobby(t);
  const p = client.start();
  const inner = Object.assign(new Event('close'), { code: 1000, reason: '' });
  socket.dispatchEvent(Object.assign(new Event('close'), { code: 'close', reason: inner }));
  socket.open();
  await flush();
  assert.equal(socket.sends, 1);
  socket.drop();
  await assert.rejects(p, { code: 'N02' });
  assert.equal(socket.sends, 1);
});

test('a close with a reason is never retried as a waking gateway', async (t) => {
  const { socket, client } = lobby(t);
  const p = client.start();
  socket.drop(1000, 'shutdown');
  await assert.rejects(p, { code: 'N01' });
  assert.equal(socket.sends, 0);
});
