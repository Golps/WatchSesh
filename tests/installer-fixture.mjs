import { randomUUID } from 'node:crypto';
import { random } from '../scripts/installer/cloudflare.mjs';
import { commit, stamp } from '../scripts/installer/release.mjs';
import { session } from '../scripts/installer/session.mjs';

export const config = {
  client: 'local-test',
  account: 'a'.repeat(32),
  accountName: 'Kitchen <club>',
  environment: 'isolated',
  visibility: 'private',
};
const hash = 'b'.repeat(32);
export const release = {
  commit,
  assets: { '/index.html': { hash, size: 2 } },
  contents: { [hash]: { data: 'aGk=', type: 'text/html' } },
  headers: "/*\n  Content-Security-Policy: connect-src 'self';\n",
  module: 'ZXhwb3J0IGRlZmF1bHQge307',
};

for (const browser of ['chrome', 'firefox', 'safari']) {
  release.assets['/downloads/watchsesh-' + browser + '.zip'] = { hash, size: 2 };
}

const answer = (result, status = 200) => Response.json({ success: true, result }, { status });
const missing = () => Response.json({ success: false, errors: [{ code: 10007 }] }, { status: 404 });

export function fixture(httpLoopback = false) {
  const requests = [];
  const grant = random();
  const upload = random();
  const state = { requests, grant, upload, versions: [], address: '', site: 'ready' };
  const workers = '/workers/workers';
  const account = '/client/v4/accounts/' + config.account;

  async function send(url, init) {
    const { hostname, pathname, search } = new URL(url);
    const path = pathname.replace(account, '') + search;
    const method = init.method ?? 'GET';
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : init.body;
    const request = { url, path, method, body, init };
    requests.push(request);
    const override = await state.intercept?.(request);
    if (override) return override;
    if (hostname === 'dash.cloudflare.com') {
      if (path === '/oauth2/token') {
        return Response.json({
          token_type: 'Bearer',
          access_token: grant,
          scope: 'workers-scripts.admin',
        });
      }
      if (path === '/oauth2/revoke') return new Response(null, { status: 200 });
    }
    if (url === 'https://api.cloudflare.com/client/v4/accounts?page=1&per_page=5') {
      return Response.json({
        success: true,
        result: [{ id: config.account, name: config.accountName }],
        result_info: { page: 1, count: 1, total_count: 1 },
      });
    }
    if (hostname === 'api.cloudflare.com' && pathname.startsWith(account)) {
      if (!path) return answer({ id: config.account, name: 'Kitchen <club>' });
      if (path === '/workers/subdomain') {
        if (method === 'PUT') state.address = body.subdomain;
        return state.address ? answer({ subdomain: state.address }) : missing();
      }
      if (path === workers && method === 'POST') {
        if (state.worker) return new Response(null, { status: 409 });
        state.worker = { ...body, id: 'f'.repeat(32), deployed_on: null };
        return answer(state.worker);
      }
      if (path === workers + '/watchsesh' || path === workers + '/' + state.worker?.id) {
        return state.worker ? answer(state.worker) : missing();
      }
      if (path === '/workers/scripts/watchsesh/assets-upload-session') {
        return answer({ buckets: [[hash]], jwt: upload });
      }
      if (path === '/workers/assets/upload?base64=true') {
        return answer({ jwt: 'complete' }, 201);
      }
      if (path === workers + '/' + state.worker?.id + '/versions?per_page=2') {
        return answer(state.versions);
      }
      if (path === workers + '/' + state.worker?.id + '/versions?deploy=true') {
        const version = { id: randomUUID(), annotations: body.annotations };
        state.versions.push(version);
        state.worker.deployed_on = new Date().toISOString();
        if (state.drop) throw new Error('Connection lost');
        return answer(version);
      }
    }
    if (hostname === 'watchsesh.' + state.address + '.workers.dev') {
      if (path === '/api/instance') {
        return Response.json({
          app: 'WatchSesh',
          edition: 'community',
          protocol: 1,
          admission: 'invite-only',
          guestAccess: 'room-code',
          calls: false,
        });
      }
      if (path === '/api/access') {
        return Response.json({ allowed: true, mode: 'private', callsEnabled: false });
      }
      if (path === '/api/extension/build' || path === '/downloads/build.json') {
        return Response.json(state.site === 'ready' ? stamp : { commit: 'local', time: 0 });
      }
      if (path.endsWith('.zip') && release.assets[path]) return new Response('hi');
      if (path === '/owner') return new Response('<form id="owner-auth"></form>');
    }
    throw new Error('Unexpected route');
  }

  const flow = session({ ...config, httpLoopback }, release, send, async () => {});
  const begin = () => new URL(flow.start()).searchParams;
  async function signIn() {
    const query = begin();
    flow.callback(new URLSearchParams({ state: query.get('state'), code: random() }));
    await flow.settled();
    return query;
  }
  const writes = () => requests.filter((r) => !r.path.startsWith('/oauth2/') && r.method !== 'GET');
  return { flow, state, signIn, writes, begin, send };
}
