import { randomBytes, createHash, randomInt } from 'node:crypto';
import { digest } from './release.mjs';

const dash = 'https://dash.cloudflare.com/oauth2/';
const base = 'https://api.cloudflare.com/client/v4/accounts/';
const scope = 'workers-scripts.admin';
export const origin = 'https://localhost:8789';
export const loopback = 'http://127.0.0.1:8789';
export const random = () => randomBytes(32).toString('hex');
export const label = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const name = 'watchsesh';
const classes = {
  rooms: 'SeshRoom',
  SERVICE_ACCESS: 'ServiceAccess',
  REALTIME_BUDGET: 'RealtimeBudget',
};

export function authorize(client, callback) {
  const state = random();
  const verifier = random();
  const query = new URLSearchParams({
    client_id: client,
    redirect_uri: callback,
    response_type: 'code',
    response_mode: 'form_post',
    scope,
    state,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
  });
  return { state, verifier, url: dash + 'auth?' + query };
}

const options = { redirect: 'error', cache: 'no-store', credentials: 'omit' };

export async function revoke(send, client, token) {
  try {
    const response = await send(dash + 'revoke', {
      ...options,
      method: 'POST',
      body: new URLSearchParams({ client_id: client, token }),
      signal: AbortSignal.timeout(8000),
    });
    return response.ok;
  } catch {
    return false;
  }
}

export async function exchange(send, client, callback, verifier, code, discard) {
  const response = await send(dash + 'token', {
    ...options,
    method: 'POST',
    signal: AbortSignal.timeout(15000),
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: client,
      code_verifier: verifier,
      redirect_uri: callback,
      code,
    }),
  });
  if (!response.ok) throw new Error('Consent failed');
  const grant = await response.json();
  if (
    !grant.access_token ||
    grant.token_type?.toLowerCase() !== 'bearer' ||
    grant.scope !== scope ||
    grant.refresh_token
  ) {
    for (const token of [grant.refresh_token, grant.access_token]) {
      if (token) await discard(token);
    }
    throw new Error('Unexpected grant');
  }
  return grant.access_token;
}

export class Conflict extends Error {}
export class AddressTaken extends Error {}
class RateLimited extends Error {}

// Hosted consent has to describe exactly one account. Never infer which one
// the person meant from ordering, or use a filtered name/ID query as proof.
export async function confirmGrant(send, signal, token, account, accountName) {
  signal.throwIfAborted();
  const response = await send('https://api.cloudflare.com/client/v4/accounts?page=1&per_page=5', {
    ...options,
    headers: { Authorization: 'Bearer ' + token },
    signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
  });
  if (!response.ok) throw new Conflict();
  const { success, result, result_info: info } = await response.json();
  if (
    success !== true ||
    !Array.isArray(result) ||
    result.length !== 1 ||
    info?.page !== 1 ||
    info.count !== 1 ||
    info.total_count !== 1 ||
    result[0]?.id !== account ||
    result[0].name !== accountName
  )
    throw new Conflict();
}

export function connection(send, account, token) {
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
    if (response.status === 409 && path !== '/workers/subdomain') throw new Conflict();
    const data = await response.json();
    if (!response.ok && method === 'PUT' && data.errors?.[0]?.code === 10031) {
      throw new AddressTaken();
    }
    if (response.status === 409) throw new Conflict();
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

export async function target(api, signal, account, accountName) {
  const selected = await api(signal);
  if (selected.id !== account || selected.name !== accountName) throw new Conflict();
  const address = await api(signal, '/workers/subdomain');
  if (address && (typeof address.subdomain !== 'string' || !label.test(address.subdomain))) {
    throw new Conflict();
  }
  if (await api(signal, '/workers/workers/' + name)) throw new Conflict();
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

export function prepare(subdomain, current) {
  if (
    typeof subdomain !== 'string' ||
    !label.test(subdomain) ||
    (current && subdomain !== current)
  ) {
    throw new Conflict();
  }
  return {
    subdomain,
    createAddress: !current,
    host: name + '.' + subdomain + '.workers.dev',
    password: random(),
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
export async function install(api, signal, plan, release, show) {
  const call = (...args) => api(signal, ...args);
  const workers = '/workers/workers';
  show('Checking your address');
  let worker = await call(workers + '/' + (plan.id || name));
  if (worker || plan.id) owned(plan, worker);
  let address = await call('/workers/subdomain');
  if (!address && plan.createAddress && !plan.id) {
    plan.started = true;
    // Only the explicit local preview may set a first address. A lost reply
    // followed by a stale lookup must not trigger another account mutation.
    if (plan.addressPending) throw new Error('Waiting for the original address');
    plan.addressPending = true;
    try {
      address = await call('/workers/subdomain', 'PUT', { subdomain: plan.subdomain });
    } catch (error) {
      if (error instanceof RateLimited) plan.addressPending = false;
      throw error;
    }
  }
  if (address?.subdomain !== plan.subdomain) throw new Conflict();
  plan.addressPending = false;
  show('Reserving your WatchSesh site');
  if (!worker && !plan.id) {
    plan.started = true;
    // A lost creation response can precede a stale GET by name. Never submit
    // another reservation until Cloudflare explicitly rejects the first.
    if (plan.reserving) throw new Error('Waiting for reservation');
    plan.reserving = true;
    try {
      worker = await call(workers, 'POST', {
        name,
        tags: [plan.tag],
        subdomain: { enabled: true, previews_enabled: false },
        observability: { enabled: false },
        logpush: false,
      });
    } catch (error) {
      if (error instanceof RateLimited) plan.reserving = false;
      throw error;
    }
  }
  owned(plan, worker);
  plan.reserving = false;
  const path = workers + '/' + plan.id;
  const versions = path + '/versions';
  const list = await call(versions + '?per_page=2');
  if (!Array.isArray(list)) throw new Error('Unknown version state');
  if (list.length) {
    if (list.length !== 1 || list[0].annotations?.['workers/tag'] !== plan.tag) {
      throw new Conflict();
    }
    return;
  }
  if (plan.submitted || worker.deployed_on) throw new Error('Waiting for deployment');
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
  try {
    const created = await call(versions + '?deploy=true', 'POST', version(plan, release, jwt));
    if (!created.id) throw new Error('Unconfirmed version');
  } catch (error) {
    if (error instanceof RateLimited) plan.submitted = false;
    throw error;
  }
}

export async function verify(send, signal, host, release) {
  const read = async (path, kind = 'json') => {
    signal.throwIfAborted();
    const res = await send('https://' + host + path, {
      ...options,
      signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
    });
    if (!res.ok) throw new Error('Site unavailable');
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
