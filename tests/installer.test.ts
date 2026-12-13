import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { config, fixture, release } from './installer-fixture.mjs';
import { session } from '../scripts/installer/session.mjs';
import { page } from '../scripts/installer/page.mjs';
import { Readable } from 'node:stream';
import { checked, handler } from '../scripts/installer/preview.mjs';
import { digest } from '../scripts/installer/release.mjs';

test('only the private sandbox and the pinned full release are eligible', () => {
  const bytes = JSON.stringify(release);
  assert.deepEqual(checked(bytes, digest(bytes), release.commit), release);
  assert.throws(() => checked(bytes + ' ', digest(bytes), release.commit));
  const other = JSON.stringify({ ...release, commit: 'main' });
  assert.throws(() => checked(other, digest(other), release.commit));
  assert.throws(() => checked(bytes, digest(bytes)));
  assert.throws(() => checked(bytes, digest(bytes), 'c'.repeat(40)));
  for (const change of [
    { version: '1.3.2' },
    { stamp: { ...release.stamp, commit: '0000000' } },
    { stamp: { ...release.stamp, origin: 'https://example.org' } },
  ]) {
    const altered = JSON.stringify({ ...release, ...change });
    assert.throws(() => checked(altered, digest(altered), release.commit));
  }
  for (const bad of [
    { visibility: 'public' },
    { environment: 'production' },
    { account: '' },
    { accountName: '' },
    { httpLoopback: 'true' },
  ]) {
    assert.throws(() => session({ ...config, ...bad }, release));
  }
});

test('denial, wrong state, replay and cancel do not reach Cloudflare writes', async () => {
  const { begin, flow, state, writes } = fixture();
  const first = begin();
  const denied = new URLSearchParams({ error: 'access_denied', state: 'wrong' });
  assert.equal(flow.callback(denied), false);
  denied.set('state', first.get('state'));
  assert.equal(flow.callback(denied), true);
  assert.equal(flow.callback(denied), false);
  assert.equal(flow.view().stage, 'denied');
  assert.doesNotMatch(page(flow.view()), /Connected Applications/);
  const second = begin();
  assert.notEqual(second.get('state'), first.get('state'));
  assert.notEqual(second.get('code_challenge'), first.get('code_challenge'));
  assert.equal(flow.callback(denied), false);
  await flow.cancel();
  assert.equal(flow.view().stage, 'cancelled');
  assert.equal(state.requests.length, 0);
  assert.equal(writes().length, 0);
});

test('fresh install uses PKCE, creates once and verifies the matching private site', async () => {
  const { signIn, state, flow, writes } = fixture();
  const query = await signIn();
  const token = state.requests[0].body;
  const challenge = createHash('sha256').update(token.get('code_verifier')).digest('base64url');
  assert.equal(query.get('code_challenge'), challenge);
  assert.equal(query.get('scope'), 'workers-scripts.admin');
  assert.equal(token.get('redirect_uri'), query.get('redirect_uri'));
  assert.equal(query.get('code_challenge_method'), 'S256');
  assert.equal(query.get('response_mode'), 'form_post');
  assert.equal(query.get('redirect_uri'), 'https://localhost:8789/callback');
  assert.equal(query.get('response_type'), 'code');
  assert.equal(query.has('code_verifier') || token.has('client_secret'), false);
  assert.equal(flow.view().stage, 'confirm');
  assert.match(page(flow.view()), /Kitchen &lt;club&gt;/);
  assert.equal(flow.choose('movie-club'), true);
  const { password } = flow.view();
  assert.ok(/^[a-f0-9]{64}$/.test(password));
  assert.equal(writes().length, 0);
  assert.equal(flow.proceed(), true);
  assert.equal(flow.proceed(), false);
  await flow.settled();
  assert.equal(flow.view().url, 'https://watchsesh.movie-club.workers.dev/install#host');
  assert.match(page(flow.view()), /Connected Applications/);
  assert.equal(flow.proceed(), false);
  assert.equal(flow.start(), undefined);
  assert.equal(flow.view().password, undefined);
  const operations = writes();
  assert.deepEqual(
    operations.map((r) => r.method),
    ['PUT', 'POST', 'POST', 'POST', 'POST'],
  );
  assert.equal(operations[1].body.subdomain.previews_enabled, false);
  assert.equal(operations[1].body.observability.enabled, false);
  assert.deepEqual(operations[2].body.manifest, release.assets);
  assert.ok(operations[3].init.headers.Authorization === 'Bearer ' + state.upload);
  const file = operations[3].body.get(release.assets['/index.html'].hash);
  assert.equal(file.type, 'text/html');
  assert.equal(await file.text(), 'aGk=');
  const version = operations[4].body;
  assert.ok(version.bindings.find((b) => b.type === 'secret_text').text === password);
  const limits = version.bindings.filter((b) => b.type === 'ratelimit');
  assert.equal(new Set(limits.map((b) => b.namespace_id)).size, 3);
  assert.deepEqual(
    limits.map((b) => b.simple.limit),
    [300, 20, 300],
  );
  assert.equal(version.bindings.length, 8);
  assert.equal(version.assets.jwt, 'complete');
  assert.deepEqual(version.assets.config.run_worker_first, [
    '/parties/*',
    '/api/*',
    '/downloads/*',
  ]);
  assert.equal(version.migrations.new_tag, 'v1');
  assert.deepEqual(version.migrations.new_sqlite_classes, [
    'SeshRoom',
    'ServiceAccess',
    'RealtimeBudget',
  ]);
  const headers = Buffer.from(version.modules[1].content_base64, 'base64').toString();
  assert.ok(headers.includes('wss://watchsesh.movie-club.workers.dev'));
  assert.equal(state.requests.filter((r) => r.path === '/oauth2/revoke').length, 1);
  for (const r of state.requests) {
    const sensitive = [
      state.grant,
      state.upload,
      password,
      token.get('code_verifier'),
      token.get('code'),
    ];
    assert.ok(!sensitive.some((v) => r.url.includes(v)));
    assert.equal(r.init.redirect, 'error');
    if (r.url.includes('workers.dev/')) assert.equal(r.init.headers, undefined);
  }
});

test('cancel after consent clears the password and revokes without creating a site', async () => {
  const { flow, signIn, state, writes } = fixture();
  await signIn();
  flow.choose('cinema');
  await flow.cancel();
  assert.equal(flow.view().password, undefined);
  assert.equal(flow.proceed(), false);
  assert.equal(writes().length, 0);
  assert.equal(state.requests.at(-1).path, '/oauth2/revoke');
  assert.match(page(flow.view()), /Connected Applications/);
});

test('existing site or an address added by someone else remains untouched', async () => {
  for (const collision of ['before', 'between', 'address']) {
    const { flow, state, signIn, writes } = fixture();
    if (collision === 'before') state.worker = { id: 'unrelated' };
    await signIn();
    if (collision !== 'before') {
      flow.choose('cinema');
      if (collision === 'between') state.worker = { id: 'unrelated' };
      state.address = collision === 'address' ? 'elsewhere' : 'cinema';
      flow.proceed();
      await flow.settled();
    }
    assert.equal(flow.view().stage, 'blocked');
    assert.equal(writes().length, 0);
    assert.equal(flow.view().url, undefined);
  }
});

test('an interrupted asset bucket retries only our empty Worker', async () => {
  const { flow, signIn, state, writes } = fixture();
  state.address = 'existing';
  state.intercept = (r) => {
    if (r.path.includes('base64=true')) return new Response(null, { status: 503 });
  };
  await signIn();
  assert.throws(() => flow.choose('other'));
  flow.choose('existing');
  flow.proceed();
  await flow.settled();
  assert.equal(flow.view().stage, 'retry');
  assert.equal(flow.view().url, undefined);
  state.intercept = undefined;
  flow.proceed();
  await flow.settled();
  assert.equal(flow.view().stage, 'ready');
  assert.equal(writes().filter((r) => r.method === 'PUT').length, 0);
  assert.equal(writes().filter((r) => r.path === '/workers/workers').length, 1);
  assert.equal(state.versions.length, 1);
});

test('lost deployment receipt and delayed startup never trigger a second deployment', async () => {
  const { flow, signIn, state, writes } = fixture();
  state.drop = true;
  state.site = 'wrong release';
  await signIn();
  flow.choose('movies');
  flow.proceed();
  await flow.settled();
  assert.equal(flow.view().stage, 'retry');
  const count = writes().length;
  flow.proceed();
  await flow.settled();
  assert.equal(flow.view().stage, 'checking');
  assert.equal(flow.view().url, undefined);
  state.site = 'ready';
  flow.proceed();
  await flow.settled();
  assert.equal(flow.view().stage, 'ready');
  assert.equal(writes().length, count);
  assert.equal(state.versions.length, 1);
});

test('a reserved Worker appearing at confirmation prevents even an address change', async () => {
  const { flow, signIn, state, writes } = fixture();
  await signIn();
  flow.choose('movies');
  state.worker = { id: 'other' };
  flow.proceed();
  await flow.settled();
  assert.equal(flow.view().stage, 'blocked');
  assert.equal(writes().length, 0);
});

test('a rejected upload and a lost reply have different retry rules', async () => {
  const { flow, signIn, state } = fixture();
  let rejected = false;
  state.intercept = (r) => {
    if (r.path.endsWith('?deploy=true') && !rejected) {
      rejected = true;
      return Response.json({ success: false, errors: [{ code: 1015 }] }, { status: 429 });
    }
  };
  await signIn();
  flow.choose('screening');
  flow.proceed();
  await flow.settled();
  assert.equal(flow.view().stage, 'retry');
  flow.proceed();
  await flow.settled();
  assert.equal(flow.view().stage, 'ready');
  assert.equal(state.versions.length, 1);
});

test('a failed revocation is visible without returning any grant or the password', async () => {
  const { flow, signIn, state } = fixture();
  state.intercept = (r) => {
    if (r.path === '/oauth2/revoke') throw new Error('No response');
  };
  await signIn();
  flow.choose('boxoffice');
  await flow.cancel();
  assert.equal(flow.view().warning, true);
  assert.ok(!page(flow.view()).includes(state.grant));
  assert.equal(flow.view().password, undefined);
});

test('cancelling in flight stops before deployment and reclaims temporary access', async () => {
  const { flow, signIn, state } = fixture();
  const waiting = Promise.withResolvers();
  state.intercept = async (r) => {
    if (!r.path.includes('base64=true')) return;
    waiting.resolve();
    await new Promise((resolve) => r.init.signal.addEventListener('abort', resolve));
    throw new Error('Aborted');
  };
  await signIn();
  flow.choose('club');
  assert.equal(flow.proceed(), true);
  await waiting.promise;
  await flow.cancel();
  await flow.settled();
  assert.equal(flow.view().stage, 'cancelled');
  assert.equal(flow.view().url, undefined);
  assert.equal(state.versions.length, 0);
  assert.equal(state.requests.filter((r) => r.path === '/oauth2/revoke').length, 1);
});

test('a lost address response only reconciles the original choice on retry', async () => {
  const { flow, signIn, state, writes } = fixture();
  await signIn();
  flow.choose('movies');
  state.intercept = (r) => {
    if (r.method === 'PUT') throw new Error('Lost response');
  };
  flow.proceed();
  await flow.settled();
  assert.equal(flow.view().stage, 'retry');
  flow.proceed();
  await flow.settled();
  assert.equal(writes().filter((r) => r.method === 'PUT').length, 1);
  assert.equal(writes().length, 1);
  assert.equal(flow.view().stage, 'retry');
  state.address = 'movies';
  state.intercept = undefined;
  flow.proceed();
  await flow.settled();
  assert.equal(flow.view().stage, 'ready');
  assert.equal(writes().filter((r) => r.method === 'PUT').length, 1);
});

test('an unavailable address lets the host pick another before reserving a Worker', async () => {
  const { flow, signIn, state } = fixture();
  state.intercept = (r) => {
    if (r.method === 'PUT' && r.body.subdomain === 'taken') {
      return Response.json({ success: false, errors: [{ code: 10031 }] }, { status: 400 });
    }
  };
  await signIn();
  flow.choose('taken');
  const old = flow.view().password;
  flow.proceed();
  await flow.settled();
  assert.equal(flow.view().stage, 'confirm');
  assert.match(page(flow.view()), /address is taken/);
  assert.equal(flow.view().password, undefined);
  flow.choose('available');
  assert.ok(old !== flow.view().password);
  flow.proceed();
  await flow.settled();
  assert.equal(flow.view().url, 'https://watchsesh.available.workers.dev/install#host');
});

test('an uncertain version stays read-only even while its history is empty', async () => {
  const { flow, signIn, state, writes } = fixture();
  state.intercept = (r) => {
    if (r.path.endsWith('?deploy=true')) throw new Error('Lost reply');
  };
  await signIn();
  flow.choose('premiere');
  flow.proceed();
  await flow.settled();
  const count = writes().length;
  flow.proceed();
  await flow.settled();
  assert.equal(flow.view().url, undefined);
  assert.equal(writes().length, count);
  assert.match(page(flow.view()), /Workers &amp; Pages/);
  await flow.cancel();
});

test('unexpected offline access is rejected before any account mutation', async () => {
  const { flow, signIn, state, writes } = fixture();
  state.intercept = (r) => {
    if (r.path !== '/oauth2/token') return;
    return Response.json({
      token_type: 'Bearer',
      access_token: state.grant,
      refresh_token: state.upload,
    });
  };
  await signIn();
  assert.equal(flow.view().stage, 'denied');
  assert.equal(writes().length, 0);
  assert.equal(state.requests.filter((r) => r.path === '/oauth2/revoke').length, 2);
});

test('only a native loopback form may return with an opaque origin', async () => {
  for (const http of [false, true]) {
    const { flow, begin, state, writes } = fixture(http);
    const preview = handler(flow);
    const origin = http ? 'http://127.0.0.1:8789' : 'https://localhost:8789';
    const query = begin();
    assert.equal(query.get('redirect_uri'), origin + '/callback');
    const valid = new URLSearchParams({ state: query.get('state'), error: 'access_denied' });
    const post = async (
      overrides = {},
      path = '/callback',
      fields = valid,
      remoteAddress = '127.0.0.1',
    ) => {
      const req = Object.assign(Readable.from([fields.toString()]), {
        url: path,
        method: 'POST',
        socket: { remoteAddress },
        headers: {
          host: new URL(origin).host,
          origin: 'null',
          'content-type': 'application/x-www-form-urlencoded',
          cookie: '__Host-setup=' + flow.id,
          'sec-fetch-site': 'cross-site',
          'sec-fetch-mode': 'navigate',
          'sec-fetch-dest': 'document',
          ...overrides,
        },
      });
      let status;
      await preview(req, {
        writeHead(code) {
          status = code;
        },
        end() {},
      });
      return status;
    };
    for (const headers of [
      { host: 'localhost:9000' },
      { cookie: '' },
      { origin: undefined },
      { origin: 'https://example.org' },
      { 'sec-fetch-mode': 'cors' },
      { 'sec-fetch-dest': 'iframe' },
      { 'sec-fetch-site': 'same-origin' },
      { 'content-type': 'text/html' },
    ])
      assert.equal(await post(headers), 400);
    assert.equal(await post({}, '/callback', valid, '::1'), 400);
    assert.equal(await post({}, '/', new URLSearchParams({ action: 'cancel' })), 400);
    const duplicate = new URLSearchParams(valid);
    duplicate.append('state', query.get('state'));
    assert.equal(await post({}, '/callback', duplicate), 400);
    assert.equal(await post({}, '/callback?state='), 400);
    assert.equal(flow.view().stage, 'waiting');
    if (!http) assert.equal(await post(), 400);
    assert.equal(await post(http ? {} : { origin: 'https://dash.cloudflare.com' }), 303);
    assert.equal(flow.view().stage, 'denied');
    assert.equal(await post({ origin: 'https://dash.cloudflare.com' }), 400);
    assert.equal(state.requests.length, 0);
    assert.equal(writes().length, 0);
  }
});

test('unexpected scopes are revoked before the first account lookup', async () => {
  for (const scope of [
    undefined,
    'workers-scripts.write',
    'workers-scripts.admin offline_access',
    'workers-scripts.admin account.write',
  ]) {
    const { flow, signIn, state, writes } = fixture();
    state.intercept = (r) =>
      r.path === '/oauth2/token'
        ? Response.json({ scope, access_token: state.grant, token_type: 'Bearer' })
        : undefined;
    await signIn();
    assert.equal(flow.view().stage, 'denied');
    assert.deepEqual(
      state.requests.map((r) => r.path),
      ['/oauth2/token', '/oauth2/revoke'],
    );
    assert.equal(writes().length, 0);
  }
});

test('the sandbox name and ID must both match before checking any Workers', async () => {
  for (const wrong of [{ id: 'c'.repeat(32) }, { name: 'Another group' }]) {
    const { flow, signIn, state, writes } = fixture(true);
    state.intercept = (r) =>
      r.path === ''
        ? Response.json({
            success: true,
            result: { id: config.account, name: config.accountName, ...wrong },
          })
        : undefined;
    const query = await signIn();
    assert.equal(query.get('redirect_uri'), 'http://127.0.0.1:8789/callback');
    assert.equal(state.requests[0].body.get('redirect_uri'), query.get('redirect_uri'));
    assert.equal(flow.view().stage, 'blocked');
    assert.deepEqual(
      state.requests.map((r) => r.path),
      ['/oauth2/token', '', '/oauth2/revoke'],
    );
    assert.equal(writes().length, 0);
    assert.equal(flow.proceed(), false);
  }
});

test('a rejected grant still warns the host if revocation fails', async () => {
  const { signIn, flow, state, writes } = fixture();
  state.intercept = (r) => {
    if (r.path === '/oauth2/token')
      return Response.json({
        token_type: 'Bearer',
        scope: 'workers-scripts.admin offline_access',
        access_token: state.grant,
        refresh_token: state.upload,
      });
    if (r.path === '/oauth2/revoke') return new Response(null, { status: 503 });
  };
  await signIn();
  assert.equal(flow.view().stage, 'denied');
  assert.equal(flow.view().warning, true);
  assert.match(page(flow.view()), /couldn’t verify token revocation/);
  assert.ok(!page(flow.view()).includes(state.grant) && !page(flow.view()).includes(state.upload));
  assert.equal(state.requests.filter((r) => r.path === '/oauth2/revoke').length, 2);
  assert.equal(writes().length, 0);
});

test(
  'a failed sign-in keeps the page refreshing until revocation settles',
  { timeout: 3000 },
  async () => {
    for (const failure of ['blocked', 'denied']) {
      const { flow, signIn, state, writes } = fixture();
      const started = Promise.withResolvers();
      const pending = Promise.withResolvers();
      state.intercept = (r) => {
        if (r.path === '')
          return failure === 'blocked'
            ? Response.json({ success: true, result: { id: config.account, name: 'Other' } })
            : new Response(null, { status: 503 });
        if (r.path === '/oauth2/revoke') {
          started.resolve();
          return pending.promise;
        }
      };
      const attempt = signIn();
      await started.promise;
      const during = flow.view();
      pending.resolve(new Response(null, { status: 503 }));
      await attempt;
      assert.equal(during.stage, 'stopping');
      assert.match(page(during), /http-equiv="refresh"/);
      assert.equal(flow.view().stage, failure);
      assert.match(page(flow.view()), /couldn’t verify token revocation/);
      assert.equal(writes().length, 0);
    }
  },
);

test(
  'cancel waits for a late grant and shows a delayed revocation failure',
  { timeout: 3000 },
  async () => {
    const { flow, signIn, state, writes } = fixture();
    const started = Promise.withResolvers();
    const pending = Promise.withResolvers();
    state.intercept = (r) => {
      if (r.path === '/oauth2/token') {
        started.resolve();
        return pending.promise;
      }
      if (r.path === '/oauth2/revoke') return new Response(null, { status: 503 });
    };
    const attempt = signIn();
    await started.promise;
    const stop = flow.cancel();
    await new Promise((resolve) => setImmediate(resolve));
    const during = flow.view();
    pending.resolve(
      Response.json({
        scope: 'workers-scripts.admin',
        token_type: 'Bearer',
        access_token: state.grant,
      }),
    );
    await stop;
    const finished = flow.view();
    await attempt;
    assert.equal(during.stage, 'stopping');
    assert.equal(finished.stage, 'cancelled');
    assert.equal(finished.warning, true);
    assert.equal(writes().length, 0);
    assert.deepEqual(
      state.requests.map((r) => r.path),
      ['/oauth2/token', '/oauth2/revoke'],
    );
  },
);
