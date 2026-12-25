import { CLOSE_OUTDATED, FRAME_LIMIT, KEEPALIVE, readRequest } from '@watchsesh/shared';
import type { ErrorCode } from '@watchsesh/shared';
import { ADMIT_WITHIN, countFrame, newSeat } from './seat';

const refuse = (code: ErrorCode) => ({ ok: false, code });

/**
 * Answers a socket for a code this server never issued. Browsers can't read a
 * refused WebSocket request, so it opens and gives the answers an empty room
 * would, without waking a room object.
 */
export function answerUnknownRoom(): Response {
  const { 0: client, 1: socket } = new WebSocketPair();
  socket.accept();
  let seat = newSeat(Date.now());
  const late = setTimeout(() => socket.close(1008, 'N05'), ADMIT_WITHIN);
  const close = (code: number, reason: string) => {
    clearTimeout(late);
    socket.close(code, reason);
  };
  socket.addEventListener('close', () => clearTimeout(late));
  socket.addEventListener('error', () => clearTimeout(late));
  socket.addEventListener('message', ({ data }) => {
    if (data === KEEPALIVE.ping) return socket.send(KEEPALIVE.pong);
    const now = Date.now();
    const counted = countFrame(seat, now);
    seat = counted.seat;
    if (counted.over) return close(1008, 'N06');
    if (typeof data !== 'string' || data.length > FRAME_LIMIT) return close(1009, 'S03');
    const read = readRequest(data);
    if (!read.ok && read.id === null) return close(CLOSE_OUTDATED, 'S03');
    const id = read.ok ? read.request.id : read.id;
    const answer = !read.ok
      ? refuse('S03')
      : read.request.op === 'time'
        ? { ok: true, value: { now, received: now } }
        : refuse(read.request.op === 'create' ? 'J18' : 'J01');
    socket.send(JSON.stringify({ re: id, ...answer }));
  });
  return new Response(null, { status: 101, webSocket: client });
}
