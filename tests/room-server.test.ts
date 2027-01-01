import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CUE_LIMIT,
  DROP_OUT_AFTER,
  LIFETIME,
  OPEN_FOR,
  PLAYER_LIMIT,
  RECONNECT_GRACE,
  WAIT_LIMIT,
  openRoom,
  playbackSource,
  step,
  type ChatLine,
  type Joined,
  type Room,
  type RoomView,
} from '../packages/shared/src/index';
import { callBytesPerSecond, USAGE_REPORT_EVERY } from '../apps/server/src/call-usage';
import {
  newSeat,
  SILENT_AFTER,
  SOCKETS_PER_ROOM,
  WATCHERS_PER_ROOM,
} from '../apps/server/src/seat';
import { FakeSocket, roomWith, type Inspect } from './helpers/fake-room';

const allowed: Inspect = async () => ({
  mode: 'private',
  callsEnabled: true,
});
const chatOnly: Inspect = async () => ({ mode: 'private', callsEnabled: false });

let nextId = 0;
const send = async (
  server: { onMessage(socket: never, frame: string): Promise<void> },
  socket: FakeSocket,
  op: string,
  args?: unknown,
) => {
  await server.onMessage(socket as never, JSON.stringify({ id: ++nextId, op, args }));
  return socket.sent.at(-1);
};

test('a site without a call provider scans for leftover sessions once per wake', async (t) => {
  const inspect = { now: chatOnly };
  const first = await roomWith(inspect);
  await first.ask();
  await first.settleAccess();
  // A new object restores the disabled policy and must still check for old sessions.
  const { server, socket, storage } = await roomWith(inspect, first.stored);
  const list = t.mock.method(storage, 'list');
  const frame = async (op: string, args?: unknown) =>
    assert.equal((await send(server, socket, op, args))?.['ok'], true);
  for (let i = 0; i < 10; i++) {
    await frame('time');
    await frame('chat', { text: 'Hello' });
    await frame('intent', { mediaId: '1', pos: i, playing: true, rolling: false, at: Date.now() });
    await frame('wait', { wait: 'buffering' });
    await frame('wait', { wait: null });
    await frame('measure', { roundTrip: 80 });
    await frame('ready', { seq: i + 1 });
  }
  assert.deepEqual(
    list.mock.calls.map((call) => call.arguments[0]?.prefix),
    ['call-session:', 'retired-call:'],
  );
});

test('a failed sweep retries, and re-disabling calls catches unadvertised sessions', async () => {
  const inspect = { now: chatOnly };
  const first = await roomWith(inspect);
  await first.ask();
  await first.settleAccess();
  first.stored.set('call-session:old', 'sam');
  const { ask, stored, storage, tellChanged, settleAccess } = await roomWith(inspect, first.stored);
  const put = storage.put;
  storage.put = async () => {
    throw new Error('storage unavailable');
  };
  await assert.rejects(ask(), /storage unavailable/);
  storage.put = put;
  await ask();
  assert.ok(stored.has('retired-call:old'));

  inspect.now = allowed;
  await tellChanged();
  await settleAccess();
  stored.set('call-session:new', 'sam');
  inspect.now = chatOnly;
  await tellChanged();
  await settleAccess();
  assert.ok(stored.has('retired-call:new'));
});

test('a configured provider can finish allocating a session after calls are disabled', async () => {
  const { ask, stored, settleAccess } = await roomWith({ now: chatOnly }, new Map(), {
    REALTIME_SFU_APP_ID: 'app',
    REALTIME_SFU_APP_TOKEN: 'token',
  });
  await ask();
  await settleAccess();
  stored.set('call-session:late', 'sam');
  await ask();
  assert.ok(stored.has('retired-call:late'));
});

test('whoever leaves the room has their call sessions closed, even without a goodbye', async () => {
  const { server, socket, stored } = await roomWith({ now: allowed });
  stored.set('call-session:sams-session', 'sam');
  stored.set('call-session:someone-elses', 'alex');
  assert.equal((await send(server, socket, 'leave'))?.['ok'], true);
  assert.ok(stored.has('retired-call:sams-session'));
  assert.equal(stored.has('retired-call:someone-elses'), false);
});

test('a full room makes space for a new connection by dropping one that never joined', async () => {
  const { server, sockets, socket } = await roomWith({ now: allowed });
  const now = Date.now();
  const pending = Array.from(
    { length: SOCKETS_PER_ROOM - 1 },
    (_, index) =>
      new FakeSocket({ ...newSeat(now), admitBy: now + 1_000 + index }, `pending-${index}`),
  );
  sockets.push(...pending);
  const newcomer = new FakeSocket(newSeat(now), 'newcomer');
  sockets.push(newcomer);
  await server.onConnect(newcomer as never);
  assert.equal(newcomer.closed, null);
  assert.equal(pending[0]!.closed, 'Room busy');
  assert.equal(pending[1]!.closed, null);
  assert.equal(socket.closed, null);
});

test('a room full of people who all joined or watch still turns a new connection away', async () => {
  const { server, sockets } = await roomWith({ now: allowed });
  const now = Date.now();
  for (let index = 0; index < SOCKETS_PER_ROOM - 1; index += 1)
    sockets.push(new FakeSocket({ ...newSeat(now), lobbyName: 'Viewer' }, `viewer-${index}`));
  const newcomer = new FakeSocket(newSeat(now), 'newcomer');
  sockets.push(newcomer);
  await server.onConnect(newcomer as never);
  assert.equal(newcomer.closed, 'J02');
});

test('website viewers are capped so players coming back always fit', async () => {
  const { server, sockets } = await roomWith({ now: allowed });
  const now = Date.now();
  const watch = { code: 'QA234DEFGH', name: 'Viewer' };
  for (let index = 0; index < WATCHERS_PER_ROOM; index += 1) {
    const viewer = new FakeSocket(newSeat(now), `viewer-${index}`);
    sockets.push(viewer);
    assert.equal((await send(server, viewer, 'watch', watch))?.['ok'], true);
  }
  const extra = new FakeSocket(newSeat(now), 'extra');
  sockets.push(extra);
  assert.deepEqual(await send(server, extra, 'watch', watch), {
    re: nextId,
    ok: false,
    code: 'J02',
  });
  // Someone already watching can ask again (a refresh of what they see).
  assert.equal((await send(server, sockets[1]!, 'watch', watch))?.['ok'], true);
});

test('a website viewer who went silent gives up their place only when it is needed', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  const { server, sockets } = await roomWith({ now: allowed });
  const watch = async (id: string) => {
    const viewer = new FakeSocket(newSeat(Date.now()), id);
    sockets.push(viewer);
    viewer.answeredAt = Date.now();
    return { viewer, reply: await send(server, viewer, 'watch', { code: 'QA234DEFGH', name: id }) };
  };
  const { viewer: asleep } = await watch('asleep');
  t.mock.timers.tick(SILENT_AFTER + 1);
  for (let index = 1; index < WATCHERS_PER_ROOM; index += 1) await watch(`awake-${index}`);
  assert.equal(asleep.closed, null);

  assert.equal((await watch('newcomer')).reply?.['ok'], true);
  assert.equal(asleep.closed, 'No answer');
  assert.equal((await watch('one too many')).reply?.['code'], 'J02');
});

test('a website viewer who reconnects takes over from their own dead connection', async () => {
  const { server, sockets } = await roomWith({ now: allowed });
  const watch = async (id: string) => {
    const viewer = new FakeSocket(newSeat(Date.now()), id);
    sockets.push(viewer);
    return { viewer, reply: await send(server, viewer, 'watch', { code: 'QA234DEFGH', name: id }) };
  };
  const other = await watch('someone-else');
  let last = await watch('phone');
  for (let unlock = 0; unlock < WATCHERS_PER_ROOM; unlock += 1) {
    const dead = last.viewer;
    last = await watch('phone');
    assert.equal(last.reply?.['ok'], true);
    assert.equal(dead.closed, 'Rejoined elsewhere');
  }
  assert.equal(last.viewer.closed, null);
  assert.equal(other.viewer.closed, null);
});

test('lobby admission anchors chat and rewatch returns only the missed lines', async () => {
  const { server, sockets, socket, stored } = await roomWith({ now: allowed });
  const watch = async (afterChat?: string | null) => {
    const viewer = new FakeSocket(newSeat(Date.now()), 'viewer');
    sockets.push(viewer);
    const response = await send(server, viewer, 'watch', {
      code: 'QA234DEFGH',
      name: 'Viewer',
      afterChat,
    });
    assert.equal(response?.['ok'], true);
    return {
      viewer,
      chat: (response!['value'] as { chat?: { cursor: string | null; lines: ChatLine[] } }).chat,
    };
  };
  await send(server, socket, 'chat', { text: 'before admission' });
  const prior = (stored.get('chat') as ChatLine[])[0]!;
  const initial = await watch();
  assert.deepEqual(initial.chat, { cursor: prior.id, lines: [] });
  initial.viewer.close(1006, '');
  await send(server, socket, 'chat', { text: 'first missed' });
  await send(server, socket, 'chat', { text: 'second missed' });
  const recent = stored.get('chat') as ChatLine[];
  const resumed = await watch(prior.id);
  assert.deepEqual(resumed.chat, { cursor: recent.at(-1)!.id, lines: recent.slice(1) });
  assert.deepEqual((await watch(resumed.chat?.cursor)).chat, {
    cursor: recent.at(-1)!.id,
    lines: [],
  });
  // Fill the retained window while this guest is disconnected.
  for (let index = 0; index <= 50; index++)
    assert.equal((await send(server, socket, 'chat', { text: String(index) }))?.['ok'], true);
  const retained = stored.get('chat') as ChatLine[];
  assert.equal(retained.length, 50);
  assert.equal(retained[0]?.text, '1');
  for (const cursor of [prior.id, null])
    assert.deepEqual((await watch(cursor)).chat, { cursor: retained.at(-1)!.id, lines: retained });
});

test('a full room reserves the tenth seat and keeps all ten players on one clock', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 100_000 });
  const { server, socket: host, sockets, stored } = await roomWith({ now: allowed });
  const room = () => (stored.get('sesh') as { room: Room }).room;
  const join = (peer: FakeSocket, token?: string) =>
    send(server, peer, 'join', { code: 'QA234DEFGH', name: peer.id, token });
  const connect = async (name: string) => {
    const peer = new FakeSocket(newSeat(Date.now()), name);
    sockets.push(peer);
    await server.onConnect(peer as never);
    return peer;
  };
  const players = [host];
  for (let i = 1; i <= 8; i++) {
    const guest = await connect(`Guest ${i}`);
    assert.equal((await join(guest))?.['ok'], true);
    players.push(guest);
  }
  // Both requests arrive before the tenth player's join finishes storing.
  const last = await connect('Guest 9');
  const extra = await connect('Extra');
  const [accepted, refused] = await Promise.all([join(last), join(extra)]);
  assert.ok(accepted?.['ok']);
  assert.equal(refused?.['code'], 'J02');
  assert.equal(extra.state.memberId, null);
  const { memberId, token } = accepted['value'] as { memberId: string; token: string };
  last.readyState = 3;
  await server.onClose(last as never);
  assert.equal((await join(extra))?.['code'], 'J02');
  const back = await connect('Returning');
  assert.equal((await join(back, token))?.['ok'], true);
  assert.equal(back.state.memberId, memberId);
  assert.equal(room().members.length, PLAYER_LIMIT);
  players.push(back);

  // The last acknowledgement and the slowest link both matter, even after a rejoin.
  await send(server, back, 'measure', { roundTrip: 1_200 });
  await send(server, host, 'intent', {
    mediaId: '1',
    pos: 90,
    playing: true,
    rolling: false,
    at: Date.now(),
  });
  const { seq } = room().timeline;
  for (const peer of players.slice(0, -1)) await send(server, peer, 'ready', { seq });
  assert.equal(room().timeline.hold, true);
  await send(server, back, 'ready', { seq });
  const start = room().timeline;
  assert.equal(start.rate, 1);
  assert.equal(start.at, Date.now() + 900);
  for (const peer of players) {
    const event = peer.sent.findLast((frame) => frame['ev'] === 'timeline');
    assert.deepEqual(event?.['timeline'], start);
  }

  t.mock.timers.tick(1_900);
  await send(server, back, 'wait', { wait: 'ad' });
  await send(server, players[1]!, 'wait', { wait: 'buffering' });
  t.mock.timers.tick(2_000);
  await send(server, back, 'wait', { wait: null });
  assert.equal(room().timeline.hold, true);
  await send(server, players[1]!, 'wait', { wait: null });
  const resumed = room().timeline;
  assert.equal(resumed.rate, 1);
  assert.equal(resumed.pos, 91);
  assert.equal(resumed.at, Date.now() + 900);
  for (const peer of players) {
    const event = peer.sent.findLast((frame) => frame['ev'] === 'room');
    assert.deepEqual((event?.['room'] as RoomView | undefined)?.timeline, resumed);
  }
  assert.equal(
    extra.sent.some((frame) => frame['ev']),
    false,
  );
});

test('a join that cannot be saved leaves the connection as it was', async () => {
  const { server, sockets, storage, stored } = await roomWith({ now: allowed });
  const newcomer = new FakeSocket(newSeat(Date.now()), 'newcomer');
  sockets.push(newcomer);
  const put = storage.put;
  storage.put = async () => {
    throw new Error('storage is full');
  };
  const refused = await send(server, newcomer, 'join', { code: 'QA234DEFGH', name: 'Alex' });
  storage.put = put;
  assert.equal(refused?.['ok'], false);
  assert.equal(newcomer.state.memberId, null);
  assert.equal((stored.get('sesh') as { room: Room }).room.members.length, 1);
  // Once storage works again the same connection joins normally.
  assert.equal(
    (await send(server, newcomer, 'join', { code: 'QA234DEFGH', name: 'Alex' }))?.['ok'],
    true,
  );
  assert.equal((stored.get('sesh') as { room: Room }).room.members.length, 2);
});

test('a rejoin whose answer was lost can be made again with the same token', async () => {
  const { server, sockets, socket } = await roomWith({ now: allowed });
  const join = (from: FakeSocket, token?: string) =>
    send(server, from, 'join', { code: 'QA234DEFGH', name: 'Alex', ...(token ? { token } : {}) });
  const first = new FakeSocket(newSeat(Date.now()), 'first');
  sockets.push(first);
  const seat = (await join(first))?.['value'] as { memberId: string; token: string };
  // The browser reconnects and rejoins; that answer never reaches it.
  const second = new FakeSocket(newSeat(Date.now()), 'second');
  sockets.push(second);
  assert.equal((await join(second, seat.token))?.['ok'], true);
  second.readyState = 3;
  const third = new FakeSocket(newSeat(Date.now()), 'third');
  sockets.push(third);
  const again = await join(third, seat.token);
  assert.equal(again?.['ok'], true);
  assert.equal((again!['value'] as { memberId: string }).memberId, seat.memberId);
  assert.equal(socket.closed, null);
});

/** A stored call with two members and a cached budget decision. */
function callRoom(budgetHeardAgo: number, camera = false): Map<string, unknown> {
  const now = Date.now();
  let room = openRoom(
    'QA234DEFGH',
    { service: 'netflix', mediaId: '1', title: '', pos: 0, playing: false, control: 'everyone' },
    now,
  );
  for (const id of ['sam', 'alex']) {
    room = step(room, { kind: 'join', id, name: id, key: `key-${id}` }, now);
    room = step(
      room,
      {
        kind: 'call',
        id,
        call: {
          audio: { sessionId: `s-${id}`, trackName: 'mic' },
          video: camera ? { sessionId: `s-${id}`, trackName: 'cam' } : null,
          muted: false,
        },
      },
      now,
    );
  }
  return new Map<string, unknown>([
    ['sesh', { room, rev: 1 }],
    ['access-members', { sam: null, alex: null }],
    ['call-since', now - 6 * 60_000],
    ['call-seen', { sam: now, alex: now }],
    ['budget-heard', { at: now - budgetHeardAgo, allowance: 'video' }],
  ]);
}

const silentBudget = {
  REALTIME_BUDGET: {
    idFromName: () => 'budget',
    get: () => ({
      record: async () => {
        throw new Error('budget unreachable');
      },
    }),
  },
};
const inCall = (stored: Map<string, unknown>) =>
  (stored.get('sesh') as { room: Room }).room.members.filter((each) => each.call).length;

test('a call outlives one usage report the budget never answered, also after hibernation', async () => {
  const stored = callRoom(6 * 60_000);
  const { server } = await roomWith({ now: allowed }, stored, silentBudget);
  await server.onAlarm();
  assert.equal(inCall(stored), 2);
});

test('a call ends once the budget has been silent for longer than two reports', async () => {
  const stored = callRoom(12 * 60_000);
  const { server } = await roomWith({ now: allowed }, stored, silentBudget);
  await server.onAlarm();
  assert.equal(inCall(stored), 0);
});

test('members whose connections went with a restart are missed instead of holding their spot forever', async () => {
  const stored = callRoom(0);
  // Only sam's connection is back when the room starts again.
  const { server } = await roomWith({ now: allowed }, stored);
  const members = () => (stored.get('sesh') as { room: Room }).room.members;
  assert.equal(members().find((each) => each.id === 'sam')?.goneSince, null);
  assert.notEqual(members().find((each) => each.id === 'alex')?.goneSince, null);
  // Their spot is kept for the usual grace, so reconnecting brings them back.
  assert.equal(members().length, 2);
  await server.onAlarm();
  assert.equal(members().length, 2);
});

test('a viewer whose connection died quietly stops delaying every skip', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  const { server, socket: sam, sockets, stored } = await roomWith({ now: allowed });
  const room = () => (stored.get('sesh') as { room: Room }).room;
  const goneSince = (name: string) => room().members.find((each) => each.name === name)?.goneSince;
  const alex = new FakeSocket(newSeat(Date.now()), 'alex');
  const lobby = new FakeSocket(newSeat(Date.now()), 'lobby');
  sockets.push(alex, lobby);
  await send(server, alex, 'join', { code: 'QA234DEFGH', name: 'Alex' });
  await send(server, lobby, 'watch', { code: 'QA234DEFGH', name: 'Lee' });
  const skip = (pos: number) =>
    send(server, sam, 'intent', {
      mediaId: '1',
      pos,
      playing: true,
      rolling: false,
      at: Date.now(),
    });
  // Everyone but Sam falls asleep. Nothing closes, and the room hears no more from them.
  for (const each of [sam, alex, lobby]) each.answeredAt = Date.now();
  t.mock.timers.tick(SILENT_AFTER);
  sam.answeredAt = Date.now();
  await server.onStart();
  assert.equal(alex.closed, null, 'browsers that slow their timers still get the whole limit');
  await skip(60);
  assert.ok(room().cue, 'and are still waited for');

  t.mock.timers.tick(CUE_LIMIT.seek);
  await server.onAlarm();
  assert.deepEqual([alex.closed, sam.closed], ['No answer', null]);
  assert.equal(lobby.closed, null, 'a sleeping website page still gets its chat when it wakes');
  assert.deepEqual([goneSince('Alex'), goneSince('Sam')], [Date.now(), null]);
  await skip(120);
  assert.equal(room().cue, null);
  assert.equal(room().timeline.rate, 1);
});

test('a busy room hands off host controls after the host goes silent', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  const { server, host, peer, room, press } = await playbackRoom();
  await send(server, host, 'control', { control: 'host' });
  host.answeredAt = Date.now();
  // Chat keeps the room awake, with no close event or playback alarm.
  for (let elapsed = 0; elapsed < SILENT_AFTER + DROP_OUT_AFTER; elapsed += 5_000) {
    t.mock.timers.tick(5_000);
    peer.answeredAt = Date.now();
    await send(server, peer, 'chat', { text: 'Hi' });
    if (Date.now() - host.answeredAt <= SILENT_AFTER) assert.equal(host.closed, null);
  }
  assert.equal(host.closed, 'No answer');
  assert.equal(peer.closed, null);
  assert.equal((await press(peer, false))?.['code'], 'J12');
  t.mock.timers.tick(DROP_OUT_AFTER);
  assert.equal((await press(peer, false))?.['ok'], true);
  assert.equal(room().members[0]?.dropped, true);
});

test('a frame from a waking player counts even before their next keep-alive', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  const { server, host, peer } = await playbackRoom();
  host.answeredAt = Date.now();
  t.mock.timers.tick(SILENT_AFTER + 1);
  assert.equal((await send(server, host, 'chat', { text: 'Back' }))?.['ok'], true);
  t.mock.timers.tick(DROP_OUT_AFTER);
  await send(server, peer, 'time');
  await server.onStart();
  assert.equal(host.closed, null);
  assert.equal(peer.closed, null, 'a client that sends no keep-alives stays connected');
});

test('a client that never sends keep-alives is not taken for a dead one', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  const { server, socket, stored } = await roomWith({ now: allowed });
  t.mock.timers.tick(SILENT_AFTER * 10);
  await server.onStart();
  assert.equal(socket.closed, null);
  assert.equal((stored.get('sesh') as { room: Room }).room.members[0]?.goneSince, null);
});

test('profile photos reach peers only after the change is saved', async () => {
  const { server, socket, sockets, storage, stored } = await roomWith({ now: allowed });
  const peer = new FakeSocket(newSeat(Date.now()), 'peer');
  sockets.push(peer);
  const joined = await send(server, peer, 'join', { code: 'QA234DEFGH', name: 'Alex' });
  assert.equal(joined?.['ok'], true);
  const photos = () => peer.sent.filter((frame) => frame['ev'] === 'photos');
  const saved = () => (stored.get('sesh') as { room: Room }).room.members[0]?.avatar;
  const photo = 'data:image/jpeg;base64,/9j/4AAQ';
  const put = storage.put;
  for (const avatar of [photo, null]) {
    const prior = saved();
    const sent = photos();
    storage.put = async () => {
      throw new Error('storage unavailable');
    };
    const refused = await send(server, socket, 'profile', { name: 'Sam', avatar });
    storage.put = put;
    assert.equal(refused?.['ok'], false);
    assert.equal(saved(), prior);
    assert.deepEqual(photos(), sent);
    const retried = await send(server, socket, 'profile', { name: 'Sam', avatar });
    assert.equal(retried?.['ok'], true);
    assert.equal(saved(), avatar);
    assert.deepEqual(photos(), [...sent, { ev: 'photos', photos: { sam: avatar } }]);
  }
});

test('an alarm failure after saving a photo does not lose or repeat the photo', async () => {
  const { server, socket, storage, stored } = await roomWith({ now: allowed });
  const avatar = 'data:image/jpeg;base64,/9j/4AAQ';
  const profile = () => send(server, socket, 'profile', { name: 'Sam', avatar });
  const alarm = storage.setAlarm;
  let attempts = 0;
  storage.setAlarm = async () => {
    attempts++;
    throw new Error('alarm unavailable');
  };
  // The first frame after a wake replans the alarm after the room write.
  const refused = await profile();
  storage.setAlarm = alarm;
  assert.equal(attempts, 2);
  assert.equal(refused?.['ok'], false);
  assert.equal((stored.get('sesh') as { room: Room }).room.members[0]?.avatar, avatar);
  assert.equal((await profile())?.['ok'], true);
  assert.deepEqual(
    socket.sent.filter((frame) => frame['ev'] === 'photos'),
    [{ ev: 'photos', photos: { sam: avatar } }],
  );
});

test('a failed chat write stays out of later messages and join history', async () => {
  const { server, socket, sockets, storage, stored } = await roomWith({ now: allowed });
  const put = storage.put;
  storage.put = async () => {
    throw new Error('storage is full');
  };
  assert.equal((await send(server, socket, 'chat', { text: 'Failed' }))?.['ok'], false);
  storage.put = put;
  assert.equal((await send(server, socket, 'chat', { text: 'Delivered' }))?.['ok'], true);
  const newcomer = new FakeSocket(newSeat(Date.now()), 'newcomer');
  sockets.push(newcomer);
  const reply = await send(server, newcomer, 'join', { code: 'QA234DEFGH', name: 'Alex' });
  assert.ok(reply?.['ok']);
  const { chat } = reply['value'] as { chat: { text: string }[] };
  const messages = chat.map((line) => line.text);
  assert.deepEqual(messages, ['Delivered']);
  assert.deepEqual(stored.get('chat'), chat);
});

test('a due seek resumes before call cleanup contacts the provider', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 100_000 });
  const stored = new Map<string, unknown>();
  const key = 'retired-call:old-session';
  stored.set(key, { at: Date.now(), attempts: 0, generation: 'first' });
  const { server, socket, sockets } = await roomWith({ now: allowed }, stored, {
    REALTIME_SFU_APP_ID: 'fixture',
    REALTIME_SFU_APP_TOKEN: 'fixture',
  });
  const peer = new FakeSocket(newSeat(Date.now()), 'peer');
  sockets.push(peer);
  const join = await send(server, peer, 'join', { code: 'QA234DEFGH', name: 'Alex' });
  assert.equal(join?.['ok'], true);
  assert.equal(socket.sent.at(-1)?.['ev'], 'room');
  const seek = await send(server, socket, 'intent', {
    mediaId: '1',
    pos: 60,
    playing: true,
    rolling: false,
    at: Date.now(),
  });
  assert.equal(seek?.['ok'], true);
  assert.equal(peer.sent.at(-1)?.['ev'], 'timeline');
  const clock = () => (stored.get('sesh') as { room: Room }).room.timeline;
  assert.equal(clock().hold, true);
  const messages = peer.sent.length;
  await send(server, socket, 'measure', { roundTrip: 300 });
  await send(server, socket, 'ready', { seq: clock().seq });
  assert.equal(peer.sent.length, messages);

  let rateAtCleanup: number | undefined;
  t.mock.method(globalThis, 'fetch', async () => {
    rateAtCleanup = clock().rate;
    return new Response(null, { status: 404 });
  });
  t.mock.timers.tick(CUE_LIMIT.seek);
  await server.onAlarm();
  assert.equal(rateAtCleanup, 1);
  assert.equal(stored.has(key), false);
  assert.equal(peer.sent.length, messages + 1);
  assert.equal(peer.sent.at(-1)?.['ev'], 'timeline');
});

test('a late alarm cannot extend an expired reconnect slot', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 100_000 });
  const { server, sockets } = await roomWith({ now: allowed });
  const join = { code: 'QA234DEFGH', name: 'Alex' };
  const first = new FakeSocket(newSeat(Date.now()), 'first');
  sockets.push(first);
  const answer = await send(server, first, 'join', join);
  assert.ok(answer);
  assert.equal(answer['ok'], true);
  const { token } = answer['value'] as { token: string };
  first.readyState = 3;
  await server.onClose(first as never);
  t.mock.timers.tick(RECONNECT_GRACE);
  const next = new FakeSocket(newSeat(Date.now()), 'next');
  sockets.push(next);
  const stale = await send(server, next, 'join', { ...join, token });
  assert.equal(stale?.['code'], 'J09');
  assert.equal((await send(server, next, 'join', join))?.['ok'], true);
});

async function playbackRoom(
  stored = new Map<string, unknown>(),
  env: Record<string, unknown> = {},
) {
  const { server, socket: host, sockets, storage } = await roomWith({ now: allowed }, stored, env);
  const peer = new FakeSocket(newSeat(Date.now()), 'peer');
  sockets.push(peer);
  const joined = await send(server, peer, 'join', { code: 'QA234DEFGH', name: 'Guest' });
  assert.ok(joined?.['ok']);
  const { token } = joined['value'] as { token: string };
  const room = () => (stored.get('sesh') as { room: Room }).room;
  const press = (who: FakeSocket, playing: boolean, pos = room().timeline.pos) =>
    send(server, who, 'intent', { mediaId: '1', pos, playing, rolling: false, at: Date.now() });
  return { server, host, peer, token, sockets, room, press, storage };
}

async function soloRejoin() {
  const { server, host, peer, token, sockets, room } = await playbackRoom();
  await send(server, host, 'leave');
  const resumeTitle = {
    source: playbackSource(room()),
    controlSeq: room().controlSeq ?? 0,
    mediaId: '2',
    title: 'Next episode',
    pos: 12,
    playing: false,
  };
  const disconnect = async () => {
    peer.readyState = 3;
    await server.onClose(peer as never);
  };
  const join = async (name: string, args: object = {}) => {
    const socket = new FakeSocket(newSeat(Date.now()), name);
    sockets.push(socket);
    const response = await send(server, socket, 'join', { code: room().code, name, ...args });
    assert.ok(response?.['ok']);
    return response['value'] as Joined;
  };
  return { server, peer, token, room, resumeTitle, disconnect, join };
}

test('a solo rejoin and a racing guest agree on one title in either order', async () => {
  for (const guestFirst of [false, true]) {
    const { token, room, resumeTitle, disconnect, join } = await soloRejoin();
    await disconnect();
    const back = () => join('Returning', { token, resumeTitle });
    const guest = () => join('New guest');
    const [first, second] = await Promise.all(guestFirst ? [guest(), back()] : [back(), guest()]);
    const expected = guestFirst ? '1' : '2';
    assert.equal((guestFirst ? second : first).resumedTitle, guestFirst ? undefined : true);
    assert.equal(first.room.timeline.mediaId, expected);
    assert.equal(second.room.timeline.mediaId, expected);
    assert.equal(room().timeline.mediaId, expected);
    assert.equal(room().members.length, 2);
    if (!guestFirst) {
      assert.equal(room().timeline.title, resumeTitle.title);
      assert.equal(room().timeline.pos, resumeTitle.pos);
      assert.equal(room().timeline.by, first.memberId);
    }
  }
});

test('a second offline episode cannot replace a guest’s title or pause during admission', async () => {
  for (const mode of ['solo', 'guest', 'pause']) {
    const { server, host, peer, room, press } = await playbackRoom();
    if (mode === 'solo') await send(server, peer, 'leave');
    const before = room();
    if (mode === 'pause') await press(peer, false, 75);
    const result = await send(server, host, 'intent', {
      source: playbackSource(before),
      replaySeq: before.timeline.seq,
      replayControlSeq: before.controlSeq ?? 0,
      mediaId: '3',
      pos: 15,
      playing: true,
      rolling: true,
      at: Date.now(),
    });
    assert.ok(result?.['ok']);
    assert.equal(room().timeline.mediaId, mode === 'solo' ? '3' : '1');
    if (mode === 'pause') {
      assert.equal(room().timeline.rate, 0);
      assert.equal(room().timeline.pos, 75);
    }
  }
});

test('a stale or unavailable solo title never blocks a seat reclaim', async () => {
  for (const reason of ['legacy', 'invalid', 'incomplete', 'visit', 'control', 'peer']) {
    const { server, peer, token, room, resumeTitle, disconnect, join } = await soloRejoin();
    if (reason === 'control') {
      await send(server, peer, 'control', { control: 'host' });
      await send(server, peer, 'control', { control: 'everyone' });
      assert.notEqual(room().controlSeq, resumeTitle.controlSeq);
    }
    await disconnect();
    if (reason === 'peer') await join('New guest');
    if (reason === 'visit') resumeTitle.source = { ...resumeTitle.source, since: 12 };
    if (reason === 'invalid') resumeTitle.mediaId = 'not-a-netflix-id';
    const hint = reason === 'legacy' ? undefined : reason === 'incomplete' ? {} : resumeTitle;
    const back = await join('Returning', { token, resumeTitle: hint });
    assert.equal(back.memberId, peer.state.memberId);
    assert.equal(back.room.timeline.mediaId, '1', reason);
    if (reason === 'legacy') assert.equal(back.canRetryTitle, true);
    if (reason === 'control' || reason === 'peer') assert.equal(back.canRetryTitle, undefined);
  }
});

test('a current solo host can resume a playing title, a fresh join cannot', async () => {
  const { server, peer, token, room, resumeTitle, disconnect, join } = await soloRejoin();
  await send(server, peer, 'control', { control: 'host' });
  resumeTitle.controlSeq = room().controlSeq!;
  resumeTitle.playing = true;
  await disconnect();
  const back = await join('Host', { token, resumeTitle });
  assert.equal(back.room.timeline.mediaId, '2');
  assert.equal(back.room.timeline.rate, 1);
  assert.equal(back.room.hostId, back.memberId);
  const fresh = await soloRejoin();
  await send(fresh.server, fresh.peer, 'leave');
  assert.equal(fresh.room().members.length, 0);
  const newcomer = await fresh.join('First', { resumeTitle: fresh.resumeTitle });
  assert.equal(newcomer.room.timeline.mediaId, '1');
});

for (const clearing of [false, true]) {
  for (const [wait, failures] of [
    ['buffering', 1],
    ['ad', 2],
  ] as const) {
    test(`a saved ${wait} ${clearing ? 'clear' : 'hold'} reaches players once despite alarm errors`, async (t) => {
      t.mock.timers.enable({ apis: ['Date'], now: 100_000 });
      const { server, host, peer, storage, room, press } = await playbackRoom();
      await press(host, true);
      if (clearing) await send(server, peer, 'wait', { wait });
      host.sent.length = 0;
      const alarm = t.mock.method(storage, 'setAlarm');
      for (let i = 0; i < failures; i++) {
        alarm.mock.mockImplementationOnce(async () => {
          throw new Error('alarm temporarily unavailable');
        }, i);
      }
      const report = () => send(server, peer, 'wait', { wait: clearing ? null : wait });
      const first = await report();
      assert.equal(first?.['ok'], failures === 1);
      assert.equal(room().timeline.hold, !clearing);
      const seq = room().timeline.seq;
      const changes = () => host.sent.filter((frame) => frame['ev'] === 'room');
      assert.equal(changes().length, 1);
      assert.equal((changes()[0]!['room'] as RoomView).timeline.hold, !clearing);

      // The same wait must repair the timer without restarting it or sending a second update.
      t.mock.timers.tick(1_000);
      assert.equal((await report())?.['ok'], true);
      assert.equal(room().timeline.seq, seq);
      assert.equal(changes().length, 1);
      assert.equal(alarm.mock.callCount(), failures + 1);
      assert.deepEqual(alarm.mock.calls.at(-1)?.arguments, [
        clearing ? room().closesAt : 100_000 + WAIT_LIMIT[wait],
      ]);
    });
  }
}

test('overlapping joins keep both seats when the first admission alarm cannot move later', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 100_000 });
  const { server, socket: host, sockets, storage, stored } = await roomWith({ now: allowed });
  const connect = async (name: string) => {
    const socket = new FakeSocket(newSeat(Date.now()), name);
    sockets.push(socket);
    await server.onConnect(socket as never);
    return socket;
  };
  const a = await connect('First');
  const firstAlarm = a.state.admitBy;
  t.mock.timers.tick(50);
  const b = await connect('Second');
  const join = (peer: FakeSocket) =>
    send(server, peer, 'join', { code: 'QA234DEFGH', name: peer.id });
  assert.equal((await join(a))?.['ok'], true);
  host.sent.length = 0;
  const alarm = t.mock.method(storage, 'setAlarm', async () => {
    throw new Error('alarm unavailable');
  });
  const joined = await join(b);
  assert.ok(joined?.['ok']);
  assert.equal(b.state.memberId, (joined['value'] as Joined).memberId);
  assert.deepEqual(alarm.mock.calls[0]?.arguments, [b.state.admitBy]);
  const room = () => (stored.get('sesh') as { room: Room }).room;
  assert.equal(room().members.length, 3);
  assert.equal(host.sent.filter((frame) => frame['ev'] === 'room').length, 1);

  alarm.mock.restore();
  t.mock.timers.tick(firstAlarm - Date.now());
  await server.onAlarm();
  assert.equal(b.closed, null);
  assert.equal(room().members.length, 3);
  assert.equal((await send(server, b, 'chat', { text: 'Ready' }))?.['ok'], true);
});

test('an earlier admission alarm covers a saved pause but cannot replace a shorter seek timer', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 100_000 });
  const { server, sockets, host, peer, storage, room, press } = await playbackRoom();
  await press(host, true);
  const third = new FakeSocket(newSeat(Date.now()), 'third');
  sockets.push(third);
  await server.onConnect(third as never);
  assert.equal(
    (await send(server, third, 'join', { code: room().code, name: 'Third' }))?.['ok'],
    true,
  );
  const alarm = t.mock.method(storage, 'setAlarm');
  for (const attempt of [0, 1]) {
    alarm.mock.mockImplementationOnce(async () => {
      throw new Error('alarm unavailable');
    }, attempt);
  }
  peer.sent.length = 0;
  assert.equal((await press(host, false, 25))?.['ok'], true);
  assert.equal(room().timeline.pos, 25);
  assert.equal(peer.sent.filter((frame) => frame['ev'] === 'timeline').length, 1);
  assert.equal(alarm.mock.callCount(), 1);

  // A seek needs a new alarm. The admission timer would fire too late.
  assert.equal((await press(host, true, 45))?.['ok'], true);
  assert.ok(room().cue);
  assert.equal(alarm.mock.callCount(), 3);
  assert.deepEqual(alarm.mock.calls[2]?.arguments, [room().cue?.until]);
});

test('players see an ad timeout once even if planning the next alarm fails', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 100_000 });
  const { server, host, peer, storage, room, press } = await playbackRoom();
  await press(host, true);
  await send(server, peer, 'wait', { wait: 'ad' });
  assert.equal(room().timeline.hold, true);
  host.sent.length = 0;
  const alarm = t.mock.method(storage, 'setAlarm', async () => {
    throw new Error('alarm unavailable');
  });

  t.mock.timers.tick(WAIT_LIMIT.ad);
  await assert.rejects(server.onAlarm(), /alarm unavailable/);
  assert.equal(alarm.mock.callCount(), 2);
  assert.equal(room().timeline.hold, false);
  const changes = () => host.sent.filter((frame) => frame['ev'] === 'room');
  assert.equal(changes().length, 1);
  assert.equal((changes()[0]!['room'] as RoomView).timeline.hold, false);

  alarm.mock.restore();
  await server.onAlarm();
  assert.equal(changes().length, 1);
});

test('continuing past an ad needs playback control and resumes for everyone', async () => {
  const { server, host, peer, room, press } = await playbackRoom();
  await press(host, true);
  await send(server, peer, 'wait', { wait: 'ad' });
  await send(server, host, 'control', { control: 'host' });
  const { seq } = room().timeline;
  assert.equal((await send(server, peer, 'continue', { seq }))?.['code'], 'J12');
  assert.equal(room().timeline.hold, true);
  assert.equal((await send(server, host, 'continue', { seq }))?.['ok'], true);
  assert.equal(room().timeline.rate, 1);
  assert.equal(room().members[1]?.waitSpent, true);
});

test('a viewer who reconnects during an ad the room continued past cannot pause it again', async () => {
  const { server, host, peer, token, sockets, room, press } = await playbackRoom();
  await press(host, true);
  await send(server, peer, 'wait', { wait: 'ad' });
  await send(server, host, 'continue', { seq: room().timeline.seq });
  peer.readyState = 3;
  await server.onClose(peer as never);
  const back = new FakeSocket(newSeat(Date.now()), 'back');
  sockets.push(back);
  const join = { code: 'QA234DEFGH', name: 'Guest', token };
  assert.equal((await send(server, back, 'join', join))?.['ok'], true);
  // The extension repeats the wait it is still in after every rejoin.
  assert.equal((await send(server, back, 'wait', { wait: 'ad' }))?.['ok'], true);
  assert.deepEqual([room().timeline.rate, room().timeline.hold], [1, false]);
  assert.equal(room().members[1]?.waitSpent, true);
  await send(server, back, 'wait', { wait: null });
  await send(server, back, 'wait', { wait: 'ad' });
  assert.equal(room().timeline.hold, true);
});

test('a wait that fails to save never pauses another player', async (t) => {
  const { server, host, peer, storage, room, press } = await playbackRoom();
  await press(host, true);
  host.sent.length = 0;
  t.mock.method(storage, 'put').mock.mockImplementationOnce(async () => {
    throw new Error('storage temporarily unavailable');
  });
  const report = () => send(server, peer, 'wait', { wait: 'ad' });
  assert.equal((await report())?.['ok'], false);
  assert.equal(room().timeline.rate, 1);
  assert.equal(host.sent.length, 0);
  assert.equal((await report())?.['ok'], true);
  assert.equal(room().timeline.hold, true);
  assert.equal(host.sent.length, 1);
});

test('a wait cannot switch reasons to renew an expired hold before the alarm runs', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 100_000 });
  const { server, host, peer, room, press } = await playbackRoom();
  await press(host, true);
  await send(server, peer, 'wait', { wait: 'buffering' });
  assert.equal(room().timeline.hold, true);
  t.mock.timers.tick(WAIT_LIMIT.buffering);
  await send(server, peer, 'wait', { wait: 'ad' });
  await server.onAlarm();
  assert.equal(room().timeline.rate, 1);
  assert.equal(room().members[1]?.waitSpent, true);
  await send(server, peer, 'wait', { wait: null });
  await send(server, peer, 'wait', { wait: 'ad' });
  assert.equal(room().timeline.hold, true);
});

test('a new host can pause after the dropout deadline even before the alarm', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 100_000 });
  const { server, host, peer, room, press } = await playbackRoom();
  await send(server, host, 'control', { control: 'host' });
  await press(host, true);
  host.readyState = 3;
  await server.onClose(host as never);
  assert.equal((await press(peer, false))?.['code'], 'J12');
  t.mock.timers.tick(DROP_OUT_AFTER);
  assert.equal((await press(peer, false, 8))?.['ok'], true);
  await server.onAlarm();
  assert.equal(room().timeline.hold, false);
  assert.equal(room().timeline.rate, 0);
  assert.equal(room().timeline.pos, 8);
});

test('play after a dropped seat expires survives a delayed alarm', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 100_000 });
  const { server, host, peer, room, press } = await playbackRoom();
  await press(host, true);
  peer.readyState = 3;
  await server.onClose(peer as never);
  t.mock.timers.tick(DROP_OUT_AFTER);
  await server.onAlarm();
  assert.equal(room().timeline.hold, true);
  t.mock.timers.tick(RECONNECT_GRACE - DROP_OUT_AFTER);
  assert.equal((await press(host, true))?.['ok'], true);
  await server.onAlarm();
  assert.equal(room().members.length, 1);
  assert.equal(room().timeline.rate, 1);
});

test('a due seek resumes before waiting on the call usage report', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 400_000 });
  const stored = callRoom(0);
  let rateAtReport: number | undefined;
  const { server, host, room, press } = await playbackRoom(stored, {
    REALTIME_BUDGET: {
      idFromName: () => 'budget',
      get: () => ({
        record: async () => {
          rateAtReport = (stored.get('sesh') as { room: Room }).room.timeline.rate;
          return 'video';
        },
      }),
    },
  });
  await press(host, true, 90);
  assert.equal(room().timeline.hold, true);
  t.mock.timers.tick(CUE_LIMIT.seek);
  await server.onAlarm();
  assert.equal(rateAtReport, 1);
  assert.equal(room().timeline.pos, 90);
});

for (const allowance of ['none', 'voice'] as const) {
  test(`a seat expiring on a due seek applies the ${allowance} budget once`, async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: 400_000 });
    const stored = callRoom(0, true);
    const due = Date.now() + RECONNECT_GRACE;
    stored.set('call-since', due - USAGE_REPORT_EVERY);
    stored.set('call-session:s-sam', 'sam');
    stored.set('call-session:s-alex', 'alex');
    const reports: number[] = [];
    const rates: number[] = [];
    const { server, host, room, press } = await playbackRoom(stored, {
      REALTIME_BUDGET: {
        idFromName: () => 'budget',
        get: () => ({
          record: async (bytes: number) => {
            reports.push(bytes);
            rates.push((stored.get('sesh') as { room: Room }).room.timeline.rate);
            return allowance;
          },
        }),
      },
    });
    // Alex's socket vanished on wake. Sam and the new guest seek together.
    const rate = callBytesPerSecond(room().members);
    t.mock.timers.tick(RECONNECT_GRACE - CUE_LIMIT.seek);
    await press(host, true, 90);
    assert.equal(room().timeline.hold, true);
    t.mock.timers.tick(CUE_LIMIT.seek);
    await server.onAlarm();
    assert.deepEqual(reports, [(rate * USAGE_REPORT_EVERY) / 1000]);
    assert.deepEqual(rates, [1]);
    assert.equal(room().timeline.pos, 90);
    assert.equal(
      room().members.some((member) => member.id === 'alex'),
      false,
    );
    const sam = room().members.find((member) => member.id === 'sam');
    assert.ok(sam);
    assert.equal(!!sam.call?.audio, allowance === 'voice');
    assert.equal(!!sam.call?.video, false);
    assert.ok(stored.has('retired-call:s-alex'));
    assert.equal(stored.has('retired-call:s-sam'), allowance === 'none');
  });
}

for (const gone of ['close', 'restart'] as const) {
  test(`a fresh ${gone} cannot revive an expired dropout`, async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: 100_000 });
    const stored = new Map<string, unknown>();
    const { server, host, peer, sockets, room, press } = await playbackRoom(stored);
    const third = new FakeSocket(newSeat(Date.now()), 'third');
    sockets.push(third);
    const join = await send(server, third, 'join', { code: 'QA234DEFGH', name: 'Third' });
    assert.ok(join);
    const { token } = join['value'] as { token: string };
    await press(host, true);
    peer.readyState = 3;
    await server.onClose(peer as never);
    t.mock.timers.tick(DROP_OUT_AFTER);
    await server.onAlarm();
    assert.equal(room().timeline.rate, 1);

    // The old seat expires just before the third viewer briefly disappears.
    t.mock.timers.tick(RECONNECT_GRACE - DROP_OUT_AFTER);
    third.readyState = 3;
    if (gone === 'close') await server.onClose(third as never);
    const active =
      gone === 'restart' ? await roomWith({ now: allowed }, stored) : { server, sockets };
    await active.server.onAlarm();
    const back = new FakeSocket(newSeat(Date.now()), 'back');
    active.sockets.push(back);
    const reply = await send(active.server, back, 'join', {
      code: 'QA234DEFGH',
      name: 'Third',
      token,
    });
    assert.equal(reply?.['ok'], true);
    assert.equal(room().timeline.rate, 1);
  });
}

for (const event of ['close', 'leave'] as const) {
  test(`a cue timeout at the final ${event} never starts playback for nobody`, async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: 100_000 });
    const { server, host, peer, room, press } = await playbackRoom();
    await press(host, true, 90);
    host.readyState = 3;
    await server.onClose(host as never);
    t.mock.timers.tick(CUE_LIMIT.seek);
    if (event === 'close') {
      peer.readyState = 3;
      await server.onClose(peer as never);
    } else await send(server, peer, 'leave');
    await server.onAlarm();
    assert.equal(room().timeline.rate, 0);
    assert.equal(room().timeline.pos, 90);
  });
}

for (const first of ['close', 'alarm'] as const) {
  test(`both disconnect and the ready guest rejoins on target (${first} first)`, async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: 100_000 });
    const { server, host, peer, token, sockets, room, press } = await playbackRoom();
    await press(host, true, 90);
    assert.ok((await send(server, peer, 'ready', { seq: room().timeline.seq }))?.['ok']);
    t.mock.timers.tick(CUE_LIMIT.seek);
    host.readyState = 3;
    peer.readyState = 3;
    if (first === 'alarm') await server.onAlarm();
    await Promise.all([server.onClose(host as never), server.onClose(peer as never)]);
    assert.equal(room().timeline.rate, 0);
    t.mock.timers.tick(5_000);
    const back = new FakeSocket(newSeat(Date.now()), 'back');
    sockets.push(back);
    const joined = await send(server, back, 'join', { code: 'QA234DEFGH', name: 'Guest', token });
    assert.ok(joined?.['ok']);
    const { room: view } = joined['value'] as { room: RoomView };
    assert.equal(view.timeline.pos, 90);
    assert.equal(view.timeline.rate, 1);
  });
}

test('a ready guest who stays can play and pause after the host disappears', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 100_000 });
  const { server, host, peer, room, press } = await playbackRoom();
  await press(host, true, 90);
  assert.ok((await send(server, peer, 'ready', { seq: room().timeline.seq }))?.['ok']);
  host.readyState = 3;
  await server.onClose(host as never);
  assert.equal(room().timeline.rate, 1);
  await press(peer, false, 91);
  assert.equal(room().timeline.rate, 0);
  await press(peer, true, 91);
  assert.equal(room().timeline.rate, 1);
  assert.equal(room().timeline.pos, 91);
});

for (const first of ['leave', 'close'] as const) {
  test(`a seek stays held on final departure after a dropout (${first} first)`, async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: 100_000 });
    const { server, host, peer, token, sockets, room, press } = await playbackRoom();
    const join = async (name: string, key?: string) => {
      const socket = new FakeSocket(newSeat(Date.now()), name);
      sockets.push(socket);
      const reply = await send(server, socket, 'join', { code: 'QA234DEFGH', name, token: key });
      assert.ok(reply?.['ok']);
      return { socket, view: (reply['value'] as { room: RoomView }).room };
    };
    const other = (await join('Other')).socket;
    const away = (await join('Away')).socket;
    away.readyState = 3;
    await server.onClose(away as never);
    t.mock.timers.tick(DROP_OUT_AFTER);
    await server.onAlarm();
    await press(host, true, 90);
    const seq = room().timeline.seq;
    for (const player of [peer, other]) await send(server, player, 'ready', { seq });
    peer.readyState = 3;
    other.readyState = 3;
    t.mock.timers.tick(CUE_LIMIT.seek);
    const close = () =>
      Promise.all([server.onClose(peer as never), server.onClose(other as never)]);
    if (first === 'close') await close();
    assert.ok((await send(server, host, 'leave'))?.['ok']);
    assert.equal(room().timeline.rate, 0);
    t.mock.timers.tick(500);
    if (first === 'leave') await close();
    await server.onAlarm();
    t.mock.timers.tick(4_500);
    const { view } = await join('Back', token);
    assert.equal(view.timeline.pos, 90);
  });

  test(`an ad timeout cannot start an empty room (${first} first)`, async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: 100_000 });
    const { server, host, peer, room, press } = await playbackRoom();
    await press(host, true);
    await send(server, host, 'wait', { wait: 'ad' });
    t.mock.timers.tick(WAIT_LIMIT.ad);
    peer.readyState = 3;
    if (first === 'close') await server.onClose(peer as never);
    assert.ok((await send(server, host, 'leave'))?.['ok']);
    if (first === 'leave') await server.onClose(peer as never);
    await server.onAlarm();
    assert.equal(room().timeline.rate, 0);
    assert.equal(room().timeline.pos, 0);
  });
}

test('a real viewer can start a seek and leave after playback begins', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 100_000 });
  const { server, host, peer, room, press } = await playbackRoom();
  await press(host, true, 90);
  await send(server, peer, 'ready', { seq: room().timeline.seq });
  assert.ok((await send(server, host, 'leave'))?.['ok']);
  assert.equal(room().timeline.rate, 1);
  t.mock.timers.tick(2_000);
  peer.readyState = 3;
  await server.onClose(peer as never);
  assert.equal(room().timeline.rate, 1);
});

for (const event of ['leave', 'lobby frame'] as const) {
  test(`a silent last peer cannot start a cue before a ${event}`, async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: 100_000 });
    const { server, host, peer, room, press, sockets } = await playbackRoom();
    const viewer = new FakeSocket({ ...newSeat(Date.now()), lobbyName: 'Viewer' }, 'viewer');
    sockets.push(viewer);
    peer.answeredAt = Date.now();
    t.mock.timers.tick(SILENT_AFTER - 1);
    await press(host, true, 90);
    assert.equal(room().timeline.hold, true);
    t.mock.timers.tick(CUE_LIMIT.seek);

    // The connection still reports OPEN even though its keep-alives stopped.
    assert.equal(peer.readyState, 1);
    if (event === 'leave') {
      assert.equal((await send(server, host, 'leave'))?.['ok'], true);
    } else {
      host.readyState = 3;
      await send(server, viewer, 'time');
      assert.equal(viewer.closed, null);
    }
    assert.equal(room().timeline.rate, 0);
    assert.equal(room().timeline.pos, 90);
  });
}

for (const first of ['close', 'lobby frame'] as const) {
  test(`a ${first} ahead of queued closes cannot start a cue for a lobby viewer`, async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: 100_000 });
    const { server, host, peer, sockets, room, press } = await playbackRoom();
    const viewer = new FakeSocket({ ...newSeat(Date.now()), lobbyName: 'Viewer' }, 'viewer');
    sockets.push(viewer);
    await press(host, true, 90);
    t.mock.timers.tick(CUE_LIMIT.seek);
    host.readyState = 3;
    peer.readyState = 3;
    if (first === 'lobby frame') await send(server, viewer, 'time');
    await Promise.all([server.onClose(host as never), server.onClose(peer as never)]);
    await server.onAlarm();
    assert.equal(room().timeline.rate, 0);
    assert.equal(room().timeline.pos, 90);
    assert.equal(viewer.closed, null);
  });
}

for (const live of [true, false]) {
  for (const first of ['join', 'alarm'] as const) {
    test(`idle expiry checks for a live player (${first} first, live=${live})`, async (t) => {
      t.mock.timers.enable({ apis: ['Date'], now: 100_000 });
      const stored = new Map<string, unknown>();
      const { server, host, peer, sockets, room } = await playbackRoom(stored);
      // Both players go silent just long enough to time out at the idle deadline.
      t.mock.timers.tick(OPEN_FOR.idle - SILENT_AFTER - 1);
      host.answeredAt = peer.answeredAt = Date.now();
      t.mock.timers.tick(SILENT_AFTER - 1);
      const guest = new FakeSocket(newSeat(Date.now()), 'guest');
      sockets.push(guest);
      await server.onConnect(guest as never);
      // The clock check wakes the room immediately before the players go silent.
      await send(server, guest, 'time');
      assert.equal(peer.closed, null);
      t.mock.timers.tick(2);
      if (live) host.answeredAt = Date.now();
      if (first === 'alarm') await server.onAlarm();
      if (!guest.closed) await send(server, guest, 'join', { code: 'QA234DEFGH', name: 'Guest' });
      if (first === 'join') await server.onAlarm();
      if (live) {
        assert.equal(host.closed, null);
        assert.ok(guest.state.memberId);
        assert.ok(room().closesAt > Date.now());
      } else {
        assert.equal(guest.closed, 'J08');
        assert.equal(guest.state.memberId, null);
        assert.equal(stored.has('sesh'), false);
      }
    });
  }
}

test('an unjoined socket cannot extend an idle room by asking to leave', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 100_000 });
  const { server, socket, sockets, stored } = await roomWith({ now: allowed });
  socket.answeredAt = Date.now();
  t.mock.timers.tick(OPEN_FOR.idle);
  const guest = new FakeSocket(newSeat(Date.now()), 'guest');
  sockets.push(guest);
  await server.onConnect(guest as never);
  await send(server, guest, 'leave');
  assert.equal(guest.closed, 'J08');
  assert.equal(stored.has('sesh'), false);
});

for (const op of ['join', 'leave'] as const) {
  test(`a ${op} cannot outlive the room while checking access`, async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: 100_000 });
    const slow: Inspect = async () => {
      t.mock.timers.tick(200);
      return allowed();
    };
    const { server, socket, sockets, stored } = await roomWith({ now: slow });
    t.mock.timers.tick(LIFETIME - 100);
    if (op === 'join') {
      const guest = new FakeSocket(newSeat(Date.now()), 'guest');
      sockets.push(guest);
      await server.onConnect(guest as never);
      await send(server, guest, op, { code: 'QA234DEFGH', name: 'Guest' });
      assert.equal(guest.state.memberId, null);
    } else await send(server, socket, op);
    assert.equal(socket.closed, 'J08');
    assert.equal(stored.has('sesh'), false);
  });
}

for (const event of ['close', 'restart'] as const) {
  test(`a ${event} at the room lifetime cannot start a due seek`, async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: 100_000 });
    const stored = new Map<string, unknown>();
    const { server, host, peer, room, press } = await playbackRoom(stored);
    // Keep both viewers active through the idle deadline.
    t.mock.timers.tick(LIFETIME - CUE_LIMIT.seek);
    await press(host, true, 90);
    // Losing the last unready player would normally release the cue.
    assert.ok((await send(server, host, 'ready', { seq: room().timeline.seq }))?.['ok']);
    assert.equal(room().timeline.hold, true);
    t.mock.timers.tick(CUE_LIMIT.seek);
    peer.readyState = 3;
    if (event === 'close') await server.onClose(peer as never);
    const active =
      event === 'restart' ? await roomWith({ now: allowed }, stored) : { server, socket: host };
    assert.equal(room().timeline.rate, 0);
    assert.equal(
      active.socket.sent.some((frame) => frame['ev'] === 'timeline'),
      false,
    );
    await active.server.onAlarm();
    assert.equal(stored.has('sesh'), false);
  });
}

test('a clock reading says when it arrived, so time spent behind room work is not counted as network delay', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 100_000 });
  // The control plane answers slowly while the request waits for it.
  const slow: Inspect = async () => {
    t.mock.timers.tick(400);
    return allowed();
  };
  const { server, socket } = await roomWith({ now: slow });
  const answer = (await send(server, socket, 'time')) as {
    ok: boolean;
    value: { now: number; received?: number };
  };
  assert.equal(answer.ok, true);
  assert.equal(answer.value.received, 100_000);
  assert.ok(answer.value.now >= answer.value.received + 400);
});

test('a failed lobby socket cannot interrupt a seek or chat for the room', async (t) => {
  const { host, server, sockets, peer, room, press } = await playbackRoom();
  const dead = new FakeSocket(newSeat(Date.now()), 'dead');
  const anonymous = new FakeSocket(newSeat(Date.now()), 'anonymous');
  sockets.unshift(dead, anonymous);
  assert.ok((await send(server, dead, 'watch', { code: room().code, name: 'Viewer' }))?.['ok']);
  const failure = new Error('socket unavailable');
  const unavailable = () => {
    throw failure;
  };
  t.mock.method(dead, 'send', unavailable);
  t.mock.method(dead, 'close', unavailable);

  assert.ok((await press(host, false, 64))?.['ok']);
  assert.equal(room().timeline.pos, 64);
  assert.deepEqual(peer.sent.at(-1)?.['timeline'], room().timeline);
  assert.ok((await send(server, host, 'chat', { text: 'Hi' }))?.['ok']);
  assert.equal((peer.sent.at(-1)?.['line'] as ChatLine | undefined)?.text, 'Hi');
  assert.deepEqual(anonymous.sent, []);
});

test('a lobby socket that cannot close does not block a password change for other viewers', async (t) => {
  const { server, socket, sockets } = await roomWith({ now: allowed });
  const first = new FakeSocket(newSeat(Date.now()), 'first');
  const second = new FakeSocket(newSeat(Date.now()), 'second');
  sockets.push(first, second);
  for (const viewer of [first, second]) {
    const result = await send(server, viewer, 'watch', { code: 'QA234DEFGH', name: 'Lobby' });
    assert.ok(result?.['ok']);
  }
  t.mock.method(first, 'close', () => {
    throw new Error('socket unavailable');
  });
  const changed = await send(server, socket, 'password', { password: 'movie night' });
  await send(server, socket, 'chat', { text: 'After the change' });
  for (const viewer of [first, second]) {
    assert.equal(viewer.state.lobbyName, null);
    assert.equal(
      viewer.sent.some((message) => message['ev'] === 'chat'),
      false,
    );
  }
  assert.equal(second.closed, 'J15');
  assert.ok(changed?.['ok']);
});

test('removing a viewer succeeds when their final notification cannot be delivered', async (t) => {
  const { server, host, peer, room } = await playbackRoom();
  t.mock.method(peer, 'send', () => {
    throw new Error('socket unavailable');
  });
  const removed = await send(server, host, 'remove', { memberId: peer.state.memberId });
  assert.equal(room().members.length, 1);
  assert.equal(peer.state.memberId, null);
  assert.equal(peer.closed, 'J14');
  assert.ok(removed?.['ok']);
});

test('a rejoin still returns its new token when closing the old connection fails', async (t) => {
  const { server, sockets, peer, room, token } = await playbackRoom();
  const back = new FakeSocket(newSeat(Date.now()), peer.id);
  sockets.push(back);
  const id = peer.state.memberId;
  t.mock.method(peer, 'close', () => {
    throw new Error('socket unavailable');
  });
  const joined = await send(server, back, 'join', { code: room().code, name: 'Guest', token });
  assert.equal(peer.state.memberId, null);
  assert.equal(back.state.memberId, id);
  assert.ok(joined?.['ok']);
  assert.ok((joined['value'] as Joined).token);
});

test('a lobby reconnect sharing a connection id with a player leaves the player connected', async () => {
  const { server, sockets, peer, room, press } = await playbackRoom();
  const viewer = new FakeSocket(newSeat(Date.now()), peer.id);
  sockets.push(viewer);
  const id = peer.state.memberId;
  const watched = await send(server, viewer, 'watch', { code: room().code, name: 'Lobby' });
  assert.ok(watched?.['ok']);
  assert.equal(peer.closed, null);
  assert.equal(peer.state.memberId, id);
  assert.ok((await press(peer, false, 64))?.['ok']);
  assert.deepEqual(viewer.sent.at(-1)?.['timeline'], room().timeline);
});

test('a failed broadcast cannot leave a saved guest without a seat or token', async (t) => {
  const { server, socket, sockets, stored } = await roomWith({ now: allowed });
  const guest = new FakeSocket(newSeat(Date.now()), 'guest');
  sockets.push(guest);
  t.mock.method(socket, 'send', () => {
    throw new Error('socket unavailable');
  });
  const close = t.mock.method(socket, 'close');
  const reply = await send(server, guest, 'join', { code: 'QA234DEFGH', name: 'Guest' });
  assert.ok(reply?.['ok']);
  const { memberId, token } = reply['value'] as { memberId: string; token: string };
  assert.ok(token);
  assert.equal(guest.state.memberId, memberId);
  assert.equal((stored.get('sesh') as { room: Room }).room.members[1]?.id, memberId);
  assert.equal(close.mock.calls[0]?.arguments[0], 1011);
  assert.equal(guest.closed, null);
});

test('a rejoin reply that fails to send can be retried with the original token', async (t) => {
  const { server, sockets, peer, room, token } = await playbackRoom();
  const retry = new FakeSocket(newSeat(Date.now()), 'retry');
  const back = new FakeSocket(newSeat(Date.now()), 'back');
  sockets.push(retry, back);
  const join = { code: room().code, name: 'Guest', token };
  const memberId = peer.state.memberId;
  t.mock.method(retry, 'send', () => {
    throw new Error('reply failed');
  });
  const close = t.mock.method(retry, 'close');
  await send(server, retry, 'join', join);
  assert.equal(close.mock.calls[0]?.arguments[0], 1011);
  await server.onClose(retry as never);
  assert.ok((await send(server, back, 'join', join))?.['ok']);
  assert.equal(back.state.memberId, memberId);
  assert.equal(room().members.length, 2);
});
