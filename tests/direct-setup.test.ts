import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { config, fixture, release } from './setup-fixture.mjs';
import { withLogin, checkEnvironment } from '../scripts/setup/login.mjs';
import { Conflict, accounts } from '../scripts/setup/cloudflare.mjs';
import { journal } from '../scripts/setup/flow.mjs';
import { published } from '../scripts/setup.mjs';

const git = () =>
  'a'.repeat(40) + '\trefs/tags/v1.4.0\n' + release.commit + '\trefs/tags/v1.4.0^{}\n';
const send = async (url: string) => {
  const page = Number(new URL(url).searchParams.get('page'));
  return Response.json({
    success: true,
    result: [{ id: String(page).repeat(32), name: 'Account ' + page }],
    result_info: { page, count: 1, total_count: 2 },
  });
};

const link = 'https://watchsesh.mountain.workers.dev/install#host';
const workers = '/workers/workers';
const posted = (suffix: string) => (r: { path: string }) => r.path.endsWith(suffix);
const denial = (status: number) => Response.json({ success: false }, { status });
const notice = (msg: string) => msg.includes('logout');

test('require a published release matching the full tagged commit, including annotated tags', async () => {
  const data = {
    tag_name: 'v1.4.0',
    draft: false,
    prerelease: false,
    html_url: 'https://github.com/Golps/WatchSesh/releases/tag/v1.4.0',
  };
  assert.ok(await published(release.commit, async () => Response.json(data), git));
  for (const patch of [
    { draft: true },
    { prerelease: true },
    { tag_name: 'v1.3.2' },
    { html_url: 'https://example.org/' },
  ]) {
    assert.equal(
      await published(release.commit, async () => Response.json({ ...data, ...patch }), git),
      false,
    );
  }
  assert.equal(await published('a'.repeat(40), async () => Response.json(data), git), false);
  assert.equal(await published(release.commit, async () => denial(404), git), false);
  const f = fixture();
  await assert.rejects(f.run({ commit: 'a'.repeat(40) }), /Wrong release/);
  assert.equal(f.state.requests.length, 0);
});

test('Wrangler has its own ephemeral home, no keyring, token output or default session changes', async () => {
  for (const key of [
    'CF_API_KEY',
    'CLOUDFLARE_API_TOKEN',
    'CLOUDFLARE_ACCOUNT_ID',
    'WRANGLER_PROFILE',
    'CLOUDFLARE_API_BASE_URL',
    'NODE_OPTIONS',
    'NODE_TLS_REJECT_UNAUTHORIZED',
    'SERVICE_ADMIN_KEY',
  ]) {
    assert.throws(() => checkEnvironment({ [key]: 'override' }));
  }
  for (const mode of ['ok', 'denied', 'wrong type', 'malformed', 'logout failed', 'app error']) {
    const messages: string[] = [];
    const calls: string[] = [];
    let home = '';
    const run = (
      _file: string,
      argv: string[],
      options: { cwd: string; env: Record<string, string>; stdio: string | string[] },
    ) => {
      calls.push(argv[1]!);
      home ||= options.cwd;
      assert.equal(home, options.cwd);
      assert.notEqual(home, 'outside');
      assert.equal(options.env.HOME, home);
      assert.equal(options.env.USERPROFILE, home);
      assert.equal(options.env.CLOUDFLARE_AUTH_USE_KEYRING, 'false');
      assert.equal(options.env.WRANGLER_WRITE_LOGS, 'false');
      assert.equal(options.env.UNRELATED, undefined);
      if (argv[1] === 'login') {
        assert.deepEqual(argv.slice(2), [
          '--device',
          '--scopes',
          'account:read',
          'workers_scripts:write',
        ]);
        return { status: mode === 'denied' ? 1 : 0 };
      }
      assert.deepEqual(options.stdio, ['ignore', 'pipe', 'pipe']);
      if (argv[1] === 'auth') {
        assert.deepEqual(argv.slice(2), ['token', '--json']);
        return {
          status: 0,
          stdout:
            mode === 'malformed'
              ? 'private-value'
              : JSON.stringify({
                  type: mode === 'wrong type' ? 'api_token' : 'oauth',
                  token: 'private-value',
                }),
        };
      }
      return { status: mode === 'logout failed' ? 1 : 0, stdout: 'Successfully logged out.' };
    };
    let used = false;
    const promise = withLogin(
      'wrangler',
      async (token: string) => {
        used = true;
        assert.equal(token, 'private-value');
        if (mode === 'app error') throw new Error('stop');
      },
      (line: string) => messages.push(line),
      run,
      { HOME: 'outside', UNRELATED: 'x' },
    );
    if (['ok', 'logout failed'].includes(mode)) await promise;
    else await assert.rejects(promise, (error: Error) => !error.message.includes('private-value'));
    assert.equal(used, ['ok', 'logout failed', 'app error'].includes(mode));
    assert.equal(calls.at(-1), 'logout');
    assert.equal(existsSync(home), false);
    assert.equal(messages.some(notice), mode === 'logout failed');
    assert.ok(!messages.join('').includes('private-value'));
  }
});

test('a single local setup can hold the resume record, which contains only nonsecret identity and phase', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'watchsesh-journal-'));
  try {
    const file = join(dir, 'attempt');
    const record = journal(file);
    const unlock = record.lock();
    assert.throws(() => record.lock());
    const f = fixture();
    await f.run({ record });
    assert.deepEqual(Object.keys(record.read()).toSorted(), [
      'account',
      'commit',
      'id',
      'reserving',
      'subdomain',
      'submitted',
      'tag',
    ]);
    assert.ok(!JSON.stringify(record.read()).includes(f.password));
    if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600);
    unlock();
    record.lock()();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the selected account must match in full, with readable account names and complete pagination', async () => {
  const signal = new AbortController().signal;
  assert.equal((await accounts(send, signal, 'test'))[1]?.name, 'Account 2');
  await assert.rejects(
    accounts(
      async () =>
        Response.json({
          success: true,
          result: [{ id: config.account, name: 'unsafe\nname' }],
          result_info: { page: 1, count: 1, total_count: 1 },
        }),
      signal,
      'test',
    ),
    Conflict,
  );
  for (const mismatch of [{ id: 'b'.repeat(32) }, { name: 'Changed account' }]) {
    const f = fixture();
    f.state.intercept = ({ path }: { path: string }) =>
      !path
        ? Response.json({
            success: true,
            result: { id: config.account, name: config.accountName, ...mismatch },
          })
        : undefined;
    await assert.rejects(f.run(), Conflict);
    assert.equal(f.writes().length, 0);
  }
});

test('cancel, missing address, missing plan confirmation and unsafe password stop before any writes', async () => {
  const fresh = fixture();
  fresh.state.address = '';
  assert.equal(await fresh.run(), undefined);
  assert.ok(
    fresh.notices.some(
      (s: string) =>
        s.includes('/' + config.account + '/workers-and-pages') && s.includes('Never edit'),
    ),
  );
  assert.equal(fresh.writes().length, 0);
  const cancelled = fixture();
  cancelled.ui.confirm = () => false;
  assert.equal(await cancelled.run(), undefined);
  assert.equal(cancelled.writes().length, 0);
  const weak = fixture();
  weak.ui.password = () => 'too-short';
  await assert.rejects(weak.run(), Conflict);
  assert.equal(weak.writes().length, 0);
  const interruption = fixture();
  interruption.ui.password = () => {
    interruption.controller.abort();
    return interruption.password;
  };
  await assert.rejects(interruption.run());
  assert.equal(interruption.writes().length, 0);
});

test('first-use address setup happens in Cloudflare only, and a changed destination never receives a write', async () => {
  const f = fixture();
  f.state.address = '';
  f.ui.confirm = (_question: string, word: string) => {
    if (word === 'CHECK') f.state.address = 'mountain';
    return true;
  };
  assert.equal(await f.run(), link);
  assert.equal(f.writes().some(posted('/workers/subdomain')), false);
  const changed = fixture();
  changed.ui.password = () => {
    changed.state.address = 'changed';
    return changed.password;
  };
  await assert.rejects(changed.run(), Conflict);
  assert.equal(changed.writes().length, 0);
});

test('first release uses one immutable Worker, private defaults, three classes, rate bindings and all 11 probes', async () => {
  const f = fixture();
  assert.equal(await f.run(), link);
  const writes = f.writes();
  assert.deepEqual(
    writes.map((r: { path: string }) => r.path),
    [
      workers,
      '/workers/scripts/watchsesh/assets-upload-session',
      '/workers/assets/upload?base64=true',
      workers + '/' + f.state.worker.id + '/versions?deploy=true',
    ],
  );
  for (const r of writes) {
    assert.equal(r.method, 'POST');
    assert.equal(r.init.redirect, 'error');
    assert.ok(
      r.url.startsWith('https://api.cloudflare.com/client/v4/accounts/' + config.account + '/'),
    );
    assert.equal(
      r.init.headers.Authorization,
      'Bearer ' + (r.path.includes('?base64') ? f.state.upload : f.state.grant),
    );
  }
  const version = writes.at(-1)!.body;
  assert.deepEqual(version.migrations.new_sqlite_classes.toSorted(), [
    'RealtimeBudget',
    'ServiceAccess',
    'SeshRoom',
  ]);
  assert.equal(
    version.bindings.find((b: { name: string }) => b.name === 'SERVICE_ADMIN_KEY').text,
    f.password,
  );
  assert.equal(
    version.bindings.filter((b: { type: string }) => b.type === 'durable_object_namespace').length,
    3,
  );
  const rates = version.bindings.filter((b: { type: string }) => b.type === 'ratelimit');
  assert.deepEqual(
    rates.map((b: { simple: { limit: number } }) => b.simple.limit),
    [300, 20, 300],
  );
  assert.equal(new Set(rates.map((b: { namespace_id: string }) => b.namespace_id)).size, 3);
  assert.equal(f.state.worker.subdomain.previews_enabled, false);
  assert.equal(f.state.worker.observability.enabled, false);
  const checks = f.state.requests.filter((r: { url: string }) =>
    r.url.startsWith(new URL(link).origin + '/'),
  );
  assert.equal(checks.length, 11);
  for (const r of checks) {
    assert.equal(r.init.headers, undefined);
    assert.equal(r.init.redirect, 'error');
  }
  for (const secret of [f.password, f.state.grant, f.state.upload]) {
    assert.ok(!JSON.stringify([f.state.saved, f.notices]).includes(secret));
  }
  f.ui.password = () => {
    throw new Error('must not ask again');
  };
  assert.equal(await f.run(), link);
  assert.equal(f.writes().length, writes.length);
});

test('no new worker, secrets or version on an existing name, changed ID, changed tag or foreign version', async () => {
  const first = fixture();
  first.state.worker = { id: 'e'.repeat(32), name: 'watchsesh' };
  await assert.rejects(first.run(), Conflict);
  assert.equal(first.writes().length, 0);
  for (const what of ['tag', 'id', 'version', 'origin', 'commit', 'account']) {
    const f = fixture();
    await f.run();
    if (what === 'tag') f.state.worker.tags = [];
    if (what === 'id') f.state.worker.id = 'c'.repeat(32);
    if (what === 'version') f.state.versions[0].annotations['workers/tag'] = 'foreign';
    if (what === 'origin') f.state.address = 'another';
    if (what === 'account') f.state.saved.account = 'c'.repeat(32);
    if (what === 'commit') f.state.saved.commit = 'c'.repeat(40);
    await assert.rejects(f.run(), Conflict);
    assert.equal(f.writes().length, 4);
  }
});

test('lost reservation and delayed visibility reconcile by identity without a second reservation', async () => {
  const f = fixture();
  f.state.dropReservation = true;
  let stale = 2;
  f.state.intercept = ({ path }: { path: string }) =>
    f.state.worker && path === workers + '/watchsesh' && stale-- > 0
      ? Response.json({ success: false, errors: [{ code: 10007 }] }, { status: 404 })
      : undefined;
  await assert.rejects(f.run());
  assert.equal(f.writes().length, 1);
  assert.equal(f.state.saved.id, f.state.worker.id);
  assert.equal(await f.run(), link);
  assert.equal(f.writes().filter(posted(workers)).length, 1);
});

test('lost receipt, temporarily empty history and two initial 404s do not trigger another submission', async () => {
  const f = fixture();
  f.state.drop = true;
  let stale = 2,
    missing = 2;
  f.state.intercept = ({ path }: { path: string }) => {
    if (f.state.versions.length && path.endsWith('?per_page=2') && stale-- > 0)
      return Response.json({ success: true, result: [] });
    if (path === '/api/health' && missing-- > 0) return denial(404);
  };
  assert.equal(await f.run(), link);
  assert.equal(f.writes().length, 4);
  assert.equal(await f.run(), link);
  assert.equal(f.writes().length, 4);
});

test('an uncertain deployment with no receipt remains read-only even on restart', async () => {
  const f = fixture();
  f.state.intercept = ({ path }: { path: string }) => {
    if (path.endsWith('?deploy=true')) throw new Error('lost');
  };
  await assert.rejects(f.run());
  await assert.rejects(f.run());
  assert.equal(f.writes().length, 4);
});

test('only an explicit rejection or interrupted upload allows a manual retry on our empty reservation', async () => {
  for (const suffix of ['?deploy=true', '?base64=true']) {
    const f = fixture();
    f.state.intercept = ({ path }: { path: string }) =>
      path.endsWith(suffix) ? denial(429) : undefined;
    await assert.rejects(f.run());
    f.state.intercept = undefined;
    assert.equal(await f.run(), link);
    assert.equal(f.writes().filter(posted(workers)).length, 1);
    assert.equal(f.state.versions.length, 1);
  }
});

test('a 200 homepage fallback, incorrect build, wrong API, wrong archive or wrong origin never gives a receipt', async () => {
  for (const path of [
    '/owner',
    '/join',
    '/install',
    '/api/extension/build',
    '/downloads/build.json',
    '/api/instance',
    '/downloads/watchsesh-firefox.zip',
    '/api/health',
  ]) {
    const f = fixture();
    f.state.intercept = (r: { path: string }) => {
      if (r.path !== path) return;
      if (path === '/api/health') {
        const res = Response.json({ app: 'WatchSesh' });
        Object.defineProperty(res, 'url', { value: 'https://wrong.invalid/api/health' });
        return res;
      }
      return path.startsWith('/api/') || path.endsWith('.json')
        ? Response.json({ commit: 'stale', time: 1 })
        : new Response('fallback', { headers: { 'Content-Type': 'text/html' } });
    };
    await assert.rejects(f.run(), /Site not ready/);
    f.state.intercept = undefined;
    assert.equal(await f.run(), link);
    assert.equal(f.writes().length, 4);
  }
});
