import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CUE_LIMIT,
  DROP_OUT_AFTER,
  PLAYER_LIMIT,
  RECONNECT_GRACE,
  WAIT_LIMIT,
  nextDeadline,
  positionAt,
  type Room,
  type RoomView,
} from '../packages/shared/src/index';
import { newSeat } from '../apps/server/src/seat';
import { FakeSocket, roomWith } from './helpers/fake-room';
import { playbackSeeds } from './helpers/playback-seeds';

const code = 'QA234DEFGH';

async function fixture() {
  const {
    server,
    socket: lobby,
    sockets,
    stored,
  } = await roomWith({
    now: async () => ({ mode: 'private', callsEnabled: true }),
  });
  let request = 0;
  async function send(peer: FakeSocket, op: string, args?: unknown, refusal?: string) {
    const id = ++request;
    await server.onMessage(peer as never, JSON.stringify({ id, op, args }));
    const reply = peer.sent.at(-1)!;
    assert.equal(reply['re'], id, op);
    assert.equal(reply['code'], refusal, op);
    assert.equal(reply['ok'], !refusal, op);
    return reply['value'];
  }

  // Listen through a lobby socket so a missing broadcast cannot hide behind a correct store.
  await send(lobby, 'leave');
  let view = (await send(lobby, 'watch', { code, name: 'Lobby' })) as RoomView;
  lobby.sent.length = 0;
  const room = () => (stored.get('sesh') as { room: Room }).room;
  const players: { socket: FakeSocket; token: string }[] = [];

  async function join(name: string, token?: string, refusal?: string) {
    const socket = new FakeSocket(newSeat(Date.now()), name);
    sockets.push(socket);
    await server.onConnect(socket as never);
    const args = { code, name, token };
    const result = (await send(socket, 'join', args, refusal)) as { token: string };
    if (refusal) socket.readyState = 3;
    else players.push({ socket, token: result.token });
  }

  async function lose(peer: FakeSocket) {
    peer.readyState = 3;
    await server.onClose(peer as never);
  }

  async function reset() {
    for (const { socket } of players) {
      if (socket.readyState !== 1) continue;
      await send(socket, 'leave');
      socket.readyState = 3;
    }
    assert.equal(room().members.length, 0);
    sockets.splice(1);
    players.length = 0;
  }

  function observe() {
    for (const frame of lobby.sent.splice(0)) {
      if (frame['ev'] !== 'room' && frame['ev'] !== 'timeline') continue;
      const previous = view;
      view =
        frame['ev'] === 'room'
          ? (frame['room'] as RoomView)
          : {
              ...view,
              timeline: frame['timeline'] as RoomView['timeline'],
              rev: frame['rev'] as number,
            };
      assert.ok(view.rev > previous.rev);
      assert.ok(view.timeline.seq >= previous.timeline.seq);
    }
    const current = room();
    const now = Date.now();
    for (const m of current.members) {
      if (m.goneSince === null) continue;
      assert.ok(now - m.goneSince < RECONNECT_GRACE);
      assert.equal(m.dropped, now - m.goneSince >= DROP_OUT_AFTER);
    }
    assert.equal(view.hostId, current.members.find((m) => !m.dropped)?.id);
    assert.equal(view.control, current.control);
    assert.equal(view.timeline.seq, current.timeline.seq);
    assert.equal(view.timeline.rate, current.timeline.rate);
    assert.equal(view.timeline.hold, current.timeline.hold);
    assert.ok(nextDeadline(current) > now);
    const pos = positionAt(view.timeline, now);
    assert.equal(pos, positionAt(current.timeline, now));
    const members = view.members.map(({ name, dropped, wait, behind }) => [
      name,
      dropped,
      wait,
      !!behind,
    ]);
    assert.deepEqual(
      members,
      current.members.map((m) => [m.name, m.dropped, m.wait, m.waitSpent]),
    );
    const host = view.members.find((m) => m.id === view.hostId)?.name;
    const { hold, rate, seq } = view.timeline;
    return { host, members, hold, rate, seq, pos, control: view.control };
  }

  const press = (peer: FakeSocket, playing: boolean, pos: number) =>
    send(peer, 'intent', { mediaId: '1', playing, pos, at: Date.now(), rolling: false });

  return { players, join, lose, send, press, reset, observe, alarm: () => server.onAlarm() };
}

test('late room alarms agree with alarm-first delivery at playback boundaries', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 100_000 });
  // Reuse each server pair for several independent races to keep the CI run short.
  for (const seed of playbackSeeds('ROOM', 4, 8)) {
    let state = seed;
    const random = (limit: number) => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return Math.floor((state / 2 ** 32) * limit);
    };
    const [early, late] = await Promise.all([fixture(), fixture()]);
    const both = (work: (f: typeof early) => Promise<unknown>) =>
      Promise.all([work(early), work(late)]);
    for (let round = 0; round < 24; round++) {
      const n = 2 + random(PLAYER_LIMIT - 1);
      const kinds = ['seek', 'drop', 'grace', 'ad', 'buffering'] as const;
      const kind = kinds[random(kinds.length)]!;
      const loss = kind === 'drop' || kind === 'grace' ? 1 + random(n - 1) : 0;
      const choices = ['pause', 'play', 'seek', 'new', 'switch', 'control'];
      if (n - loss > 1) choices.push('split');
      if (loss) choices.push('return');
      if (kind === 'seek') choices.push('ready');
      if (kind === 'ad' || kind === 'buffering') choices.push('clear');
      const action = choices[random(choices.length)]!;
      const lateBy = [0, 0, 1, 30, 400, 1_500][random(6)]!;
      const control = random(2) ? 'host' : 'everyone';
      const acknowledged = random(n);
      const position = 500 + random(500);
      const overlap = (kind === 'ad' || kind === 'buffering') && n > 2 && random(2) === 1;
      try {
        await both(async ({ join, players, send, press, lose }) => {
          await join('P0');
          const first = players[0]!.socket;
          await send(first, 'control', { control });
          await press(first, true, 10);
          for (let i = 1; i < n; i++) await join('P' + i);
          if (loss) {
            await Promise.all(players.slice(0, loss).map((peer) => lose(peer.socket)));
          } else if (kind === 'seek') {
            await press(first, true, position);
          } else {
            await send(first, 'wait', { wait: kind });
            if (overlap) await send(players[1]!.socket, 'wait', { wait: 'ad' });
          }
        });
        const { seq } = early.observe();
        if (kind === 'seek') {
          await both(async ({ send, players }) => {
            for (const peer of players.slice(0, acknowledged))
              await send(peer.socket, 'ready', { seq });
          });
        }
        const deadline =
          kind === 'grace'
            ? RECONNECT_GRACE
            : kind === 'drop'
              ? DROP_OUT_AFTER
              : kind === 'seek'
                ? CUE_LIMIT.seek
                : WAIT_LIMIT[kind];
        t.mock.timers.tick(deadline - 1);
        await both((f) => f.alarm());
        const before = early.observe();
        assert.deepEqual(late.observe(), before);
        assert.equal(before.hold, loss ? kind === 'grace' && n - loss === 1 : true);

        t.mock.timers.tick(1 + lateBy);
        // Only delivery order differs. Both rooms see the exact same clock throughout.
        const playAt = before.pos + (before.rate * (1 + lateBy)) / 1_000;
        await early.alarm();
        await both(async ({ players, send, press, join, lose }) => {
          const actor = players[loss]!.socket;
          if (action === 'pause') await press(actor, false, position);
          else if (action === 'play') await press(actor, true, playAt);
          else if (action === 'seek') await press(actor, true, position + 50);
          else if (action === 'split') await lose(actor);
          else if (action === 'control') await send(actor, 'control', { control: 'host' });
          else if (action === 'ready') await send(players[acknowledged]!.socket, 'ready', { seq });
          else if (action === 'return') {
            const refusal = kind === 'grace' ? 'J09' : undefined;
            await Promise.all(
              players.slice(0, loss).map(({ token }, i) => join('Back' + i, token, refusal)),
            );
          } else if (action === 'new') {
            const full = n === PLAYER_LIMIT && kind !== 'grace';
            await join('Guest', undefined, full ? 'J02' : undefined);
          } else
            await send(actor, 'wait', {
              wait: action === 'clear' ? null : kind === 'ad' ? 'buffering' : 'ad',
            });
        });
        await late.alarm();
        const after = late.observe();
        assert.deepEqual(after, early.observe());
        if (action === 'pause')
          assert.deepEqual([after.rate, after.hold, after.pos], [0, false, position]);
        const recovered = action === 'return' && kind === 'drop';
        assert.equal(after.host, recovered ? 'Back0' : 'P' + loss);
        if ((kind === 'buffering' || kind === 'ad') && action === 'switch')
          assert.equal(after.rate, overlap && kind === 'buffering' ? 0 : 1);

        t.mock.timers.tick(WAIT_LIMIT.ad);
        await both((f) => f.alarm());
        const final = early.observe();
        assert.deepEqual(late.observe(), final);
        assert.equal(final.hold, false);
        if (action === 'pause') assert.equal(final.rate, 0);
        if (action === 'play' || action === 'seek')
          assert.equal(final.rate, kind === 'drop' && n - loss === 1 ? 0 : 1);
        await both((f) => f.reset());
      } catch (cause) {
        const file = 'tests/playback-deadlines.test.ts';
        const replay = `WATCHSESH_ROOM_SEED=${seed} pnpm exec tsx --test ${file}`;
        throw new Error(`${replay} round ${round}, ${n} peers, ${kind} +${lateBy}ms, ${action}`, {
          cause,
        });
      }
    }
  }
});
