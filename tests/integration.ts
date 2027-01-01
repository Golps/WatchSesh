import assert from 'node:assert/strict';
import { request as httpRequest } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import {
  newSeshCode,
  PLAYER_LIMIT,
  positionAt,
  playbackSource,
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
const adminKey = process.env['TEST_SERVICE_ADMIN_KEY'];
assert.ok(
  adminKey,
  'Run pnpm test:integration for an isolated, locally authenticated test server.',
);
assert.ok(
  ['localhost', '127.0.0.1'].includes(new URL(base).hostname),
  'Integration controls only run locally.',
);
const admin = async (command?: unknown, instance = base, key = adminKey) => {
  assert.ok(
    ['localhost', '127.0.0.1'].includes(new URL(instance).hostname),
    'Isolated Worker required',
  );
  const response = await fetch(`${instance}/api/admin/access`, {
    method: command ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    ...(command ? { body: JSON.stringify(command) } : {}),
  });
  assert.equal(response.status, 200, 'Local service control failed');
  return response.json() as Promise<Record<string, unknown>>;
};
async function issueRoom(instance = base, key = adminKey) {
  const grant = await admin({ do: 'createRoom' }, instance, key);
  if (typeof grant.code !== 'string' || typeof grant.proof !== 'string')
    throw new Error('Missing room grant');
  return { code: grant.code, proof: grant.proof };
}
const { code, proof } = await issueRoom();
const roomUrl = (room: string, instance = base) => `${instance}/parties/rooms/${room}`;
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

  constructor(room = code, instance = base) {
    clients.push(this);
    this.socket = new WebSocket(roomUrl(room, instance).replace(/^http/, 'ws'));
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
    const outcome = await this.send(op, args);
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
  const initial = await admin();
  assert.equal((initial.policy as { mode: string }).mode, 'private');
  const callsEnabled = (initial.policy as { callsEnabled: boolean }).callsEnabled;
  const available = await fetch(base + '/api/access');
  assert.equal(((await available.json()) as { allowed: boolean }).allowed, true);
  assert.equal((await fetch(base + '/downloads/not-prepared.zip')).status, 404);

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
    const headers = { Origin: origin };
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
    assert.equal(unauthenticated.status, callsEnabled ? 401 : 503);
    assert.equal(unauthenticated.headers.get('Access-Control-Allow-Origin'), origin);
    assert.equal(
      ((await unauthenticated.json()) as { errorCode: string }).errorCode,
      callsEnabled ? 'C09' : 'C12',
    );
  }
  const refusedCall = await fetch(corsCallUrl, {
    headers: { Origin: 'https://untrusted.example' },
  });
  assert.equal(refusedCall.status, 403);
  assert.equal(refusedCall.headers.get('Access-Control-Allow-Origin'), null);

  // --- create ---------------------------------------------------------------
  const lobby = await new Client().open();
  const anonymous = await new Client().open();
  const created = await lobby.ok('create', { ...sesh, name: 'Alex' });
  assert.equal(created.members.length, 0);
  assert.equal(created.timeline.by, null);
  assert.equal(await anonymous.refused('create', { ...sesh, name: 'Other' }), 'J10');
  // Only a current grant can create the specified room.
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
  const overflow = await new Client().open();
  assert.equal(await overflow.refused('join', { code, name: 'Overflow' }), 'J02');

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
    assert.equal(await overflow.refused('join', { code, name: 'Alex', token: old }), 'J02');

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
  const extension = { Origin: 'chrome-extension://abcdefghijklmnop' };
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
  assert.equal(await putState(asAlex, borrowed), callsEnabled ? 403 : 503);
  assert.equal(await putState(asAlex, null), 200);
  const foreign = await fetch(`${callUrl}/sessions/someone-else/tracks/new`, {
    method: 'POST',
    headers: asAlex,
  });
  assert.equal(foreign.status, callsEnabled ? 403 : 503);
  if (!callsEnabled) {
    const disabled = await fetch(callUrl + '/sessions/new', { method: 'POST', headers: asAlex });
    assert.equal(disabled.status, 503);
    assert.equal(((await disabled.json()) as { errorCode: string }).errorCode, 'C12');
  }
  console.log('PASS: call signalling access rules.');

  // A solo wait stays local until another player needs the shared timeline.
  // Exercise both admission and token reclaim on a real room and sockets.
  // Give this independent scenario its own admission quota, just as two self-hosts have.
  const overlapOrigin = process.env['TEST_OTHER_URL'];
  const overlapKey = process.env['TEST_OTHER_SERVICE_ADMIN_KEY'];
  assert.ok(overlapOrigin && overlapKey, 'Run with two isolated test Workers');
  const { code: overlapCode, proof: overlapProof } = await issueRoom(overlapOrigin, overlapKey);
  const overlapLobby = await new Client(overlapCode, overlapOrigin).open();
  await overlapLobby.ok('create', {
    ...sesh,
    pos: 25,
    playing: true,
    name: 'Owner',
    proof: overlapProof,
  });
  const waitingPlayer = await new Client(overlapCode, overlapOrigin).open();
  const waitingSeat = await waitingPlayer.ok('join', { code: overlapCode, name: 'Viewer A' });
  await waitingPlayer.ok('wait', { wait: 'ad' });
  const solo = (await waitingPlayer.next('room')).room;
  assert.equal(solo.timeline.rate, 1);
  const overlapGuest = await new Client(overlapCode, overlapOrigin).open();
  const overlapGuestSeat = await overlapGuest.ok('join', { code: overlapCode, name: 'Viewer B' });
  assert.equal(overlapGuestSeat.room.timeline.hold, true);
  assert.equal(overlapGuestSeat.room.timeline.rate, 0);
  assert.equal(overlapGuestSeat.room.timeline.by, waitingSeat.memberId);
  assert.deepEqual(
    (await waitingPlayer.next('room')).room.timeline,
    overlapGuestSeat.room.timeline,
  );
  await overlapGuest.ok('wait', { wait: 'buffering' });
  await waitingPlayer.next('room');
  await waitingPlayer.ok('wait', { wait: null });
  assert.equal((await waitingPlayer.next('room')).room.timeline.hold, true);
  overlapGuest.socket.close();
  const withoutGuest = (await waitingPlayer.next('room')).room;
  assert.equal(withoutGuest.timeline.rate, 1);
  await waitingPlayer.ok('wait', { wait: 'buffering' });
  // Until a dropout, sync still sees a second viewer. Keep the movie at
  // the start of this wait even if the decoder recovers before the rejoin.
  const duringBlip = (await waitingPlayer.next('room')).room.timeline;
  assert.equal(duringBlip.hold, true);
  const overlapReplacement = await new Client(overlapCode, overlapOrigin).open();
  const reclaimed = await overlapReplacement.ok('join', {
    code: overlapCode,
    // A name change is visible even when the hold survives the reconnect unchanged.
    name: 'Viewer B returned',
    token: overlapGuestSeat.token,
  });
  assert.equal(reclaimed.memberId, overlapGuestSeat.memberId);
  assert.equal(reclaimed.room.members.length, 2);
  assert.deepEqual(reclaimed.room.timeline, duringBlip);
  assert.equal(
    reclaimed.room.members.find((m) => m.id === waitingSeat.memberId)?.wait,
    'buffering',
  );
  assert.deepEqual((await waitingPlayer.next('room')).room.timeline, reclaimed.room.timeline);
  await waitingPlayer.ok('leave');
  const afterDeparture = (await overlapReplacement.next('room')).room;
  assert.equal(afterDeparture.timeline.hold, false);
  assert.equal(afterDeparture.timeline.rate, 1);
  await overlapReplacement.ok('leave');
  console.log(
    'PASS: admission during a solo ad, concurrent buffer, reconnect during a solo buffer, and departure.',
  );

  // --- independent YouTube room: two viewers, seek cue and local ad wait ------
  // The ten-player room and its reconnects use most of the first Worker's socket quota.
  const { code: youtubeCode, proof: youtubeProof } = await issueRoom(overlapOrigin, overlapKey);
  const youtubeLobby = await new Client(youtubeCode, overlapOrigin).open();
  await youtubeLobby.ok('create', {
    ...sesh,
    proof: youtubeProof,
    service: 'youtube',
    mediaId: 'aqz-KE-bpKQ',
    name: 'YouTube host',
  });
  const youtubeA = await new Client(youtubeCode, overlapOrigin).open();
  const youtubeB = await new Client(youtubeCode, overlapOrigin).open();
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
  assert.equal((await youtubeB.next('room')).room.timeline.hold, true);
  assert.equal(youtubeAdHold.timeline.hold, true);
  assert.equal(youtubeAdHold.members.find((m) => m.id === youtubeJoined.memberId)?.wait, 'ad');
  await youtubeB.ok('wait', { wait: null });
  const youtubeResumed = (await youtubeA.next('room')).room;
  assert.equal((await youtubeB.next('room')).room.timeline.seq, youtubeResumed.timeline.seq);
  assert.equal(youtubeResumed.timeline.hold, false);
  assert.equal(youtubeResumed.timeline.rate, 1);
  // A guest paused the first video before the host picked another one. Delay its
  // delivery across the switch, and again across a deliberate return to the first title.
  const original = playbackSource(youtubeResumed);
  const guestPause = {
    source: original,
    mediaId: original.mediaId,
    pos: 51,
    playing: false,
    rolling: false,
    at: Date.now(),
  };
  const switched = await youtubeA.ok('intent', { ...guestPause, mediaId: 'M7lc1UVf-VE', pos: 11 });
  assert.equal(switched.timeline.mediaId, 'M7lc1UVf-VE');
  assert.deepEqual((await youtubeB.next('room')).room.timeline, switched.timeline);
  assert.deepEqual((await youtubeB.ok('intent', guestPause)).timeline, switched.timeline);
  const returned = await youtubeA.ok('intent', {
    ...guestPause,
    source: playbackSource(switched),
    pos: 17,
  });
  assert.equal(returned.timeline.mediaId, original.mediaId);
  assert.deepEqual((await youtubeB.next('room')).room.timeline, returned.timeline);
  assert.deepEqual((await youtubeB.ok('intent', guestPause)).timeline, returned.timeline);
  const press = { ...guestPause, source: playbackSource(returned), pressId: crypto.randomUUID() };
  const paused = await youtubeB.ok('intent', press);
  assert.equal(paused.timeline.pos, 51);
  assert.equal(paused.timeline.pressId, press.pressId);
  const queuedPlay = {
    ...press,
    afterSeq: paused.timeline.seq,
    pressId: crypto.randomUUID(),
    playing: true,
  };
  const playing = await youtubeB.ok('intent', queuedPlay);
  assert.equal(playing.timeline.rate, 1);
  assert.equal(playing.timeline.pressId, queuedPlay.pressId);
  const duplicate = await youtubeB.ok('intent', queuedPlay);
  assert.equal(duplicate.timeline.seq, playing.timeline.seq);
  assert.equal(duplicate.timeline.pressId, queuedPlay.pressId);
  youtubeB.events = [];
  await youtubeA.ok('wait', { wait: 'ad' });
  const ad = (await youtubeB.next('room')).room;
  assert.equal(ad.timeline.hold, true);
  assert.equal(ad.timeline.pressId, undefined);
  const stalePause = { ...press, afterSeq: playing.timeline.seq, pressId: crypto.randomUUID() };
  assert.deepEqual((await youtubeB.ok('intent', stalePause)).timeline, ad.timeline);
  await youtubeA.ok('leave');
  await youtubeB.ok('leave');
  console.log(
    'PASS: two-viewer YouTube room, seek cue, ad hold/resume, rapid toggles and stale controls across title changes.',
  );

  // --- password admission and host moderation against the real Worker ---------
  // Respect the production-shaped connection limiter before the additional clients.
  await delay(60_000);
  const { code: privateCode, proof: privateProof } = await issueRoom();
  const privateHost = await new Client(privateCode).open();
  const privateRoom = await privateHost.ok('create', {
    ...sesh,
    proof: privateProof,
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
    from: threadRoot.from,
    name: threadRoot.name,
    text: threadRoot.text,
  });
  await reconnected.ok('chat', { text: 'Nested reply', replyTo: threadReply.id });
  assert.deepEqual((await privateHost.next('chat')).line.replyTo, {
    id: threadReply.id,
    from: threadReply.from,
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

  await admin({ do: 'configure', policy: { mode: 'maintenance', callsEnabled: false } });
  assert.equal((await fetch(base + '/api/access')).status, 503);
  assert.equal((await fetch(base + '/downloads/not-prepared.zip')).status, 404);
  assert.equal((await fetch(base)).status, 200);
  await admin({ do: 'configure', policy: { mode: 'private', callsEnabled } });
  console.log('PASS: maintenance stops new admissions and leaves the demo public.');
} finally {
  for (const client of clients) {
    client.socket.close();
    client.requests.failAll('N02');
  }
}
