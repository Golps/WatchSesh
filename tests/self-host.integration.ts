import assert from 'node:assert/strict';
import { once } from 'node:events';
import {
  ACCESS_HEADER,
  accessProtocols,
  newSeshCode,
  readServerFrame,
  Requests,
} from '../packages/shared/src/index';

// Run only on the disposable Worker started by self-host-run. No real owner or member credentials.
const origin = new URL(process.env.TEST_URL!);
const other = new URL(process.env.TEST_OTHER_URL!);
for (const url of [origin, other])
  assert.ok(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname));
assert.notEqual(origin.origin, other.origin);
const owner = process.env.TEST_SERVICE_ADMIN_KEY;
const secondOwner = process.env.TEST_OTHER_SERVICE_ADMIN_KEY;
assert.ok(owner && secondOwner);
function api(path: string, init?: RequestInit) {
  return fetch(new URL(path, origin), { ...init, redirect: 'error' });
}
function control(command?: unknown, headers: Record<string, string> = {}) {
  return api('/api/admin/access', {
    method: command ? 'POST' : 'GET',
    headers: { Authorization: 'Bearer ' + owner, 'Content-Type': 'application/json', ...headers },
    ...(command ? { body: JSON.stringify(command) } : {}),
  });
}
function secondControl(command?: unknown) {
  return fetch(new URL('/api/admin/access', other), {
    method: command ? 'POST' : 'GET',
    redirect: 'error',
    headers: { Authorization: 'Bearer ' + secondOwner, 'Content-Type': 'application/json' },
    ...(command ? { body: JSON.stringify(command) } : {}),
  });
}

const anonymous = await api('/api/instance');
assert.deepEqual(await anonymous.json(), {
  app: 'WatchSesh',
  protocol: 1,
  edition: 'community',
  admission: 'invite-only',
  calls: false,
});
assert.deepEqual(await (await api('/api/access')).json(), {
  mode: 'private',
  callsEnabled: false,
  allowed: false,
});
assert.equal((await api('/downloads/watchsesh-chrome.zip')).status, 401);
assert.equal((await api('/api/admin/access')).status, 401);
assert.equal((await control(undefined, { Origin: 'https://unrelated.example' })).status, 403);
assert.equal((await (await control()).json()).callProviderReady, false);
assert.equal((await control({ do: 'setCalls', enabled: true })).status, 400);
assert.equal((await (await secondControl()).json()).callProviderReady, true);
assert.deepEqual(await (await secondControl({ do: 'setCalls', enabled: true })).json(), {
  mode: 'private',
  callsEnabled: true,
});
assert.equal((await (await fetch(new URL('/api/instance', other))).json()).calls, true);
assert.equal(
  (await secondControl({ do: 'configure', policy: { mode: 'maintenance', callsEnabled: false } }))
    .status,
  200,
);
assert.equal((await secondControl({ do: 'setCalls', enabled: true })).status, 409);
assert.equal((await (await secondControl()).json()).policy.mode, 'maintenance');
assert.equal(
  (await secondControl({ do: 'configure', policy: { mode: 'private', callsEnabled: false } }))
    .status,
  200,
);
for (const policy of [
  { mode: 'public', callsEnabled: false },
  { mode: 'private', callsEnabled: true },
]) {
  assert.equal((await control({ do: 'configure', policy })).status, 400);
}

async function issue(label: string): Promise<{ id: string; pass: string }> {
  const response = await control({ do: 'issue', label, days: 1 });
  assert.equal(response.status, 200);
  return response.json();
}
const host = await issue('Owner device');
const guest = await issue('Guest device');
assert.ok(host.pass !== guest.pass);
const otherPass = await fetch(new URL('/api/access', other), {
  redirect: 'error',
  headers: { [ACCESS_HEADER]: guest.pass },
});
assert.equal((await otherPass.json()).allowed, false);
assert.equal(
  (
    await fetch(new URL('/api/admin/access', other), {
      redirect: 'error',
      headers: { Authorization: 'Bearer ' + owner },
    })
  ).status,
  401,
);
const listed = JSON.stringify(await (await control()).json());
assert.ok(!listed.includes(host.pass) && !listed.includes(guest.pass));
assert.equal((await control(undefined, { Authorization: 'Bearer ' + guest.pass })).status, 401);
assert.equal(
  (await (await api('/api/access', { headers: { [ACCESS_HEADER]: guest.pass } })).json()).allowed,
  true,
);

const clients: WebSocket[] = [];
const code = newSeshCode();
async function connect(pass: string) {
  const url = new URL('/parties/rooms/' + code, origin);
  url.protocol = 'ws:';
  const ws = new WebSocket(url, accessProtocols(pass));
  clients.push(ws);
  const requests = new Requests((frame) => ws.send(frame));
  ws.addEventListener('message', ({ data }) => {
    const event = readServerFrame(data);
    if (event && 're' in event) requests.settle(event);
  });
  await once(ws, 'open', { signal: AbortSignal.timeout(8_000) });
  return { ws, requests };
}

try {
  const lobby = await connect(host.pass);
  const sesh = {
    name: 'Host',
    service: 'youtube',
    mediaId: 'aqz-KE-bpKQ',
    title: '',
    pos: 0,
    playing: false,
    control: 'everyone',
  } as const;
  const refused = await lobby.requests.send('create', { ...sesh, proof: 'unrecognized' });
  assert.equal(refused.ok ? null : refused.code, 'J18');
  assert.ok((await lobby.requests.send('create', { ...sesh, proof: 'instance-member' })).ok);
  const viewer = await connect(guest.pass);
  assert.ok((await viewer.requests.send('join', { code, name: 'Guest', roundTrip: 1 })).ok);
  assert.ok((await lobby.requests.send('chat', { text: 'Test message' })).ok);
  const closed = once(viewer.ws, 'close', { signal: AbortSignal.timeout(8_000) });
  assert.equal((await control({ do: 'revoke', id: guest.id })).status, 200);
  await closed;
  assert.equal(
    (await (await api('/api/access', { headers: { [ACCESS_HEADER]: guest.pass } })).json()).allowed,
    false,
  );
  assert.equal(
    (await api('/downloads/watchsesh-firefox.zip', { headers: { [ACCESS_HEADER]: guest.pass } }))
      .status,
    401,
  );
  const maintenance = await control({
    do: 'configure',
    policy: { mode: 'maintenance', callsEnabled: false },
  });
  assert.equal(maintenance.status, 200);
  assert.equal((await api('/api/access', { headers: { [ACCESS_HEADER]: host.pass } })).status, 503);
  assert.equal(
    (await control({ do: 'configure', policy: { mode: 'private', callsEnabled: false } })).status,
    200,
  );
  console.log(
    'Community instances passed owner controls, gated downloads, isolated credentials, member admission, room creation, chat, revocation and maintenance.',
  );
} finally {
  for (const client of clients) if (client.readyState === WebSocket.OPEN) client.close();
}
