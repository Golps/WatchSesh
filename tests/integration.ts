import assert from 'node:assert/strict';
import { request as httpRequest } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import {
  ACCESS_HEADER,
  accessProtocols,
  newSeshCode,
  PLAYER_LIMIT,
  positionAt,
  readServerFrame,
  Requests,
  WAIT_LIMIT,
  START_LEAD,
  type ArgsOf,
  type OpName,
  type Outcome,
  type ReplyOf,
  type RoomEvent,
  type RoomView,
} from '../packages/shared/src/index';

// Runs against `pnpm dev`: real WebSocket clients talking to workerd.
const base = process.env['TEST_URL'] ?? 'http://localhost:8787';
let testerPass = '';
const adminKey = process.env['TEST_SERVICE_ADMIN_KEY'];
assert.ok(adminKey, 'Run pnpm test:server for an isolated, locally authenticated test server.');
assert.ok(
  ['localhost', '127.0.0.1'].includes(new URL(base).hostname),
  'Integration controls only run locally.',
);
const admin = async (command?: unknown) => {
  const response = await fetch(`${base}/api/admin/access`, {
    method: command ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${adminKey}`, 'Content-Type': 'application/json' },
    ...(command ? { body: JSON.stringify(command) } : {}),
  });
  assert.equal(response.status, 200, 'Local service control failed');
  return response.json() as Promise<Record<string, unknown>>;
};
const code = newSeshCode();
const roomUrl = (room: string) => `${base}/parties/rooms/${room}`;
const proof = 'XXXX.DUMMY.TOKEN.XXXX';
const sesh = {
  service: 'netflix',
  mediaId: '81234567',
  title: 'Test',
  pos: 0,
  playing: false,
  control: 'everyone',
  proof,
} as const;

const clients: Client[] = [];

class Client {
  readonly socket: WebSocket;
  readonly requests: Requests;
  events: RoomEvent[] = [];
  pongs = 0;
  /** Playback-only updates heard, before they're folded into room events below. */
  timelines = 0;
  /** The latest full room view, which `timeline` events update. */
  view: RoomView | null = null;

  constructor(room = code, pass = testerPass) {
    clients.push(this);
    this.socket = new WebSocket(roomUrl(room).replace(/^http/, 'ws'), accessProtocols(pass));
    this.requests = new Requests((frame) => this.socket.send(frame));
    this.socket.addEventListener('message', (event) => {
      if (event.data === 'pong') return void (this.pongs += 1);
      const frame = readServerFrame(event.data);
      assert.ok(frame, `unreadable frame: ${String(event.data)}`);
      if ('re' in frame) return this.requests.settle(frame);
      if (frame.ev === 'timeline') {
        this.timelines += 1;
        assert.ok(this.view && frame.rev > this.view.rev, 'a timeline needs an older view');
        this.view = { ...this.view, rev: frame.rev, timeline: frame.timeline };
        return void this.events.push({ ev: 'room', room: this.view });
      }
      if (frame.ev === 'room') this.view = frame.room;
      this.events.push(frame);
    });
  }

  async open(): Promise<this> {
    if (this.socket.readyState === WebSocket.OPEN) return this;
    await new Promise<void>((resolve, reject) => {
      this.socket.addEventListener('open', () => resolve(), { once: true });
      this.socket.addEventListener('error', () => reject(new Error('WebSocket failed')), {
        once: true,
      });
    });
    return this;
  }

  send<Name extends OpName>(op: Name, args?: ArgsOf<Name>): Promise<Outcome<ReplyOf<Name>>> {
    return this.requests.send(op, args);
  }

  /** Sends and expects success. */
  async ok<Name extends OpName>(op: Name, args?: ArgsOf<Name>): Promise<ReplyOf<Name>> {
    let outcome = await this.send(op, args);
    // Public test-token verification is an external service. Retry its transient
    // refusal once; protocol timeouts and every other failure still fail the run.
    if (op === 'create' && !outcome.ok && outcome.code === 'J05')
      outcome = await this.send(op, args);
    assert.ok(outcome.ok, `${op} refused: ${outcome.ok ? '' : outcome.code}`);
    const value = outcome.value as unknown;
    if (value && typeof value === 'object') {
      if ('timeline' in value) this.view = value as RoomView;
      else if ('room' in value) this.view = (value as { room: RoomView }).room;
    }
    return outcome.value;
  }

  async refused<Name extends OpName>(op: Name, args?: ArgsOf<Name>): Promise<string> {
    const outcome = await this.send(op, args);
    assert.equal(outcome.ok, false, `${op} should be refused`);
    return outcome.ok ? '' : outcome.code;
  }

  async next<Kind extends RoomEvent['ev']>(
    ev: Kind,
    within = 2_000,
  ): Promise<Extract<RoomEvent, { ev: Kind }>> {
    for (let waited = 0; waited <= within; waited += 20) {
      const at = this.events.findIndex((event) => event.ev === ev);
      if (at >= 0) return this.events.splice(at, 1)[0] as Extract<RoomEvent, { ev: Kind }>;
      await delay(20);
    }
    throw new Error(`No ${ev} event`);
  }
}

function upgradeStatus(url: string, origin: string): Promise<number | undefined> {
  return new Promise((resolve, reject) => {
    const request = httpRequest(
      url,
      { headers: { Upgrade: 'websocket', Connection: 'Upgrade', Origin: origin } },
      (response) => {
        response.resume();
        resolve(response.statusCode);
      },
    );
    request.on('error', reject);
    request.end();
  });
}

try {
  // --- private service admission --------------------------------------------
  const initial = await admin();
  assert.deepEqual(initial.policy, { mode: 'private', callsEnabled: true });
  const approved = await admin({ do: 'issue', label: 'Integration tester', days: 1 });
  assert.equal(typeof approved.pass, 'string');
  testerPass = approved.pass as string;
  const outsider = await fetch(`${base}/api/access`);
  assert.equal(((await outsider.json()) as { allowed: boolean }).allowed, false);
  assert.equal((await fetch(`${base}/downloads/not-prepared.zip`)).status, 401);
  // A clean checkout has no release metadata; a developer may have prepared
  // release packages already. Validate either explicit absence or the stamp.
  const buildResponse = await fetch(`${base}/api/extension/build`);
  if (buildResponse.status === 200) {
    const build = (await buildResponse.json()) as { commit: string; time: number };
    if (build.commit === 'local') assert.equal(build.time, 0);
    else {
      assert.match(build.commit, /^[a-f0-9]{7,40}$/);
      assert.ok(Number.isSafeInteger(build.time) && build.time > 0);
    }
  } else assert.equal(buildResponse.status, 404);
  assert.equal(await upgradeStatus(roomUrl(code), base), 401);
  const leakedLink = await fetch(`${base}/api/access?pass=${encodeURIComponent(testerPass)}`);
  assert.equal(
    ((await leakedLink.json()) as { allowed: boolean }).allowed,
    false,
    'URL credentials must not authorize',
  );
  const authorized = await fetch(`${base}/api/access`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pass: testerPass }),
  });
  assert.equal(((await authorized.json()) as { allowed: boolean }).allowed, true);
  assert.match(authorized.headers.get('Set-Cookie') ?? '', /HttpOnly; SameSite=Strict/);
  const cookie = authorized.headers.get('Set-Cookie')!.split(';')[0]!;
  const cookieAuth = await fetch(`${base}/api/access`, { headers: { Cookie: cookie } });
  assert.equal(((await cookieAuth.json()) as { allowed: boolean }).allowed, true);
  for (const typed of ['Local-Code-1', 'local-code-1', 'LOCAL-CODE-1']) {
    const named = await fetch(`${base}/api/access`, { headers: { [ACCESS_HEADER]: typed } });
    assert.equal(((await named.json()) as { allowed: boolean }).allowed, true, typed);
  }
  const unlisted = await fetch(`${base}/api/access`, { headers: { [ACCESS_HEADER]: 'Team' } });
  assert.equal(((await unlisted.json()) as { allowed: boolean }).allowed, false);
  const approvedDownload = await fetch(`${base}/downloads/not-prepared.zip`, {
    headers: { [ACCESS_HEADER]: testerPass },
  });
  assert.equal(approvedDownload.status, 404);
  assert.equal(approvedDownload.headers.get('Cache-Control'), 'private, no-store');
  const listed = await admin();
  assert.ok(
    !JSON.stringify(listed).includes(testerPass),
    'The owner list never returns bearer passes',
  );
  const badAdmin = await fetch(`${base}/api/admin/access`, {
    headers: { Authorization: 'Bearer invalid' },
  });
  assert.equal(badAdmin.status, 401);
  const oversized = await fetch(`${base}/api/access`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pass: 'x'.repeat(3000) }),
  });
  assert.equal(oversized.status, 401);
  // Approved users may reopen several tabs or reconnect from one household IP.
  // Their status checks must not spend the failed-pass guessing budget.
  for (let check = 0; check < 25; check++) {
    const allowed = await fetch(`${base}/api/access`, { headers: { [ACCESS_HEADER]: testerPass } });
    assert.equal(allowed.status, 200, 'Approved status checks must not hit the guessing limit');
    assert.equal(((await allowed.json()) as { allowed: boolean }).allowed, true);
  }
  let lastFailed = 0;
  for (let guess = 0; guess < 21; guess++) {
    const wrong = await fetch(`${base}/api/access`, {
      headers: { [ACCESS_HEADER]: 'Wrong-Code-1' },
    });
    lastFailed = wrong.status;
  }
  assert.equal(lastFailed, 429, 'Invalid passes remain rate limited');
  const stillAllowed = await fetch(`${base}/api/access`, {
    headers: { [ACCESS_HEADER]: testerPass },
  });
  assert.equal(stillAllowed.status, 200, 'A bad-pass burst must not lock out approved testers');
  console.log(
    'PASS: private by default, approved passes, protected downloads, cookies and bounded authentication.',
  );

  // --- routes ---------------------------------------------------------------
  assert.equal((await fetch(base)).status, 200);
  assert.equal(
    ((await (await fetch(`${base}/api/health`)).json()) as { app: string }).app,
    'WatchSesh',
  );
  assert.equal((await fetch(roomUrl('INVALID'))).status, 400);
  assert.equal((await fetch(roomUrl(code))).status, 426);
  assert.equal((await fetch(`${base}/parties/main/${code}`)).status, 404);
  assert.equal(await upgradeStatus(roomUrl(code), 'https://untrusted.example'), 403);

  // Browsers preflight without a token before any call reaches the room.
  const corsCallUrl = `${roomUrl(code)}/call/generate-ice-servers`;
  for (const scheme of ['safari-web-extension', 'chrome-extension', 'moz-extension']) {
    const origin = `${scheme}://12345678-abcd`;
    const headers = { Origin: origin, [ACCESS_HEADER]: testerPass };
    const preflight = await fetch(corsCallUrl, {
      method: 'OPTIONS',
      headers: {
        ...headers,
        'Access-Control-Request-Method': 'GET',
        'Access-Control-Request-Headers': 'authorization',
      },
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), origin);
    const unauthenticated = await fetch(corsCallUrl, { headers });
    assert.equal(unauthenticated.status, 401);
    assert.equal(unauthenticated.headers.get('Access-Control-Allow-Origin'), origin);
    assert.equal(((await unauthenticated.json()) as { errorCode: string }).errorCode, 'C09');
  }
  const refusedCall = await fetch(corsCallUrl, {
    headers: { Origin: 'https://untrusted.example' },
  });
  assert.equal(refusedCall.status, 403);
  assert.equal(refusedCall.headers.get('Access-Control-Allow-Origin'), null);

  const browserCheck = await fetch(`${base}/check`);
  assert.equal(browserCheck.status, 200);
  assert.match(browserCheck.headers.get('content-type') ?? '', /text\/html/);
  const checkPolicy = browserCheck.headers.get('content-security-policy') ?? '';
  assert.match(checkPolicy, /frame-ancestors .*https:\/\/www.youtube.com/);
  assert.doesNotMatch(checkPolicy, /frame-ancestors \*/);

  // --- create ---------------------------------------------------------------
  const lobby = await new Client().open();
  const anonymous = await new Client().open();
  const created = await lobby.ok('create', { ...sesh, name: 'Alex' });
  assert.equal(created.members.length, 0);
  assert.equal(created.timeline.by, null);
  assert.equal(await anonymous.refused('create', { ...sesh, name: 'Other' }), 'J10');
  // Creating needs a browser check.
  const bot = await new Client(newSeshCode()).open();
  assert.equal(await bot.refused('create', { ...sesh, name: 'Bot', proof: '' }), 'S03');

  // --- two players ----------------------------------------------------------
  const a = await new Client().open();
  const b = await new Client().open();
  const joinA = await a.ok('join', { code, name: 'Alex', roundTrip: 40 });
  const joinB = await b.ok('join', { code: code.toLowerCase(), name: 'Sam' });
  assert.equal(joinB.room.members.length, 2);
  assert.ok(joinB.room.rev > joinA.room.rev);
  await lobby.next('room');
  await lobby.next('room');
  await a.next('room');

  // An older installed extension may still send reports. Only joined members get an ACK.
  const diagnostics = {
    browser: 'safari',
    build: '0.0.0.diagnostics-v1',
    events: [{ code: 'SEEK_TIMEOUT', count: 1, total: 5000, max: 5000 }],
  } as const;
  assert.equal(await anonymous.refused('diagnostics', diagnostics), 'J09');
  assert.equal(await lobby.refused('diagnostics', diagnostics), 'J09');
  const diagnosticsBefore = await lobby.ok('watch', { code, name: 'Alex' });
  const previousEvents = [a.events.length, b.events.length, lobby.events.length];
  await a.ok('diagnostics', diagnostics);
  await a.ok('diagnostics', diagnostics);
  const diagnosticsAfter = await lobby.ok('watch', { code, name: 'Alex' });
  assert.deepEqual(diagnosticsAfter, diagnosticsBefore);
  assert.deepEqual([a.events.length, b.events.length, lobby.events.length], previousEvents);

  // Only the sender's authenticated seat can edit its profile.
  assert.equal(await anonymous.refused('profile', { name: 'Imposter', avatar: 'ghost' }), 'J09');
  // Naming another member is refused outright, not stripped.
  assert.equal(
    await a.refused('profile', { name: 'Alex New', avatar: 'fox', id: joinB.memberId }),
    'S03',
  );
  const changedProfile = await a.ok('profile', { name: 'Alex New', avatar: 'fox' });
  assert.equal(
    changedProfile.members.find((member) => member.id === joinA.memberId)?.name,
    'Alex New',
  );
  assert.equal(
    changedProfile.members.find((member) => member.id === joinA.memberId)?.avatar,
    'fox',
  );
  assert.equal(changedProfile.members.find((member) => member.id === joinB.memberId)?.name, 'Sam');
  const profileBroadcast = (await b.next('room')).room;
  assert.equal(profileBroadcast.rev, changedProfile.rev);
  assert.equal(changedProfile.timeline.seq, profileBroadcast.timeline.seq);
  await a.ok('profile', { name: 'Alex', avatar: null });
  await b.next('room');
  await a.next('room');
  await a.next('room');
  // Other test clients also receive the two profile updates.
  await lobby.next('room');
  await lobby.next('room');

  // Photos travel once, never inside room updates.
  const photo = 'data:image/jpeg;base64,/9j/4AAQ';
  const withPhoto = await a.ok('profile', { name: 'Alex', avatar: photo });
  assert.equal(withPhoto.members.find((member) => member.id === joinA.memberId)?.avatar, null);
  // Only the photo changed, so nobody gets a room update for it.
  assert.deepEqual((await b.next('photos')).photos, { [joinA.memberId]: photo });
  assert.deepEqual((await a.next('photos')).photos, { [joinA.memberId]: photo });
  await lobby.next('photos');
  assert.equal(b.events.length + a.events.length, 0, 'a photo change sends no room view');
  const rejoinB = await b.ok('join', { code, name: 'Sam', token: joinB.token });
  assert.deepEqual(rejoinB.photos, { [joinA.memberId]: photo });
  joinB.token = rejoinB.token;
  await a.ok('profile', { name: 'Alex', avatar: null });
  assert.deepEqual((await b.next('photos')).photos, { [joinA.memberId]: null });
  await a.next('photos');
  await lobby.next('photos');
  a.events = [];
  b.events = [];
  lobby.events = [];

  const { now } = await a.ok('time');
  assert.ok(Math.abs(now - Date.now()) < 1_000);

  const play = {
    mediaId: '81234567',
    title: 'Shared film',
    pos: 123,
    playing: true,
    rolling: true,
    at: Date.now(),
  };
  assert.equal(await lobby.refused('intent', play), 'J09');
  assert.equal(await anonymous.refused('intent', play), 'J09');
  const mine = await a.ok('intent', play);
  // A jump cues: everyone holds at the start point until they've seeked there.
  const cued = (await b.next('room')).room;
  assert.deepEqual(cued.timeline, mine.timeline);
  assert.equal(cued.timeline.hold, true);
  assert.ok(Math.abs(cued.timeline.pos - 123) < 1);
  assert.equal(cued.timeline.title, 'Shared film');
  await lobby.next('room');
  assert.equal(a.events.length, 0, 'the sender is not told its own change');
  const timelinesBefore = b.timelines;
  await a.ok('ready', { seq: cued.timeline.seq });
  const readySentAt = Date.now();
  await b.ok('ready', { seq: cued.timeline.seq });
  // Exercise a client that reads after the minimum scheduled lead has elapsed.
  await delay(START_LEAD.min + 25);
  // Then it starts on a shared instant ahead.
  const started = (await a.next('room')).room;
  assert.deepEqual((await b.next('room')).room, started);
  assert.equal(b.timelines, timelinesBefore + 1, 'a start sends only the timeline');
  await lobby.next('room');
  assert.equal(started.timeline.rate, 1);
  // A slow client/CI runner can receive the replies after the scheduled start.
  // Check the server's actual scheduling guarantee relative to the request.
  assert.ok(started.timeline.at >= readySentAt + START_LEAD.min);
  assert.ok(started.timeline.at <= Date.now() + START_LEAD.max);
  assert.equal(started.timeline.pos, cued.timeline.pos);
  assert.equal(anonymous.events.length, 0, 'unadmitted sockets hear nothing');

  // --- a buffering player holds the room, then everyone starts together ------
  await b.ok('wait', { wait: 'buffering' });
  const held = (await a.next('room')).room;
  assert.equal(held.timeline.rate, 0);
  assert.equal(held.timeline.hold, true);
  assert.equal(held.members[1]?.wait, 'buffering');
  await b.next('room');
  await lobby.next('room');
  const recoverySentAt = Date.now();
  await b.ok('wait', { wait: null });
  const restarted = (await a.next('room')).room;
  assert.equal(restarted.timeline.rate, 1);
  assert.ok(restarted.timeline.at >= recoverySentAt + START_LEAD.min);
  assert.ok(restarted.timeline.at <= Date.now() + START_LEAD.max);
  await b.next('room');
  await lobby.next('room');

  // --- chat -----------------------------------------------------------------
  await lobby.ok('chat', { text: '<img src=x onerror=alert(1)> Hello!' });
  const fromLobby = (await b.next('chat')).line;
  assert.equal(fromLobby.name, 'Alex');
  assert.equal(fromLobby.from, null);
  assert.equal((await a.next('chat')).line.text, '<img src=x onerror=alert(1)> Hello!');
  await lobby.next('chat');
  await b.ok('chat', { text: 'From the couch' });
  assert.equal((await a.next('chat')).line.from, joinB.memberId);
  await b.next('chat');
  await lobby.next('chat');
  assert.equal(await anonymous.refused('chat', { text: 'unauthorized' }), 'J09');

  // --- host-only control ----------------------------------------------------
  assert.equal(await b.refused('control', { control: 'host' }), 'J12');
  await a.ok('control', { control: 'host' });
  const locked = (await b.next('room')).room;
  assert.equal(locked.control, 'host');
  assert.equal(locked.hostId, joinA.memberId);
  await a.next('room');
  await lobby.next('room');
  assert.equal(await b.refused('intent', { ...play, at: Date.now() }), 'J12');
  await a.ok('control', { control: 'everyone' });
  await Promise.all([a.next('room'), b.next('room'), lobby.next('room')]);

  // --- joins, leaves and the player limit ------------------------------------
  const again = await b.ok('join', { code, name: 'Sam' });
  assert.equal(again.room.members.length, 2);
  // Joining hands over the conversation so far, oldest first.
  assert.deepEqual(
    again.chat.map((line) => line.text),
    ['<img src=x onerror=alert(1)> Hello!', 'From the couch'],
  );
  assert.notEqual(again.memberId, joinB.memberId);
  await delay(200);
  const visitor = await new Client().open();
  const watched = await visitor.ok('watch', { code, name: 'Lobby visitor' });
  assert.equal(watched.members.length, 2);
  assert.ok(watched.timeline.pos >= 123);
  await b.ok('leave');
  const replacement = await new Client().open();
  assert.equal((await replacement.ok('join', { code, name: 'Sam' })).room.members.length, 2);
  for (let i = 0; i < PLAYER_LIMIT - 2; i++)
    await (await new Client().open()).ok('join', { code, name: `Player ${i}` });
  assert.equal(
    await (await new Client().open()).refused('join', { code, name: 'Overflow' }),
    'J02',
  );

  // --- a lost player reclaims its spot, even in a full room -------------------
  a.socket.close();
  await delay(200);
  const first = await new Client().open();
  const firstBack = await first.ok('join', { code, name: 'Alex', token: joinA.token });
  assert.equal(firstBack.memberId, joinA.memberId);
  assert.equal(firstBack.room.members.length, PLAYER_LIMIT);
  assert.equal(firstBack.room.hostId, joinA.memberId);
  assert.notEqual(firstBack.token, joinA.token);
  // The answer to a rejoin can be lost with the connection, leaving the browser
  // with only the token it rejoined with: that one still works.
  first.socket.close();
  await delay(200);
  const retry = await new Client().open();
  const retried = await retry.ok('join', { code, name: 'Alex', token: joinA.token });
  assert.equal(retried.memberId, joinA.memberId);
  retry.socket.close();
  await delay(200);
  const back = await new Client().open();
  const resumed = await back.ok('join', { code, name: 'Alex', token: retried.token });
  assert.equal(resumed.memberId, joinA.memberId);
  assert.equal(resumed.room.members.length, PLAYER_LIMIT);
  // Tokens from before the last rejoin are gone for good.
  for (const old of [joinA.token, firstBack.token])
    assert.equal(
      await (await new Client().open()).refused('join', { code, name: 'Alex', token: old }),
      'J02',
    );

  // Hibernation keeps each socket's seat through a quiet stretch.
  await delay(2_500);
  back.socket.send('ping');
  for (let waited = 0; back.pongs === 0 && waited < 2_000; waited += 20) await delay(20);
  assert.equal(back.pongs, 1);
  // Playing on from where the room is needs no cue.
  const at = Date.now();
  await back.ok('intent', { ...play, pos: positionAt(resumed.room.timeline, at), at });
  await visitor.ok('chat', { text: 'Still connected' });
  console.log('PASS: routes, create, sync, holds, chat, control, limits, reclaim, hibernation.');

  // --- call signalling: extension only, members only, own sessions only ------
  const callUrl = `${roomUrl(code)}/call`;
  const extension = { Origin: 'chrome-extension://abcdefghijklmnop', [ACCESS_HEADER]: testerPass };
  const asAlex = { ...extension, Authorization: `Bearer ${resumed.token}` };
  const putState = async (headers: Record<string, string>, body: unknown) => {
    const response = await fetch(`${callUrl}/state`, {
      method: 'PUT',
      headers,
      body: JSON.stringify(body),
    });
    await response.body?.cancel();
    return response.status;
  };
  const website = await fetch(`${callUrl}/generate-ice-servers`, {
    headers: { Origin: base, Authorization: asAlex.Authorization },
  });
  assert.equal(website.status, 403);
  assert.equal(await putState(extension, null), 401);
  assert.equal(await putState(asAlex, { audio: 'nope' }), 400);
  const borrowed = {
    audio: { sessionId: 'someone-else', trackName: 't' },
    video: null,
    muted: false,
  };
  assert.equal(await putState(asAlex, borrowed), 403);
  assert.equal(await putState(asAlex, null), 200);
  const foreign = await fetch(`${callUrl}/sessions/someone-else/tracks/new`, {
    method: 'POST',
    headers: asAlex,
  });
  assert.equal(foreign.status, 403);
  // This dev server has no Realtime app configured.
  const unconfigured = await fetch(`${callUrl}/sessions/new`, { method: 'POST', headers: asAlex });
  assert.equal(unconfigured.status, 503);
  assert.equal(((await unconfigured.json()) as { errorCode: string }).errorCode, 'C01');
  console.log('PASS: call signalling access rules.');

  // --- independent YouTube room: two viewers, seek cue and local ad wait ------
  const youtubeCode = newSeshCode();
  const youtubeLobby = await new Client(youtubeCode).open();
  await youtubeLobby.ok('create', {
    ...sesh,
    service: 'youtube',
    mediaId: 'aqz-KE-bpKQ',
    name: 'YouTube host',
  });
  const youtubeA = await new Client(youtubeCode).open();
  const youtubeB = await new Client(youtubeCode).open();
  await youtubeA.ok('join', { code: youtubeCode, name: 'First' });
  const youtubeJoined = await youtubeB.ok('join', { code: youtubeCode, name: 'Second' });
  await youtubeA.next('room'); // Consume the second viewer's join before the seek assertions.
  youtubeA.events = [];
  youtubeB.events = [];
  const youtubeCue = await youtubeA.ok('intent', {
    mediaId: 'aqz-KE-bpKQ',
    title: 'YouTube fixture',
    pos: 42,
    playing: true,
    rolling: false,
    at: Date.now(),
  });
  assert.equal(youtubeCue.service, 'youtube');
  assert.equal(youtubeCue.timeline.hold, true);
  assert.equal((await youtubeB.next('room')).room.timeline.pos, 42);
  await youtubeA.ok('ready', { seq: youtubeCue.timeline.seq });
  await youtubeB.ok('ready', { seq: youtubeCue.timeline.seq });
  assert.equal((await youtubeA.next('room')).room.timeline.rate, 1);
  assert.equal((await youtubeB.next('room')).room.timeline.rate, 1);
  youtubeA.events = [];
  youtubeB.events = [];
  await youtubeB.ok('wait', { wait: 'ad' });
  const youtubeAdHold = (await youtubeA.next('room')).room;
  assert.equal(youtubeAdHold.timeline.hold, true);
  assert.equal(youtubeAdHold.members.find((m) => m.id === youtubeJoined.memberId)?.wait, 'ad');
  await youtubeB.ok('wait', { wait: null });
  const youtubeResumed = (await youtubeA.next('room')).room;
  assert.equal(youtubeResumed.timeline.hold, false);
  assert.equal(youtubeResumed.timeline.rate, 1);
  await youtubeA.ok('leave');
  await youtubeB.ok('leave');
  console.log('PASS: two-viewer YouTube room, seek cue and ad hold/resume.');

  // --- password admission and host moderation against the real Worker ---------
  // Respect the production-shaped connection limiter before the additional clients.
  await delay(60_000);
  const privateCode = newSeshCode();
  const privateHost = await new Client(privateCode).open();
  const privateRoom = await privateHost.ok('create', {
    ...sesh,
    name: 'Host',
    password: 'movie-night',
  });
  assert.equal(privateRoom.passwordProtected, true);
  assert.equal(JSON.stringify(privateRoom).includes('movie-night'), false);
  const hostSeat = await privateHost.ok('join', {
    code: privateCode,
    name: 'Host',
    password: 'movie-night',
  });
  const guest = await new Client(privateCode).open();
  assert.equal(await guest.refused('join', { code: privateCode, name: 'Guest' }), 'J15');
  assert.equal(
    await guest.refused('watch', { code: privateCode, name: 'Guest', password: 'wrong-password' }),
    'J15',
  );
  assert.equal(await guest.refused('chat', { text: 'not admitted' }), 'J09');
  const guestSeat = await guest.ok('join', {
    code: privateCode,
    name: 'Guest',
    password: 'movie-night',
    avatarColor: '#0088ff',
  });
  assert.equal(
    guestSeat.room.members.find((m) => m.id === guestSeat.memberId)?.avatarColor,
    '#0088ff',
  );
  assert.equal(await guest.refused('remove', { memberId: hostSeat.memberId }), 'J13');
  assert.equal(await guest.refused('password', { password: null }), 'J13');
  assert.equal(await privateHost.refused('remove', { memberId: hostSeat.memberId }), 'J09');
  const reconnected = await new Client(privateCode).open();
  const backInPrivate = await reconnected.ok('join', {
    code: privateCode,
    name: 'Guest',
    token: guestSeat.token,
  });
  privateHost.events = [];
  await privateHost.ok('chat', { text: 'Thread root' });
  const threadRoot = (await privateHost.next('chat')).line;
  await reconnected.ok('chat', { text: 'First reply', replyTo: threadRoot.id });
  const threadReply = (await privateHost.next('chat')).line;
  assert.deepEqual(threadReply.replyTo, {
    id: threadRoot.id,
    name: threadRoot.name,
    text: threadRoot.text,
  });
  await reconnected.ok('chat', { text: 'Nested reply', replyTo: threadReply.id });
  assert.deepEqual((await privateHost.next('chat')).line.replyTo, {
    id: threadReply.id,
    name: threadReply.name,
    text: threadReply.text,
  });
  assert.equal(
    await reconnected.refused('chat', { text: 'Invalid reply', replyTo: 'not-a-message' }),
    'J17',
  );
  await privateHost.ok('remove', { memberId: guestSeat.memberId });
  await reconnected.next('removed');
  const removedCall = await fetch(`${roomUrl(privateCode)}/call/state`, {
    method: 'PUT',
    headers: {
      Origin: 'chrome-extension://test',
      [ACCESS_HEADER]: testerPass,
      Authorization: `Bearer ${backInPrivate.token}`,
      'Content-Type': 'application/json',
    },
    body: 'null',
  });
  assert.equal(removedCall.status, 401);
  const oldToken = await new Client(privateCode).open();
  assert.equal(
    await oldToken.refused('join', {
      code: privateCode,
      name: 'Guest',
      token: backInPrivate.token,
      password: 'movie-night',
    }),
    'J09',
  );
  await privateHost.ok('password', { password: 'new-secret' });
  const invitee = await new Client(privateCode).open();
  assert.equal(
    await invitee.refused('watch', { code: privateCode, name: 'Viewer', password: 'movie-night' }),
    'J15',
  );
  assert.equal(
    (await invitee.ok('watch', { code: privateCode, name: 'Viewer', password: 'new-secret' }))
      .passwordProtected,
    true,
  );
  await privateHost.ok('password', { password: null });
  const noPassword = await new Client(privateCode).open();
  assert.equal(
    (await noPassword.ok('watch', { code: privateCode, name: 'Viewer' })).passwordProtected,
    false,
  );
  await privateHost.ok('password', { password: 'locked-again' });
  const guessing = await new Client(privateCode).open();
  let limited = false;
  for (let attempt = 0; attempt < 6; attempt++) {
    const refusal = await guessing.refused('watch', {
      code: privateCode,
      name: 'Guessing',
      password: 'incorrect',
    });
    if (refusal === 'J16') {
      limited = true;
      break;
    }
    assert.equal(refusal, 'J15');
  }
  assert.equal(limited, true, 'password guessing must be bounded per connection');
  // One guesser never locks anyone else out.
  const friend = await new Client(privateCode).open();
  await friend.ok('watch', { code: privateCode, name: 'Friend', password: 'locked-again' });
  const hostBack = await new Client(privateCode).open();
  await hostBack.ok('join', { code: privateCode, name: 'Host', token: hostSeat.token });
  await hostBack.ok('leave');
  console.log(
    'PASS: protected invites, bounded guessing, token reconnect, flat replies, host-only removal and revoked call access.',
  );

  // --- the room's own alarm releases a player that never clears its wait ------
  back.events = [];
  await back.ok('wait', { wait: 'buffering' });
  assert.equal((await back.next('room')).room.timeline.hold, true);
  const released = (await back.next('room', WAIT_LIMIT.buffering + 2_000)).room;
  assert.equal(released.timeline.rate, 1);
  assert.equal(released.members.find((m) => m.id === resumed.memberId)?.wait, null);
  console.log('PASS: the room releases a frozen player by itself.');

  // Revocation applies to already joined members, not just new downloads.
  await admin({ do: 'revoke', id: approved.id });
  const revoked = await fetch(`${base}/api/access`, { headers: { [ACCESS_HEADER]: testerPass } });
  assert.equal(((await revoked.json()) as { allowed: boolean }).allowed, false);
  // The room is told, so the member is out without sending anything more.
  for (
    let elapsed = 0;
    back.socket.readyState !== WebSocket.CLOSED && elapsed < 3_000;
    elapsed += 20
  )
    await delay(20);
  assert.equal(
    back.socket.readyState,
    WebSocket.CLOSED,
    'Revoked members must lose active room access',
  );
  await admin({ do: 'configure', policy: { mode: 'maintenance', callsEnabled: false } });
  assert.equal((await fetch(`${base}/api/access`)).status, 503);
  assert.equal(
    (
      await fetch(`${base}/downloads/not-prepared.zip`, {
        headers: { [ACCESS_HEADER]: testerPass },
      })
    ).status,
    503,
  );
  assert.equal((await fetch(base)).status, 200, 'Maintenance keeps the public demo available');
  await admin({ do: 'configure', policy: { mode: 'private', callsEnabled: true } });
  console.log(
    'PASS: revocation ejects existing room access and maintenance closes admissions while the demo stays public.',
  );
} finally {
  for (const client of clients) {
    client.socket.close();
    client.requests.failAll('N02');
  }
}
