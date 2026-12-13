import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { setImmediate } from 'node:timers/promises';
import { hosted } from '../scripts/installer/hosted.mjs';
import { session } from '../scripts/installer/session.mjs';
import { config, fixture, release } from './installer-fixture.mjs';

const origin = 'https://setup.watchsesh.test:8443';
const sandbox = { ...config, hostedOrigin: origin };

function service(t) {
  const { send, state, writes } = fixture();
  state.address = 'cinema';
  const app = hosted(sandbox, release, send, async () => {});
  t.after(() => app.close());
  async function visit(cookie = '', fields?, url = '/', headers = {}, encrypted = true) {
    const req = Object.assign(
      Readable.from(fields ? [new URLSearchParams(fields).toString()] : []),
      {
        url,
        method: fields ? 'POST' : 'GET',
        socket: { encrypted },
        headers: {
          host: new URL(origin).host,
          origin: url === '/callback' ? 'https://dash.cloudflare.com' : origin,
          cookie,
          'content-type': 'application/x-www-form-urlencoded',
          ...headers,
        },
      },
    );
    const result = { status: 0, headers: {}, text: '', cookie: '', ticket: '' };
    await app.request(req, {
      writeHead(status, data) {
        result.status = status;
        result.headers = data;
        result.cookie = data['Set-Cookie']?.split(';')[0] ?? cookie;
      },
      end(body) {
        result.text = String(body);
        result.ticket = result.text.match(/name="ticket" value="([a-f0-9]{64})"/)?.[1] ?? '';
      },
    });
    assert.equal(result.headers['Cache-Control'], 'no-store');
    assert.ok(!result.text.includes(state.grant));
    return result;
  }
  return { app, visit, state, writes };
}

async function consent(flow) {
  const q = new URL(flow.start()).searchParams;
  assert.equal(q.get('redirect_uri'), origin + '/callback');
  assert.equal(q.get('scope'), 'workers-scripts.admin');
  assert.ok(flow.callback(new URLSearchParams({ code: 'test', state: q.get('state') })));
  await flow.settled();
}

test('hosted mode rejects unpinned or insecure callbacks and non-private clients', () => {
  for (const hostedOrigin of [
    undefined,
    'https://localhost',
    'https://127.0.0.1',
    'https://one.localhost',
    'http://preview.test',
    'https://preview.test/',
    'https://preview.test/callback',
    'https://example.test?site=1',
    'https://a@example.test',
  ]) {
    assert.throws(() => hosted({ ...sandbox, hostedOrigin }, release));
  }
  for (const bad of [
    { visibility: 'public' },
    { environment: 'production' },
    { httpLoopback: true },
    { accountName: '' },
  ])
    assert.throws(() => hosted({ ...sandbox, ...bad }, release));
});

test('hosted sessions bind the browser, exact callback and one-use forms independently', async (t) => {
  const { visit, state, writes } = service(t);
  assert.equal((await visit('', undefined, '/', {}, false)).status, 400);
  assert.equal((await visit('', undefined, '/', { host: 'other.test' })).status, 400);
  const a = await visit(),
    b = await visit();
  assert.ok(a.ticket && b.ticket && a.ticket !== b.ticket && a.cookie !== b.cookie);
  assert.match(
    a.headers['Set-Cookie'],
    /^__Host-setup=[a-f0-9]{64}; Path=\/; Secure; HttpOnly; SameSite=None/,
  );
  assert.equal((await visit(b.cookie, { ticket: a.ticket, action: 'start' })).status, 400);
  const action = { action: 'start', ticket: a.ticket };
  assert.equal((await visit(a.cookie, action, '/', { origin: 'null' })).status, 400);
  const start = await visit(a.cookie, action);
  assert.equal(start.status, 303);
  const url = new URL(start.headers.Location);
  assert.equal(url.origin, 'https://dash.cloudflare.com');
  assert.equal(url.searchParams.get('redirect_uri'), origin + '/callback');
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.equal((await visit(a.cookie, action)).status, 400);
  const post = { state: url.searchParams.get('state'), code: 'fixture' };
  assert.equal((await visit(b.cookie, post, '/callback')).status, 400);
  assert.equal((await visit(a.cookie, post, '/callback', { origin: 'null' })).status, 400);
  assert.equal((await visit(a.cookie, post, '/callback?code=fixture')).status, 400);
  assert.equal(state.requests.length, 0);
  assert.equal((await visit(a.cookie, post, '/callback')).status, 303);
  assert.equal((await visit(a.cookie, post, '/callback')).status, 400);
  await setImmediate();
  const review = await visit(a.cookie);
  assert.match(review.text, /Where will you host/);
  assert.equal((await visit(a.cookie, { ticket: review.ticket, action: 'choose' })).status, 303);
  const save = await visit(a.cookie);
  assert.match(save.text, /Save your password/);
  assert.doesNotMatch((await visit(b.cookie)).text, /Save your password|<code>/);
  assert.equal(
    (await visit(a.cookie, { action: 'install', saved: 'on', ticket: review.ticket })).status,
    400,
  );
  assert.equal((await visit(a.cookie, { action: 'install', ticket: save.ticket })).status, 400);
  const again = await visit(a.cookie);
  assert.equal((await visit(a.cookie, { action: 'cancel', ticket: again.ticket })).status, 303);
  assert.equal(
    (await visit(a.cookie, { action: 'install', ticket: again.ticket, saved: 'on' })).status,
    400,
  );
  assert.doesNotMatch((await visit(a.cookie)).text, /<code>/);
  assert.equal(state.requests.at(-1).path, '/oauth2/revoke');
  assert.equal(writes().length, 0);
});

test('a stale browser receives cleanup instructions, with no implicit new session', async (t) => {
  const { visit } = service(t);
  const stale = await visit('__Host-setup=' + 'a'.repeat(64));
  assert.equal(stale.status, 410);
  assert.match(stale.headers['Set-Cookie'], /Max-Age=0/);
  assert.match(stale.text, /Connected Applications/);
  assert.match(stale.text, /Workers &amp; Pages/);
  assert.doesNotMatch(stale.text, /http-equiv="refresh"|action.*start|Sign in to Cloudflare/);
  assert.equal((await visit(stale.cookie, { action: 'start' })).status, 400);
});

test('a bounded set of browser sessions expires and the pending grant is revoked', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() });
  const { state, writes, visit } = service(t);
  const first = await visit();
  const auth = await visit(first.cookie, { action: 'start', ticket: first.ticket });
  await visit(
    first.cookie,
    { code: 'test', state: new URL(auth.headers.Location).searchParams.get('state') },
    '/callback',
  );
  await setImmediate();
  assert.match((await visit(first.cookie)).text, /Where will you host/);
  for (let i = 1; i < 8; i++) assert.equal((await visit()).status, 200);
  assert.equal((await visit()).status, 503);
  t.mock.timers.tick(15 * 60000 + 1);
  await setImmediate();
  assert.equal((await visit(first.cookie)).status, 410);
  assert.equal((await visit()).status, 200);
  assert.equal(state.requests.filter((r) => r.path === '/oauth2/revoke').length, 1);
  assert.equal(writes().length, 0);
});

test('hosted consent requires a single matching account and an existing workers.dev address', async () => {
  const only = { id: config.account, name: config.accountName };
  for (const body of [
    { result: [] },
    { result: [only] },
    { result: [only], result_info: { page: 1, count: 1, total_count: 2 } },
    { result: [only, only], result_info: { page: 1, count: 2, total_count: 2 } },
    { result: [{ ...only, name: 'Wrong' }], result_info: { page: 1, count: 1, total_count: 1 } },
    {
      result: [{ ...only, id: 'd'.repeat(32) }],
      result_info: { page: 1, count: 1, total_count: 1 },
    },
    null,
  ]) {
    const { send, state, writes } = fixture();
    if (body)
      state.intercept = (r) =>
        r.path.startsWith('/client/v4/accounts?')
          ? Response.json({ success: true, ...body })
          : undefined;
    const flow = session(sandbox, release, send, async () => {});
    await consent(flow);
    assert.equal(flow.view().stage, 'blocked');
    if (body) assert.ok(!state.requests.some((r) => r.path.includes('/workers/')));
    assert.equal(writes().length, 0);
    assert.equal(state.requests.at(-1).path, '/oauth2/revoke');
  }
});

test('a new Workers user gets a scoped dashboard link and a fresh read-only recheck', async () => {
  const { state, send, writes } = fixture();
  const flow = session(sandbox, release, send, async () => {});
  await consent(flow);
  assert.equal(
    flow.view().addressSetup,
    'https://dash.cloudflare.com/' + config.account + '/workers/onboarding',
  );
  assert.equal(state.requests.at(-1).path, '/oauth2/revoke');
  assert.equal(flow.proceed(), false);
  assert.equal(writes().length, 0);
  const previous = state.requests.length;
  state.address = 'cinema';
  await consent(flow);
  assert.equal(flow.view().addressSetup, undefined);
  assert.equal(flow.view().stage, 'confirm');
  assert.ok(state.requests.slice(previous).some((r) => r.path.startsWith('/client/v4/accounts?')));
  assert.equal(writes().length, 0);
  await flow.cancel();
});

test('missing or stale first-room pages and health failures prevent a receipt without more writes', async () => {
  for (const path of ['/api/health', '/install', '/join', '/owner']) {
    const { state, send, writes } = fixture();
    state.address = 'cinema';
    state.intercept = (r) => (r.path === path ? new Response('<html>Old site</html>') : undefined);
    const flow = session(sandbox, release, send, async () => {});
    await consent(flow);
    flow.choose('cinema');
    flow.proceed();
    await flow.settled();
    assert.equal(flow.view().stage, 'checking', path);
    assert.equal(flow.view().url, undefined);
    const count = writes().length;
    state.intercept = undefined;
    flow.proceed();
    await flow.settled();
    assert.equal(flow.view().url, 'https://watchsesh.cinema.workers.dev/install#host');
    assert.equal(writes().length, count);
  }
});

test('a generic homepage with all the app sections is not proof of a working setup route', async () => {
  const { state, send, writes } = fixture();
  state.address = 'cinema';
  state.intercept = (r) =>
    r.path === '/install'
      ? new Response(
          '<body data-view="home"><section id="install" data-first-room="1" hidden></section><form id="owner-auth"></form><form id="room-form"></form></body>',
          { headers: { 'Content-Type': 'text/html' } },
        )
      : undefined;
  const flow = session(sandbox, release, send, async () => {});
  await consent(flow);
  flow.choose('cinema');
  flow.proceed();
  await flow.settled();
  assert.equal(flow.view().stage, 'checking');
  assert.equal(flow.view().url, undefined);
  const count = writes().length;
  state.intercept = undefined;
  flow.proceed();
  await flow.settled();
  assert.equal(flow.view().stage, 'ready');
  assert.equal(writes().length, count);
});

test('a missing reservation receipt never triggers another create while lookup is stale', async () => {
  const { state, flow, signIn, writes } = fixture();
  state.address = 'cinema';
  let pending;
  state.intercept = (r) => {
    if (r.path === '/workers/workers' && r.method === 'POST') {
      pending = { ...r.body, id: 'b'.repeat(32), deployed_on: null };
      throw new Error('no response');
    }
  };
  await signIn();
  flow.choose('cinema');
  flow.proceed();
  await flow.settled();
  assert.equal(flow.view().stage, 'retry');
  flow.proceed();
  await flow.settled();
  assert.equal(writes().length, 1);
  assert.equal(flow.view().stage, 'retry');
  state.worker = pending;
  flow.proceed();
  await flow.settled();
  assert.equal(flow.view().stage, 'ready');
  assert.equal(writes().filter((r) => r.path === '/workers/workers').length, 1);
  assert.equal(state.versions.length, 1);
});

test('no site link until each pinned archive is served, retries use public reads only', async () => {
  const { send, state, writes } = fixture();
  state.address = 'cinema';
  const flow = session(sandbox, release, send, async () => {});
  await consent(flow);
  assert.equal(flow.view().stage, 'confirm');
  assert.ok(flow.choose('cinema'));
  let wrong = 'chrome';
  state.intercept = (r) => (r.path.endsWith(wrong + '.zip') ? new Response('no') : undefined);
  for (const browser of ['chrome', 'firefox', 'safari']) {
    wrong = browser;
    assert.equal(flow.proceed(), true);
    await flow.settled();
    assert.equal(flow.view().stage, 'checking');
    assert.equal(flow.view().url, undefined);
  }
  const writesBefore = writes().length;
  state.intercept = undefined;
  flow.proceed();
  await flow.settled();
  assert.equal(flow.view().url, 'https://watchsesh.cinema.workers.dev/install#host');
  assert.equal(state.versions.length, 1);
  assert.equal(writes().length, writesBefore);
  assert.equal(writes().filter((r) => r.method === 'PUT').length, 0);
  assert.equal(state.requests.filter((r) => r.path === '/oauth2/revoke').length, 1);
  for (const r of state.requests.filter((request) => request.url.includes('.workers.dev/')))
    assert.equal(r.init.headers, undefined);
});

test('an explicit rate limit allows a reservation retry after new identity checks', async () => {
  const { state, flow, signIn, writes } = fixture();
  state.address = 'cinema';
  state.intercept = (r) =>
    r.path === '/workers/workers' && r.method === 'POST'
      ? Response.json({ success: false, errors: [{ code: 1015 }] }, { status: 429 })
      : undefined;
  await signIn();
  flow.choose('cinema');
  flow.proceed();
  await flow.settled();
  assert.equal(flow.view().stage, 'retry');
  state.intercept = undefined;
  flow.proceed();
  await flow.settled();
  assert.equal(flow.view().stage, 'ready');
  assert.equal(writes().filter((r) => r.path === '/workers/workers').length, 2);
  assert.equal(state.versions.length, 1);
});

test('two private sessions cannot both install into the same account', async () => {
  const { state, send, writes } = fixture();
  state.address = 'cinema';
  const a = session(sandbox, release, send, async () => {});
  const b = session(sandbox, release, send, async () => {});
  await Promise.all([consent(a), consent(b)]);
  assert.ok(a.choose('cinema') && b.choose('cinema'));
  assert.ok(a.view().password !== b.view().password);
  a.proceed();
  b.proceed();
  await Promise.all([a.settled(), b.settled()]);
  assert.deepEqual([a.view().stage, b.view().stage].toSorted(), ['blocked', 'ready']);
  assert.equal(writes().filter((r) => r.path.endsWith('?deploy=true')).length, 1);
  assert.equal(state.versions.length, 1);
  assert.equal(state.requests.filter((r) => r.path === '/oauth2/revoke').length, 2);
});
