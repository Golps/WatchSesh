import { randomBytes, createHash, randomInt } from 'node:crypto';
import { digest } from './release.mjs';

const base = 'https://api.cloudflare.com/client/v4/accounts/';
const random = () => randomBytes(32).toString('hex');
export const label = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const name = 'watchsesh';
const classes = {
  rooms: 'SeshRoom',
  SERVICE_ACCESS: 'ServiceAccess',
  REALTIME_BUDGET: 'RealtimeBudget',
};

const options = { redirect: 'error', cache: 'no-store', credentials: 'omit' };
const accountId = /^[a-f0-9]{32}$/;

export class Conflict extends Error {}
class RateLimited extends Error {}

// Do not guess a destination from the first account on a login. Account names
// are printed in a terminal, so refuse control characters and bidi overrides.
export async function accounts(send, signal, token) {
  const choices = [];
  for (let page = 1; page <= 100; page++) {
    signal.throwIfAborted();
    const response = await send(base.slice(0, -1) + '?page=' + page + '&per_page=50', {
      ...options,
      headers: { Authorization: 'Bearer ' + token },
      signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
    });
    if (!response.ok) throw new Conflict();
    const { success, result, result_info: info } = await response.json();
    if (
      success !== true ||
      !Array.isArray(result) ||
      info?.page !== page ||
      info.count !== result.length ||
      !Number.isSafeInteger(info.total_count) ||
      !result.length
    )
      throw new Conflict();
    for (const { id, name: accountName } of result) {
      if (
        typeof id !== 'string' ||
        !accountId.test(id) ||
        choices.some((c) => c.id === id) ||
        typeof accountName !== 'string' ||
        !accountName.trim() ||
        /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(accountName)
      )
        throw new Conflict();
      choices.push({ id, name: accountName });
    }
    if (choices.length === info.total_count) return choices;
    if (choices.length > info.total_count) throw new Conflict();
  }
  throw new Conflict();
}

export function connection(send, account, token) {
  if (typeof account !== 'string' || !accountId.test(account)) throw new Conflict();
  return async (signal, path = '', method = 'GET', body, jwt) => {
    signal.throwIfAborted();
    const headers = { Authorization: 'Bearer ' + (jwt || token) };
    if (body && !jwt) headers['Content-Type'] = 'application/json';
    const response = await send(base + account + path, {
      ...options,
      method,
      headers,
      body: jwt ? body : JSON.stringify(body),
      signal: AbortSignal.any([signal, AbortSignal.timeout(60000)]),
    });
    if (response.status === 409) throw new Conflict();
    const data = await response.json();
    if (response.status === 429 && data.success === false) throw new RateLimited();
    if (!response.ok || data.success !== true) {
      if (
        method === 'GET' &&
        response.status === 404 &&
        data.errors?.[0]?.code === 10007 &&
        (path === '/workers/subdomain' || path === '/workers/workers/' + name)
      ) {
        return null;
      }
      throw new Error('Cloudflare request failed');
    }
    if (data.result == null) throw new Error('Incomplete response');
    return data.result;
  };
}

export async function target(api, signal, { id, name: accountName }, receipt) {
  const selected = await api(signal);
  if (selected.id !== id || selected.name !== accountName) throw new Conflict();
  const address = await api(signal, '/workers/subdomain');
  if (address && (typeof address.subdomain !== 'string' || !label.test(address.subdomain))) {
    throw new Conflict();
  }
  const existing = await api(signal, '/workers/workers/' + name);
  if (receipt) {
    if (receipt.account !== id || receipt.subdomain !== address?.subdomain) throw new Conflict();
    if (!existing && receipt.reserving && !receipt.id) throw new Error('Waiting for reservation');
    owned(receipt, existing);
  } else if (existing) {
    throw new Conflict();
  }
  return { account: selected.name, current: address?.subdomain };
}

async function upload(call, release) {
  const session = await call('/workers/scripts/' + name + '/assets-upload-session', 'POST', {
    manifest: release.assets,
  });
  if (!session.jwt || !Array.isArray(session.buckets)) throw new Error('No upload session');
  if (!session.buckets.length) return session.jwt;
  let complete;
  for (const bucket of session.buckets) {
    const form = new FormData();
    for (const hash of bucket) {
      const file = release.contents[hash];
      if (!/^[a-f0-9]{32}$/.test(hash) || !file) throw new Error('Unknown asset');
      form.append(hash, new Blob([file.data], { type: file.type }), hash);
    }
    const result = await call('/workers/assets/upload?base64=true', 'POST', form, session.jwt);
    if (result.jwt) complete = result.jwt;
  }
  if (!complete) throw new Error('Upload incomplete');
  return complete;
}

function version(plan, release, jwt) {
  const headers = release.headers.replace(
    "connect-src 'self';",
    "connect-src 'self' wss://" + plan.host + ';',
  );
  return {
    annotations: { 'workers/tag': plan.tag },
    compatibility_date: '2026-06-17',
    main_module: 'worker.js',
    modules: [
      {
        name: 'worker.js',
        content_type: 'application/javascript+module',
        content_base64: release.module,
      },
      {
        name: '_headers',
        content_type: 'text/plain',
        content_base64: Buffer.from(headers).toString('base64'),
      },
    ],
    assets: {
      jwt,
      config: {
        not_found_handling: 'single-page-application',
        run_worker_first: ['/parties/*', '/api/*', '/downloads/*'],
      },
    },
    bindings: [
      { name: 'ASSETS', type: 'assets' },
      { name: 'SERVICE_ADMIN_KEY', type: 'secret_text', text: plan.password },
      ...Object.entries(classes).map(([binding, class_name]) => ({
        name: binding,
        type: 'durable_object_namespace',
        class_name,
      })),
      ...['ACCESS_LIMITER', 'CONNECTION_LIMITER', 'CALL_LIMITER'].map((binding, i) => ({
        name: binding,
        type: 'ratelimit',
        namespace_id: String(plan.namespace + i),
        simple: { limit: i === 1 ? 20 : 300, period: 60 },
      })),
    ],
    migrations: { new_tag: 'v1', new_sqlite_classes: Object.values(classes) },
  };
}

export function prepare(subdomain) {
  if (typeof subdomain !== 'string' || !label.test(subdomain)) throw new Conflict();
  return {
    subdomain,
    host: name + '.' + subdomain + '.workers.dev',
    namespace: randomInt(1000000, 2000000000),
    tag: 'watchsesh-' + random().slice(0, 32),
  };
}

function owned(plan, worker) {
  if (
    !worker ||
    !/^[a-f0-9]{32}$/.test(worker.id) ||
    worker.name !== name ||
    !worker.tags?.includes(plan.tag) ||
    (plan.id && plan.id !== worker.id) ||
    worker.subdomain?.enabled !== true ||
    worker.subdomain.previews_enabled !== false
  ) {
    throw new Conflict();
  }
  plan.id = worker.id;
}

// Only resume the exact empty Worker reserved by this attempt. Never PUT a script by name.
export async function install(api, signal, plan, release, show, save) {
  const call = (...args) => api(signal, ...args);
  const workers = '/workers/workers';
  show('Checking your address');
  let worker = await call(workers + '/' + (plan.id || name));
  if (worker || plan.id) owned(plan, worker);
  if (!worker && (plan.reserving || plan.submitted)) throw new Error('Waiting for reservation');
  const address = await call('/workers/subdomain');
  if (address?.subdomain !== plan.subdomain) throw new Conflict();
  show('Reserving your WatchSesh site');
  if (!worker && !plan.id) {
    // A lost creation response can precede a stale GET by name. Never submit
    // another reservation until Cloudflare explicitly rejects the first.
    plan.reserving = true;
    save();
    try {
      worker = await call(workers, 'POST', {
        name,
        tags: [plan.tag],
        subdomain: { enabled: true, previews_enabled: false },
        observability: { enabled: false },
        logpush: false,
      });
    } catch (error) {
      if (error instanceof RateLimited) {
        plan.reserving = false;
        save();
      }
      throw error;
    }
  }
  owned(plan, worker);
  plan.reserving = false;
  save();
  const path = workers + '/' + plan.id;
  const versions = path + '/versions';
  const list = await call(versions + '?per_page=2');
  if (!Array.isArray(list)) throw new Error('Unknown version state');
  if (list.length) {
    if (!plan.submitted || list.length !== 1 || list[0].annotations?.['workers/tag'] !== plan.tag) {
      throw new Conflict();
    }
    return;
  }
  if (plan.submitted || worker.deployed_on) throw new Error('Waiting for deployment');
  if (!/^[A-Za-z0-9]{32,256}$/.test(plan.password ?? '')) throw new Conflict();
  show('Uploading the site and extensions');
  const jwt = await upload(call, release);
  show('Setting up private rooms');
  const fresh = await call(path);
  owned(plan, fresh);
  if (fresh.deployed_on || (await call(versions + '?per_page=2')).length !== 0) {
    throw new Conflict();
  }
  if ((await call('/workers/subdomain'))?.subdomain !== plan.subdomain) throw new Conflict();
  // A lost response may hide an accepted write. Only an explicit rate-limit rejection
  // permits another submission, still subject to the same identity and history checks.
  signal.throwIfAborted();
  plan.submitted = true;
  save();
  try {
    const created = await call(versions + '?deploy=true', 'POST', version(plan, release, jwt));
    if (!created.id) throw new Error('Unconfirmed version');
  } catch (error) {
    if (error instanceof RateLimited) {
      plan.submitted = false;
      save();
    }
    throw error;
  }
}

export async function verify(send, signal, host, release) {
  if (
    typeof host !== 'string' ||
    host.split('.').length !== 4 ||
    !label.test(host.split('.')[1]) ||
    host !== 'watchsesh.' + host.split('.')[1] + '.workers.dev'
  )
    throw new Conflict();
  const read = async (path, kind = 'json') => {
    signal.throwIfAborted();
    const res = await send('https://' + host + path, {
      ...options,
      signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
    });
    if (res.status !== 200 || res.redirected || (res.url && res.url !== 'https://' + host + path))
      throw new Error('Site unavailable');
    if (kind === 'archive') return res;
    return res.json();
  };
  const { stamp } = release;
  const health = await read('/api/health');
  const info = await read('/api/instance');
  const access = await read('/api/access');
  const build = await read('/api/extension/build');
  const stampFile = await read('/downloads/build.json');
  if (
    health.app !== 'WatchSesh' ||
    info.app !== 'WatchSesh' ||
    info.edition !== 'community' ||
    info.protocol !== 1 ||
    info.admission !== 'invite-only' ||
    info.guestAccess !== 'room-code' ||
    info.calls !== false ||
    access.allowed !== true ||
    access.mode !== 'private' ||
    access.callsEnabled !== false ||
    build.commit !== stamp.commit ||
    build.time !== stamp.time ||
    stampFile.commit !== stamp.commit ||
    stampFile.time !== stamp.time ||
    stampFile.edition !== stamp.edition
  ) {
    throw new Error('Site not ready');
  }
  // Every page includes the inactive sections too. A fallback homepage
  // must not count as a working install, dashboard or invitation route.
  for (const path of [
    '/owner',
    '/install',
    '/join',
    '/downloads/watchsesh-chrome.zip',
    '/downloads/watchsesh-firefox.zip',
    '/downloads/watchsesh-safari.zip',
  ]) {
    const html = !path.endsWith('.zip');
    const file = release.assets[html ? path + '.html' : path];
    if (!file?.size) throw new Error('Missing release file');
    const response = await read(path, 'archive');
    if (html && !/^text\/html(?:;|$)/i.test(response.headers.get('content-type') ?? ''))
      throw new Error('Missing HTML page');
    const hash = createHash('sha256');
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.byteLength;
      if (size > file.size) throw new Error('Unexpected file size');
      hash.update(chunk);
    }
    const expected = Buffer.from(release.contents[file.hash].data, 'base64');
    if (size !== file.size || hash.digest('hex') !== digest(expected))
      throw new Error('Wrong file');
  }
}

export async function ready(send, signal, plan, release, wait) {
  for (const delay of [0, 1500, 3000, 6000, 10000]) {
    signal.throwIfAborted();
    if (delay) await wait(delay, undefined, { signal });
    try {
      await verify(send, signal, plan.host, release);
      return 'https://' + plan.host + '/install#host';
    } catch {
      signal.throwIfAborted();
    }
  }
  throw new Error('Site not ready');
}

// After a lost response, poll only for the *same* reservation or submitted
// release. Never replay a POST to find out whether Cloudflare accepted it.
export async function reconcile(api, signal, plan, save, wait) {
  for (const delay of [0, 1500, 3000, 6000]) {
    signal.throwIfAborted();
    if (delay) await wait(delay, undefined, { signal });
    try {
      const worker = await api(signal, '/workers/workers/' + (plan.id || name));
      if (!worker) continue;
      owned(plan, worker);
      plan.reserving = false;
      save();
      if (!plan.submitted) return false;
      const versions = await api(signal, '/workers/workers/' + plan.id + '/versions?per_page=2');
      if (!Array.isArray(versions) || versions.length === 0) continue;
      if (versions.length !== 1 || versions[0].annotations?.['workers/tag'] !== plan.tag)
        throw new Conflict();
      return true;
    } catch (error) {
      if (error instanceof Conflict) throw error;
    }
  }
  return false;
}
