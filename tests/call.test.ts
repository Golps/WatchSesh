import assert from 'node:assert/strict';
import test from 'node:test';
import {
  callError,
  forwardToRealtime,
  parseCallRequest,
  withLayerFallback,
  type CallEnv,
} from '../apps/server/src/call';

test('the provider endpoint preserves its own responses and ordinary room errors', async () => {
  const stopped = callError(503, 'C12');
  assert.equal(stopped.status, 503);
  assert.deepEqual(await stopped.json(), {
    errorCode: 'C12',
    errorDescription: 'Calls are paused right now.',
  });
  const denied = callError(503, 'J19');
  assert.deepEqual(await denied.json(), {
    errorCode: 'J19',
    errorDescription: 'WatchSesh is taking a break.',
  });
});

// Transactions serialize like DO storage; upstream fetch deliberately yields.
function memoryStorage() {
  const saved = new Map<string, unknown>();
  let queue = Promise.resolve();
  const storage = {
    get: async (key: string) => saved.get(key),
    put: async (key: string | Record<string, unknown>, value?: unknown) => {
      if (typeof key === 'string') saved.set(key, value);
      else for (const [k, v] of Object.entries(key)) saved.set(k, v);
    },
    transaction<T>(fn: (txn: DurableObjectStorage) => Promise<T>): Promise<T> {
      const result = queue.then(() => fn(storage as unknown as DurableObjectStorage));
      queue = result.then(
        () => undefined,
        () => undefined,
      );
      return result;
    },
  };
  return { saved, storage: storage as unknown as DurableObjectStorage };
}
const prefix = '/parties/rooms/ABCD2345EF/call';
const enabled: CallEnv = {
  REALTIME_SFU_APP_ID: 'test-app',
  REALTIME_SFU_APP_TOKEN: 'test-token',
};
function createSession(storage: DurableObjectStorage, env = enabled) {
  return forwardToRealtime(
    new Request(`https://test.invalid${prefix}/sessions/new`, { method: 'POST' }),
    { kind: 'sfu', sessionId: null, createsSession: true, opensMedia: true },
    'member',
    prefix,
    env,
    storage,
    60,
    () => [],
    () => true,
    async () => undefined,
  );
}

test('parallel requests reserve the 20-session limit before upstream I/O', async (t) => {
  const { storage, saved } = memoryStorage();
  let requests = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    const sessionId = `session-${++requests}`;
    await new Promise((resolve) => setTimeout(resolve, 10));
    return Response.json({ sessionId });
  });
  const responses = await Promise.all(Array.from({ length: 25 }, () => createSession(storage)));
  assert.equal(responses.filter((r) => r.ok).length, 20);
  assert.equal(responses.filter((r) => r.status === 429).length, 5);
  assert.equal(requests, 20);
  assert.equal(saved.get('call-session-count:member'), 20);
  assert.equal(saved.get('call-session:session-20'), 'member');
});

test('ambiguous upstream failure still consumes its reserved session attempt', async (t) => {
  const { storage, saved } = memoryStorage();
  t.mock.method(globalThis, 'fetch', async () => {
    throw new Error('connection lost');
  });
  assert.equal((await createSession(storage)).status, 502);
  assert.equal(saved.get('call-session-count:member'), 1);
});

function sfuPull(path: string, tracks: unknown[]): Request {
  return new Request(
    `https://watchsesh.example/parties/rooms/ABCD2345EF/call/sessions/s1/${path}`,
    {
      method: 'POST',
      body: JSON.stringify({ tracks }),
    },
  );
}

test('the SFU proxy lets simulcast pulls fall back to a smaller layer', async () => {
  const video = {
    location: 'remote',
    sessionId: 'p',
    trackName: 'v',
    simulcast: { preferredRid: 'b' },
  };
  const audio = { location: 'remote', sessionId: 'p', trackName: 'a' };
  const rewritten = await withLayerFallback(sfuPull('tracks/new', [video, audio]));
  const body = await rewritten.json();
  assert.deepEqual(body.tracks[0].simulcast, {
    preferredRid: 'b',
    priorityOrdering: 'asciibetical',
    ridNotAvailable: 'asciibetical',
  });
  assert.deepEqual(body.tracks[1], audio);
  assert.equal(rewritten.headers.get('Content-Length'), String(JSON.stringify(body).length));
  const audioOnly = sfuPull('tracks/new', [audio]);
  assert.equal(await withLayerFallback(audioOnly), audioOnly);
});

test('remote pulls and layer updates stay within the current room; publishing and cleanup still work', async (t) => {
  const { storage, saved } = memoryStorage();
  saved.set('call-session:receiver', 'member');
  const source = { sessionId: 'publisher', trackName: 'voice' };
  let calls = [
    { audio: source, video: { sessionId: 'publisher', trackName: 'camera' }, muted: false },
  ];
  const forwarded: unknown[] = [];
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    forwarded.push(await new Response(init?.body).json());
    return Response.json({ tracks: [] });
  });
  async function send(path: string, method: string, body: unknown) {
    const text = JSON.stringify(body);
    const request = new Request(`https://test.invalid${prefix}/sessions/receiver/${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': String(Buffer.byteLength(text)),
      },
      body: text,
    });
    const call = await parseCallRequest(request, prefix);
    assert.ok(!(call instanceof Response) && call.kind === 'sfu');
    return forwardToRealtime(
      request,
      call,
      'member',
      prefix,
      enabled,
      storage,
      60,
      () => calls,
      () => true,
      async () => undefined,
    );
  }
  const remote = { location: 'remote', ...source };
  assert.equal((await send('tracks/new', 'POST', { tracks: [remote] })).status, 200);
  assert.equal(
    (
      await send('tracks/new', 'POST', {
        tracks: [{ location: 'local', trackName: 'own-voice', mid: '0' }],
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await send('tracks/update', 'PUT', {
        tracks: [
          {
            location: 'remote',
            sessionId: 'publisher',
            trackName: 'camera',
            mid: '1',
            simulcast: { preferredRid: 'b' },
          },
        ],
      })
    ).status,
    200,
  );
  assert.equal(
    (forwarded[2] as { tracks: { simulcast: { priorityOrdering: string } }[] }).tracks[0].simulcast
      .priorityOrdering,
    'asciibetical',
  );
  const original = calls;
  // A full room with everyone publishing supports both a new client's
  // selected cameras and a reconnecting older client's all-track pull.
  calls = Array.from({ length: 9 }, (_, index) => ({
    audio: { sessionId: `peer-${index}`, trackName: 'voice' },
    video: { sessionId: `peer-${index}`, trackName: 'camera' },
    muted: false,
  }));
  const voices = calls.map(({ audio }) => ({ ...audio, location: 'remote' }));
  const cameras = calls.map(({ video }) => ({
    ...video,
    location: 'remote',
    simulcast: { preferredRid: 'b' },
  }));
  for (const page of [cameras.slice(3, 7), cameras]) {
    const tracks = [...voices, ...page];
    assert.equal((await send('tracks/new', 'POST', { tracks })).status, 200);
    const batch = forwarded.at(-1) as { tracks: unknown[] };
    assert.equal(batch.tracks.length, tracks.length);
  }
  calls = original;
  const accepted = forwarded.length;
  for (const track of [
    { ...remote, sessionId: 'another-room' },
    { ...remote, trackName: 'unadvertised' },
    { location: 'remote', trackName: 'voice' },
    { location: 'local', sessionId: 'another-room', trackName: 'voice' },
  ]) {
    for (const [path, method] of [
      ['tracks/new', 'POST'],
      ['tracks/update', 'PUT'],
    ]) {
      assert.equal((await send(path, method, { tracks: [track] })).status, 403);
    }
  }
  // Validate every item, including a disallowed source after an allowed one.
  assert.equal(
    (await send('tracks/new', 'POST', { tracks: [remote, { ...remote, sessionId: 'outside' }] }))
      .status,
    403,
  );
  for (const tracks of [[], [null], [{}], [{ ...remote, location: 'unknown' }]]) {
    assert.equal((await send('tracks/new', 'POST', { tracks })).status, 400);
  }
  calls = [];
  assert.equal((await send('tracks/new', 'POST', { tracks: [remote] })).status, 403);
  assert.equal(forwarded.length, accepted);
  assert.equal(
    (await send('tracks/close', 'PUT', { tracks: [{ mid: '1' }], force: true })).status,
    200,
  );
  assert.equal(
    (await send('renegotiate', 'PUT', { sessionDescription: { type: 'answer', sdp: 'test' } }))
      .status,
    200,
  );
});

test('the call proxy rejects unsupported routes and methods', async () => {
  for (const [path, method, status] of [
    ['/sessions/new', 'GET', 405],
    ['/generate-ice-servers', 'POST', 405],
    ['/sessions/s1/tracks/new', 'PUT', 405],
    ['/sessions/s1/tracks/update', 'POST', 405],
    ['/sessions/s1/unknown', 'POST', 404],
    ['/sessions/s1/tracks/new/extra', 'POST', 404],
  ] as const) {
    const result = await parseCallRequest(
      new Request(`https://test.invalid${prefix}${path}`, { method }),
      prefix,
    );
    assert.ok(result instanceof Response);
    assert.equal(result.status, status);
  }
});

test('an SFU allocation completing after removal is retired and never returned to the caller', async (t) => {
  const { storage } = memoryStorage();
  let active = true;
  const retired: string[] = [];
  let entered!: () => void;
  const started = new Promise<void>((resolve) => (entered = resolve));
  let finish!: (value: Response) => void;
  t.mock.method(globalThis, 'fetch', async () => {
    entered();
    return new Promise<Response>((resolve) => (finish = resolve));
  });
  const pending = forwardToRealtime(
    new Request(`https://test.invalid${prefix}/sessions/new`, { method: 'POST' }),
    { kind: 'sfu', sessionId: null, createsSession: true, opensMedia: true },
    'member',
    prefix,
    enabled,
    storage,
    60,
    () => [],
    () => active,
    async (id) => {
      retired.push(id);
    },
  );
  await started;
  active = false;
  finish(Response.json({ sessionId: 'late-allocation' }));
  assert.equal((await pending).status, 401);
  assert.deepEqual(retired, ['late-allocation']);
});
