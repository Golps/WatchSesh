import { randomBytes, randomUUID } from 'node:crypto';
import { setup } from '../scripts/setup/flow.mjs';
const random = () => randomBytes(32).toString('hex');
import { digest } from '../scripts/setup/release.mjs';
const commit = 'd'.repeat(40);
const stamp = { commit: commit.slice(0, 7), time: 1797127707, edition: 'community' };
export const config = {
  account: 'a'.repeat(32),
  accountName: 'Kitchen <club>',
};
const hash = 'b'.repeat(32);
export const release = {
  commit,
  stamp,
  version: '1.4.0',
  assets: { '/index.html': { hash, size: 2 } },
  contents: { [hash]: { data: 'aGk=', type: 'text/html' } },
  headers: "/*\n  Content-Security-Policy: connect-src 'self';\n",
  module: 'ZXhwb3J0IGRlZmF1bHQge307',
};

const pages = {
  '/owner': '<form id="owner-auth"></form>',
  '/join': '<form id="room-form"></form>',
  '/install': '<section id="install" data-first-room="1"></section>',
};
for (const [path, html] of Object.entries(pages)) {
  const id = digest(html).slice(0, 32);
  release.assets[path + '.html'] = { hash: id, size: Buffer.byteLength(html) };
  release.contents[id] = { type: 'text/html', data: Buffer.from(html).toString('base64') };
}
for (const browser of ['chrome', 'firefox', 'safari']) {
  release.assets['/downloads/watchsesh-' + browser + '.zip'] = { hash, size: 2 };
}

const answer = (result, status = 200) => Response.json({ success: true, result }, { status });
const missing = () => Response.json({ success: false, errors: [{ code: 10007 }] }, { status: 404 });

export function fixture(assetBundle = release) {
  const requests = [];
  const grant = random();
  const upload = random();
  const state = { requests, grant, upload, versions: [], address: 'mountain', site: 'ready' };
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
    if (url === 'https://api.cloudflare.com/client/v4/accounts?page=1&per_page=50') {
      return Response.json({
        success: true,
        result: [{ id: config.account, name: config.accountName }],
        result_info: { page: 1, count: 1, total_count: 1 },
      });
    }
    if (hostname === 'api.cloudflare.com' && pathname.startsWith(account)) {
      if (!path) return answer({ id: config.account, name: 'Kitchen <club>' });
      if (path === '/workers/subdomain') {
        if (method !== 'GET') throw new Error('Must never write an account address');
        return state.address ? answer({ subdomain: state.address }) : missing();
      }
      if (path === workers && method === 'POST') {
        if (state.worker) return new Response(null, { status: 409 });
        state.worker = { ...body, id: 'f'.repeat(32), deployed_on: null };
        if (state.dropReservation) throw new Error('Connection lost');
        return answer(state.worker);
      }
      if (path === workers + '/watchsesh' || path === workers + '/' + state.worker?.id) {
        return state.worker ? answer(state.worker) : missing();
      }
      if (path === '/workers/scripts/watchsesh/assets-upload-session') {
        return answer({ buckets: [Object.keys(assetBundle.contents)], jwt: upload });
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
      if (path === '/api/health') return Response.json({ app: 'WatchSesh' });
      if (Object.hasOwn(pages, path))
        return new Response(
          Buffer.from(assetBundle.contents[assetBundle.assets[path + '.html'].hash].data, 'base64'),
          {
            headers: { 'Content-Type': 'text/html; charset=utf-8' },
          },
        );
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
        return Response.json(
          state.site === 'ready' ? assetBundle.stamp : { commit: 'local', time: 0 },
        );
      }
      if (path.endsWith('.zip') && assetBundle.assets[path])
        return new Response(
          Buffer.from(assetBundle.contents[assetBundle.assets[path].hash].data, 'base64'),
        );
    }
    throw new Error('Unexpected route');
  }

  const notices = [];
  const password = random();
  const record = {
    read: () => state.saved,
    save: (v) => {
      state.saved = JSON.parse(JSON.stringify(v));
    },
  };
  const ui = {
    show: (line) => notices.push(line),
    choose: () => 0,
    confirm: () => true,
    password: () => password,
  };
  const controller = new AbortController();
  const run = (overrides = {}) =>
    setup({
      token: grant,
      release: assetBundle,
      commit: assetBundle.commit,
      send,
      wait: async () => {},
      record,
      ui,
      signal: controller.signal,
      ...overrides,
    });
  const writes = () => requests.filter((r) => r.method !== 'GET');
  return { state, writes, send, ui, notices, run, controller, password };
}
