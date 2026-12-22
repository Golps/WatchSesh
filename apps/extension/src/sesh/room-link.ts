import { PartySocket } from 'partysocket';
import {
  CLOSE_OUTDATED,
  isErrorCode,
  KEEPALIVE,
  SOCKET_RETRY,
  readServerFrame,
  Requests,
  type ArgsOf,
  type ErrorCode,
  type OpName,
  type Outcome,
  type ReplyOf,
  type RoomEvent,
} from '@watchsesh/shared';
import { hostOrigin } from '../storage/host';
import { RoomClock } from './clock';

// Sequential clock samples per connection; the fastest one sets the clock.
const CLOCK_SAMPLES = 4;
const OPEN_WITHIN = 8_000;
// A keep-alive the room doesn't answer this fast means a dead socket that the
// browser hasn't noticed yet (after sleep or a network switch, it can take minutes).
const ANSWER_WITHIN = 5_000;
// The room ends a connection that took too long to join or sent too much at
// once, but keeps the member's spot, so this is a drop like any other.
const REJOINABLE = new Set<ErrorCode>(['N05', 'N06']);

export type LinkEvents = {
  /** The socket (re)opened; any earlier membership on it is gone. */
  opened(): void;
  /** The socket dropped and is retrying on its own. */
  dropped(): void;
  /** The room refused this connection for good. */
  refused(code: ErrorCode): void;
  event(event: RoomEvent): void;
};

/**
 * One socket to one sesh's room. It reconnects by itself; whoever owns it
 * rejoins after each `opened`. Requests made while it is down fail at once.
 */
export class RoomLink {
  readonly clock = new RoomClock();
  readonly #socket: PartySocket;
  readonly #requests: Requests;
  #closed = false;
  #openFailure: ErrorCode | null = null;
  readonly #opening = new Set<(result: Outcome<null>) => void>();
  #unanswered: ReturnType<typeof setTimeout> | null = null;

  constructor(
    readonly code: string,
    events: LinkEvents,
  ) {
    const site = new URL(hostOrigin());
    this.#socket = new PartySocket({
      host: site.host,
      protocol: site.protocol === 'https:' ? 'wss' : 'ws',
      party: 'rooms',
      room: code,
      maxEnqueuedMessages: 0,
      ...SOCKET_RETRY,
    });
    this.#requests = new Requests((frame) => this.#socket.send(frame));
    this.#socket.addEventListener('open', () => {
      if (!this.#closed) events.opened();
    });
    this.#socket.addEventListener('message', (message: MessageEvent) => {
      this.#heard();
      const frame = readServerFrame(message.data);
      if (!frame || this.#closed) return;
      if ('re' in frame) this.#requests.settle(frame);
      else events.event(frame);
    });
    this.#socket.addEventListener('close', (event: CloseEvent) => {
      this.#heard();
      if (this.#closed) return;
      // Refusals carry their reason; a client too old to talk to the room
      // can't fix that by retrying.
      const refusal =
        event.code === CLOSE_OUTDATED
          ? 'S03'
          : event.code >= 1008 &&
              event.code <= 1013 &&
              isErrorCode(event.reason) &&
              !REJOINABLE.has(event.reason)
            ? event.reason
            : null;
      if (refusal) {
        this.#openFailure = refusal;
        this.close();
        events.refused(refusal);
      } else {
        this.#requests.failAll('N02');
        events.dropped();
      }
    });
  }

  get open(): boolean {
    return !this.#closed && this.#socket.readyState === WebSocket.OPEN;
  }

  send<Name extends OpName>(op: Name, args?: ArgsOf<Name>): Promise<Outcome<ReplyOf<Name>>> {
    if (!this.open) return Promise.resolve({ ok: false, code: this.#openFailure ?? 'N04' });
    return this.#requests.send(op, args);
  }

  /** Resolves once the socket is open, or fails after a while. */
  opened(): Promise<Outcome<null>> {
    if (this.open) return Promise.resolve({ ok: true, value: null });
    if (this.#closed) return Promise.resolve({ ok: false, code: this.#openFailure ?? 'N02' });
    return new Promise((resolve) => {
      const finish = (outcome: Outcome<null>) => {
        clearTimeout(timer);
        this.#opening.delete(finish);
        this.#socket.removeEventListener('open', ready);
        resolve(outcome);
      };
      const ready = () => finish({ ok: true, value: null });
      const timer = setTimeout(() => finish({ ok: false, code: 'N01' }), OPEN_WITHIN);
      this.#opening.add(finish);
      this.#socket.addEventListener('open', ready);
    });
  }

  /** Samples the room's clock. Best effort: a failed sample keeps the estimate so far. */
  async syncClock(samples = CLOCK_SAMPLES): Promise<void> {
    this.clock.reset();
    for (let sample = 0; sample < samples; sample += 1) {
      const sentAt = Date.now();
      const reply = await this.send('time');
      if (!reply.ok) return;
      this.clock.observe(reply.value.now, sentAt, Date.now(), reply.value.received);
    }
  }

  /** Keeps the connection, and the extension's service worker, awake. */
  keepAlive(): void {
    if (!this.open) return;
    this.#socket.send(KEEPALIVE.ping);
    this.#unanswered ??= setTimeout(() => {
      this.#unanswered = null;
      this.restart();
    }, ANSWER_WITHIN);
  }

  /** Anything from the room proves the socket still works. */
  #heard(): void {
    if (this.#unanswered === null) return;
    clearTimeout(this.#unanswered);
    this.#unanswered = null;
  }

  /** Drops the socket so it reconnects, e.g. after a join that failed on an open socket. */
  restart(): void {
    if (!this.#closed) this.#socket.reconnect();
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#heard();
    for (const finish of this.#opening) finish({ ok: false, code: this.#openFailure ?? 'N02' });
    this.#socket.close();
    // A server refusal can race admission after the WebSocket has already opened.
    this.#requests.failAll(this.#openFailure ?? 'N02');
  }
}
