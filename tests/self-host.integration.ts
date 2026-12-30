import assert from 'node:assert/strict';
import { once } from 'node:events';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { newSeshCode, readServerFrame, Requests } from '../packages/shared/src/index';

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

// A self-hosted server has no analytics route at all.
for (const site of [origin, other])
  assert.equal(
    (await fetch(new URL('/api/analytics/demo-chat', site), { method: 'POST' })).status,
    404,
  );
const anonymous = await api('/api/instance');
assert.deepEqual(await anonymous.json(), {
  app: 'WatchSesh',
  protocol: 1,
  edition: 'community',
  admission: 'invite-only',
  guestAccess: 'room-code',
  calls: false,
});
assert.deepEqual(await (await api('/api/access')).json(), {
  mode: 'private',
  callsEnabled: false,
  allowed: true,
});
for (const browser of ['chrome', 'firefox']) {
  const download = await api('/downloads/watchsesh-' + browser + '.zip');
  assert.equal(download.status, 200);
  const bytes = new Uint8Array(await download.arrayBuffer());
  assert.deepEqual(bytes.slice(0, 4), Uint8Array.of(0x50, 0x4b, 3, 4));
}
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

assert.equal((await api('/api/access', { method: 'POST' })).status, 410);
const staleCookie = await api('/api/access', {
  headers: { Cookie: 'watchsesh-access=retired-code' },
});
assert.equal(staleCookie.status, 200);
assert.match(staleCookie.headers.get('Set-Cookie') ?? '', /watchsesh-access=;.+Max-Age=0/);
assert.ok(!staleCookie.headers.get('Set-Cookie')?.includes('retired-code'));
assert.equal((await control({ do: 'issue', days: 1, label: 'Guest' })).status, 400);
const guestHeaders = {
  'X-WatchSesh-Access': 'old-test-code',
  Cookie: '__Host-watchsesh-access=old-test-code',
};
assert.equal(
  (
    await api('/api/admin/access', {
      method: 'POST',
      headers: guestHeaders,
      body: JSON.stringify({ do: 'createRoom' }),
    })
  ).status,
  401,
);
assert.equal(
  (await control({ do: 'createRoom' }, { Origin: 'https://unrelated.example' })).status,
  403,
);
const minted = await control({ do: 'createRoom' });
assert.equal(minted.status, 200);
const { code, proof } = (await minted.json()) as { code: string; proof: string };
assert.equal(minted.headers.get('Cache-Control'), 'no-store');
const ownerInfo = await (await control()).text();
assert.ok(!ownerInfo.includes(code) && !ownerInfo.includes(proof));
assert.equal(
  (
    await fetch(new URL('/api/admin/access', other), {
      headers: { Authorization: 'Bearer ' + owner },
    })
  ).status,
  401,
);

const clients: WebSocket[] = [];
async function connect(room = code, instance = origin) {
  const url = new URL('/parties/rooms/' + room, instance);
  url.protocol = 'ws:';
  const ws = new WebSocket(url);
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
  const lobby = await connect();
  const sesh = {
    name: 'Host',
    service: 'youtube',
    mediaId: 'aqz-KE-bpKQ',
    title: '',
    pos: 0,
    playing: false,
    control: 'everyone',
  } as const;
  const obsolete = await new Promise<IncomingMessage>((resolve, reject) => {
    const req = httpRequest(
      new URL('/parties/rooms/' + code, origin),
      {
        headers: {
          Upgrade: 'websocket',
          Connection: 'Upgrade',
          'Sec-WebSocket-Protocol': 'watchsesh-access.old-test-code',
        },
      },
      resolve,
    );
    req.on('error', reject);
    req.end();
  });
  obsolete.resume();
  assert.equal(obsolete.statusCode, 400);
  assert.equal(obsolete.headers['sec-websocket-protocol'], undefined);
  const legacy = await lobby.requests.send('create', { ...sesh, proof: 'instance-member' });
  assert.equal(legacy.ok ? null : legacy.code, 'J18');
  const unknown = newSeshCode();
  const unused = await connect(unknown);
  const unusedJoin = await unused.requests.send('join', { code: unknown, name: 'Guest' });
  assert.equal(unusedJoin.ok ? null : unusedJoin.code, 'J01');
  const unusedTime = await unused.requests.send('time', undefined);
  assert.ok(unusedTime.ok);
  const unusedWatch = await unused.requests.send('watch', { code: unknown, name: 'Guest' });
  assert.equal(unusedWatch.ok ? null : unusedWatch.code, 'J01');
  assert.equal(
    (await api('/parties/rooms/' + unknown + '/call/state', { method: 'PUT', body: 'null' }))
      .status,
    401,
  );
  const wrongRoom = await unused.requests.send('create', { ...sesh, proof });
  assert.equal(wrongRoom.ok ? null : wrongRoom.code, 'J18');
  const foreign = await connect(code, other);
  const wrongInstance = await foreign.requests.send('create', { ...sesh, proof });
  assert.equal(wrongInstance.ok ? null : wrongInstance.code, 'J18');
  const withheld = await foreign.requests.send('join', { code, name: 'Guest' });
  assert.equal(withheld.ok ? null : withheld.code, 'J01');
  const room = await lobby.requests.send('create', {
    ...sesh,
    proof,
    password: 'test-room-password',
  });
  assert.ok(room.ok);
  const hostMember = await lobby.requests.send('join', {
    code,
    name: 'Host',
    password: 'test-room-password',
  });
  assert.ok(hostMember.ok);
  const invitee = await connect();
  const locked = await invitee.requests.send('watch', { code, name: 'Guest' });
  assert.equal(locked.ok ? null : locked.code, 'J15');
  const guessed = await invitee.requests.send('join', {
    code,
    name: 'Guest',
    password: 'incorrect',
  });
  assert.equal(guessed.ok ? null : guessed.code, 'J15');
  const viewer = await invitee.requests.send('join', {
    code,
    name: 'Guest',
    password: 'test-room-password',
  });
  assert.ok(viewer.ok);
  assert.ok((await invitee.requests.send('chat', { text: 'Test message' })).ok);
  const deniedKick = await invitee.requests.send('remove', { memberId: hostMember.value.memberId });
  assert.equal(deniedKick.ok ? null : deniedKick.code, 'J13');
  const closed = once(invitee.ws, 'close', { signal: AbortSignal.timeout(8_000) });
  assert.ok((await lobby.requests.send('remove', { memberId: viewer.value.memberId })).ok);
  await closed;
  assert.equal(
    (
      await api('/parties/rooms/' + code + '/call/state', {
        method: 'PUT',
        headers: { Authorization: 'Bearer ' + viewer.value.token },
        body: 'null',
      })
    ).status,
    401,
  );
  const maintenance = await control({
    do: 'configure',
    policy: { mode: 'maintenance', callsEnabled: false },
  });
  assert.equal(maintenance.status, 200);
  assert.equal((await api('/api/access')).status, 503);
  assert.equal((await control({ do: 'createRoom' })).status, 503);
  assert.equal(
    (await control({ do: 'configure', policy: { mode: 'private', callsEnabled: false } })).status,
    200,
  );
  console.log(
    'Two independent instances passed guest admission, public downloads, isolated owner grants, chat, moderation, call settings and maintenance.',
  );
} finally {
  for (const client of clients) if (client.readyState === WebSocket.OPEN) client.close();
}
