import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test, { type TestContext } from 'node:test';
import ts from 'typescript';
import { analyticsEndpoint, count, openForBucket } from '../apps/server/src/analytics';
import { newSeat } from '../apps/server/src/seat';
import { seoPlugin } from '../apps/web/seo';
import { standalone } from '../deploy/railway/build.mjs';
import { FakeSocket, roomWith } from './helpers/fake-room';
import { loadRuntime } from './helpers/runtime';

const SITE = 'https://watchsesh.com';
const HOUR = 60 * 60_000;
const read = (path: string) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

/** WatchSesh.com with counting on: what it wrote, and which visitors the limiter saw. */
function hosted({ allow = async () => true, write = (): void => {} } = {}) {
  const points: unknown[] = [];
  const limited: string[] = [];
  const env = {
    HOSTED_ANALYTICS: 'watchsesh.com',
    PRODUCT_ANALYTICS: {
      writeDataPoint(point: unknown) {
        write();
        points.push(point);
      },
    },
    CONNECTION_LIMITER: {
      limit: async ({ key }: { key: string }) => {
        limited.push(key);
        return { success: await allow() };
      },
    },
  };
  return { env, points, limited };
}
const fail = () => {
  throw new Error('unavailable');
};
const point = (event: string, openFor?: string) => ({
  indexes: [event],
  blobs: openFor ? [event, openFor] : [event],
  doubles: [1],
});
const report = (
  env: object,
  event: string,
  headers: Record<string, string> = {},
  site = SITE,
  method = 'POST',
) =>
  analyticsEndpoint(
    new Request(site + '/api/analytics/' + event, {
      method,
      headers: { Origin: site, ...headers },
    }),
    env as never,
    '192.0.2.1',
  );
const OPT_OUTS = [{ DNT: '1' }, { 'Sec-GPC': '1' }, { 'X-WatchSesh-Opt-Out': '1' }];

test('a page report stores the event name and nothing about the visitor', async () => {
  const { env, points, limited } = hosted();
  for (const event of ['demo-controls', 'demo-chat', 'room-joined'])
    assert.equal((await report(env, event, { DNT: '0', Cookie: 'a=b' }))?.status, 204);
  assert.deepEqual(
    points,
    ['demo-controls', 'demo-chat', 'room-joined'].map((e) => point(e)),
  );
  assert.deepEqual(new Set(limited), new Set(['analytics:192.0.2.1']));
});

test('opted-out reports are accepted but never counted', async () => {
  const { env, points, limited } = hosted();
  for (const headers of OPT_OUTS)
    assert.equal((await report(env, 'demo-chat', headers))?.status, 204);
  assert.deepEqual([points, limited], [[], []]);
});

test('without the flag, the dataset or the exact hostname, the route does not exist', async () => {
  const { env, points, limited } = hosted();
  const { HOSTED_ANALYTICS: _, ...noFlag } = env;
  const { PRODUCT_ANALYTICS: __, ...noDataset } = env;
  assert.equal(await report(noFlag, 'demo-chat'), null);
  assert.equal(await report(noDataset, 'demo-chat'), null);
  for (const site of [
    'https://watchsesh-community.example.workers.dev',
    'https://site.up.railway.app',
    'https://www.watchsesh.com',
  ])
    assert.equal(await report(env, 'demo-chat', {}, site), null);
  count(noFlag as never, 'room-created');
  count(noDataset as never, 'room-created');
  assert.deepEqual([points, limited], [[], []]);
});

test('only listed events from the site itself are counted', async () => {
  const { env, points } = hosted();
  // Rooms are counted by the server, so a page can't report them.
  for (const event of ['room-created', 'room-closed', 'anything', 'demo-chat/x', ''])
    assert.equal(await report(env, event), null);
  assert.equal((await report(env, 'demo-chat', { Origin: 'https://other.example' }))?.status, 403);
  assert.equal((await report(env, 'demo-chat', {}, SITE, 'GET'))?.status, 405);
  assert.deepEqual(points, []);
});

test('rate limiting and failures drop the count, never the answer', async () => {
  for (const site of [
    hosted({ allow: async () => false }),
    hosted({ allow: async () => fail() }),
    hosted({ write: fail }),
  ]) {
    assert.equal((await report(site.env, 'demo-chat'))?.status, 204);
    assert.deepEqual(site.points, []);
  }
});

test('room lengths fall into four broad ranges', () => {
  assert.deepEqual(
    [0, HOUR - 1, HOUR, 3 * HOUR - 1, 3 * HOUR, 6 * HOUR - 1, 6 * HOUR, 13 * HOUR].map(
      openForBucket,
    ),
    ['under-1h', 'under-1h', '1h-3h', '1h-3h', '3h-6h', '3h-6h', 'over-6h', 'over-6h'],
  );
});

test('a new room may be counted only on WatchSesh.com for a host who has not opted out', async () => {
  const issued: unknown[] = [];
  const { accessEndpoint } = loadRuntime<typeof import('../apps/server/src/access-http')>(
    new URL('../apps/server/src/access-http.ts', import.meta.url),
    {
      './service-access': {
        adminMatches: async () => true,
        accessControl: () => ({
          issueRoomGrant: async (counted: unknown) => {
            issued.push(counted);
            return { code: 'QA234DEFGH', proof: 'proof' };
          },
        }),
      },
    },
  );
  const create = async (env: object, headers: Record<string, string> = {}, site = SITE) => {
    const response = await accessEndpoint(
      new Request(site + '/api/admin/access', {
        method: 'POST',
        headers: { Origin: site, 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ do: 'createRoom' }),
      }),
      env as never,
    );
    assert.equal(response?.status, 200);
    return issued.pop();
  };
  const { env } = hosted();
  assert.equal(await create(env), true);
  for (const headers of OPT_OUTS) assert.equal(await create(env, headers), false);
  assert.equal(await create({}), false);
  assert.equal(await create(env, {}, 'https://site.up.railway.app'), false);
});

/** Creates a room over the socket, lets it run and closes it as its alarm would. */
async function liveRoom(t: TestContext, env: object, grant: string | null) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  // Not in today's shape, so the room object starts empty.
  const stored = new Map<string, unknown>([['sesh', {}]]);
  const { server, sockets, settleAccess } = await roomWith(
    { now: async () => ({ mode: 'private', callsEnabled: false }), grant },
    stored,
    env as Record<string, unknown>,
  );
  const host = new FakeSocket(newSeat(Date.now()), 'host');
  sockets.push(host);
  const args = {
    name: 'Private Name',
    service: 'netflix',
    mediaId: '81234567',
    title: 'Private Title',
    pos: 0,
    playing: false,
    control: 'everyone',
    proof: crypto.randomUUID(),
  };
  await server.onMessage(host as never, JSON.stringify({ id: 1, op: 'create', args }));
  assert.equal(host.sent.at(-1)?.['ok'], true);
  await settleAccess();
  t.mock.timers.setTime(Date.now() + 13 * HOUR);
  await server.onAlarm();
  assert.equal(host.closed, 'J08', 'the room closed');
  assert.ok(!stored.has('counted'), 'the mark is deleted with the room');
}

test('a counted room stores its creation and one broad range, with no room details', async (t) => {
  const { env, points } = hosted();
  await liveRoom(t, env, 'counted');
  assert.deepEqual(points, [point('room-created'), point('room-closed', 'over-6h')]);
});

test('an opted-out host leaves no trace of the room', async (t) => {
  const { env, points } = hosted();
  await liveRoom(t, env, null);
  assert.deepEqual(points, []);
});

test('a self-hosted room counts nothing, even if its grant were marked', async (t) => {
  const { env, points } = hosted();
  await liveRoom(t, { ...env, HOSTED_ANALYTICS: undefined }, 'counted');
  assert.deepEqual(points, []);
});

test('rooms work the same while counting fails', async (t) => {
  const { env, points } = hosted({ write: fail });
  await liveRoom(t, env, 'counted');
  assert.deepEqual(points, []);
});

type Page = typeof import('../apps/web/src/hosted-analytics');
function page(t: TestContext, build: boolean, origin: string, browser: object, fails = false) {
  const requests: [string, RequestInit][] = [];
  const globals = {
    __HOSTED_ANALYTICS__: build,
    location: { origin },
    navigator: browser,
    fetch: (url: string, init: RequestInit) => {
      requests.push([url, init]);
      if (fails) throw new Error('blocked');
      return Promise.reject(new Error('offline'));
    },
  };
  for (const [name, value] of Object.entries(globals)) {
    const before = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true });
    t.after(() => {
      if (before) Object.defineProperty(globalThis, name, before);
      else Reflect.deleteProperty(globalThis, name);
    });
  }
  const source = new URL('../apps/web/src/hosted-analytics.ts', import.meta.url);
  return { ...loadRuntime<Page>(source, {}), requests };
}

test('a page reports each event once, without credentials or details', (t) => {
  const { countOnce, optOutHeaders, requests } = page(t, true, SITE, {});
  for (const event of ['demo-chat', 'demo-chat', 'room-joined', 'demo-chat'] as const)
    countOnce(event);
  assert.deepEqual(
    requests.map(([url]) => url),
    ['/api/analytics/demo-chat', '/api/analytics/room-joined'],
  );
  for (const [, init] of requests) {
    assert.equal(init.credentials, 'omit');
    assert.equal(init.body, undefined);
  }
  assert.deepEqual(optOutHeaders(), {});
});

for (const browser of [{ globalPrivacyControl: true }, { doNotTrack: '1' }, { doNotTrack: 'yes' }])
  test('a page sends nothing with ' + JSON.stringify(browser), (t) => {
    const { countOnce, optOutHeaders, requests } = page(t, true, SITE, browser);
    countOnce('demo-chat');
    countOnce('room-joined');
    assert.deepEqual(requests, []);
    assert.deepEqual(optOutHeaders(), { 'X-WatchSesh-Opt-Out': '1' });
  });

test('other builds and other addresses send nothing, and a blocked request is harmless', (t) => {
  for (const [build, origin] of [
    [false, SITE],
    [false, 'https://site.up.railway.app'],
    [true, 'https://site.example'],
  ] as const) {
    const { countOnce, requests } = page(t, build, origin, {});
    countOnce('demo-chat');
    assert.deepEqual(requests, []);
  }
  const blocked = page(t, true, SITE, {}, true);
  assert.doesNotThrow(() => blocked.countOnce('demo-chat'));
  assert.equal(blocked.requests.length, 1);
});

test('counting is off in the source, and no self-hosted configuration mentions it', () => {
  // Turning this on publishes the disclosure and starts counting: review both first.
  assert.deepEqual(JSON.parse(read('scripts/hosted-analytics.json')), { enabled: false });
  const { config } = ts.parseConfigFileTextToJson('wrangler.jsonc', read('wrangler.jsonc'));
  assert.deepEqual(config.observability, { enabled: false });
  for (const text of [
    JSON.stringify(config),
    JSON.stringify(standalone(config)),
    read('scripts/setup/cloudflare.mjs'),
    read('deploy/railway/worker-entry.mjs'),
  ])
    assert.doesNotMatch(text, /HOSTED_ANALYTICS|PRODUCT_ANALYTICS|analytics_engine/i);
});

test('only a counting WatchSesh.com build shows the disclosure', async () => {
  const markup = read('apps/web/index.html');
  const build = async (...args: Parameters<typeof seoPlugin>) => {
    const transform = seoPlugin(...args).transformIndexHtml;
    assert.ok(typeof transform === 'function');
    return String(
      await transform.call({} as never, markup, { path: '/index.html', filename: 'index.html' }),
    );
  };
  const on = await build(SITE, '', false, '', true);
  assert.match(on, /Counts on WatchSesh\.com/);
  assert.match(on, /Global Privacy Control or Do Not Track/);
  assert.match(on, /for three months/);
  assert.doesNotMatch(on, /sends no visitor analytics/);
  for (const off of [
    await build(SITE),
    await build(''),
    await build('', '', false, 'a1b2c3d'),
    await build(SITE, '', true),
  ]) {
    assert.doesNotMatch(off, /Counts on WatchSesh\.com|Analytics Engine/);
    assert.match(off, /sends no visitor analytics/);
  }
  for (const built of [on, await build(SITE)]) assert.doesNotMatch(built, /data-(no-)?analytics/);
  assert.throws(() => seoPlugin('https://site.example', '', false, '', true));
  assert.throws(() => seoPlugin(SITE, '', true, '', true));
  assert.throws(() => seoPlugin('', '', false, 'a1b2c3d', true));
});

test('the policy lists every event and range the server can store', () => {
  const policy = read('PRIVACY.md');
  for (const name of [
    'demo-controls',
    'demo-chat',
    'room-created',
    'room-joined',
    'room-closed',
    'under-1h',
    '1h-3h',
    '3h-6h',
    'over-6h',
  ])
    assert.ok(policy.includes('`' + name + '`'), name);
});
