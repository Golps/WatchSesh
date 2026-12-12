import assert from 'node:assert/strict';
import test from 'node:test';
import { member, RECONNECT_GRACE, type Room } from '../packages/shared/src/index';
import { newSeat } from '../apps/server/src/seat';
import { FakeSocket, roomWith } from './helpers/fake-room';

for (const event of ['onClose', 'onError'] as const) {
  test(`an old socket's queued ${event} cannot drop its replacement`, async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: 100_000 });
    const { server, sockets, stored } = await roomWith({
      now: async () => ({ mode: 'private', callsEnabled: true }),
    });
    const first = new FakeSocket(newSeat(Date.now()), 'first');
    const next = new FakeSocket(newSeat(Date.now()), 'next');
    sockets.push(first, next);
    const join = (socket: FakeSocket, token?: string) =>
      server.onMessage(
        socket as never,
        JSON.stringify({
          id: 1,
          op: 'join',
          args: { code: 'QA234DEFGH', name: 'Alex', token },
        }),
      );
    await join(first);
    const { token, memberId } = first.sent.at(-1)!['value'] as { token: string; memberId: string };
    const viewer = () => member((stored.get('sesh') as { room: Room }).room, memberId);

    // Queue the rejoin first. The old socket is already absent from getConnections
    // when the room goes to release it, but its close still carries the old seat.
    const rejoining = join(next, token);
    first.readyState = 3;
    const closing = server[event](first as never);
    await Promise.all([rejoining, closing]);
    assert.equal(next.state.memberId, memberId);
    assert.equal(viewer()?.goneSince, null);
    t.mock.timers.tick(RECONNECT_GRACE);
    await server.onAlarm();
    assert.equal(viewer()?.goneSince, null);

    // The replacement's own hangup still starts the grace period.
    next.readyState = 3;
    await server[event](next as never);
    assert.equal(viewer()?.goneSince, Date.now());
    t.mock.timers.tick(RECONNECT_GRACE);
    await server.onAlarm();
    assert.equal(viewer(), undefined);
  });
}
