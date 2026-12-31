import { PartySocket } from 'partysocket';
import { railwayHost, SOCKET_RETRY } from '@watchsesh/shared';
import {
  isErrorCode,
  KEEPALIVE,
  readServerFrame,
  Requests,
  WatchSeshError,
  type ArgsOf,
  type ChatLine,
  type ErrorCode,
  type OpName,
  type ReplyOf,
  type RoomView,
  type SiteCommand,
} from '@watchsesh/shared';

// A keep-alive the room doesn't answer this fast means a dead connection that the
// browser still calls open. After a phone is unlocked or changes network, it can
// take minutes to notice.
const ANSWER_WITHIN = 5_000;
// Each new connection counts against the network's connection limit.
const REWATCH_TRIES = 5;

// PartySocket 1.2.0 clones its synthetic handshake failure in browsers as
// new SocketCloseEvent('close', inner). Native close events stay flat.
function failedUpgrade(event: CloseEvent): boolean {
  const { code, reason }: { code: unknown; reason: unknown } = event;
  if (code === 'close' && reason instanceof Event && reason.type === 'close')
    return 'code' in reason && reason.code === 1000 && 'reason' in reason && reason.reason === '';
  return (code === 1000 || code === 1006) && !reason;
}

export type NewSesh = Omit<ArgsOf<'create'>, 'name'>;

/**
 * The website's seat in a sesh: it watches the room and chats from the lobby,
 * while playback itself runs through the extension.
 */
export class RoomClient {
  readonly #socket: PartySocket;
  readonly #requests: Requests;
  #admitted = false;
  #rewatchFailures = 0;
  #generation = 0;
  #closed = false;
  #endReason: ErrorCode | null = null;
  readonly #opening = new Set<(error?: WatchSeshError) => void>();
  #room: RoomView | null = null;
  #chatCursor: string | null | undefined;
  #password: string | undefined;
  #unanswered: ReturnType<typeof setTimeout> | undefined;

  constructor(
    readonly code: string,
    private readonly name: string,
    private readonly callbacks: {
      room: (room: RoomView) => void;
      chat: (line: ChatLine) => void;
      status: (status: 'connecting' | 'live' | 'reconnecting') => void;
      ended: (code: ErrorCode) => void;
    },
  ) {
    this.#socket = new PartySocket({
      host: location.host,
      party: 'rooms',
      room: code,
      maxEnqueuedMessages: 0,
      ...SOCKET_RETRY,
    });
    this.#requests = new Requests((frame) => this.#socket.send(frame));
    this.#socket.addEventListener('message', (event: MessageEvent) => {
      this.#heard();
      const frame = readServerFrame(event.data);
      if (!frame || this.#closed) return;
      if ('re' in frame) this.#requests.settle(frame);
      else if (frame.ev === 'room') this.#show(frame.room);
      else if (frame.ev === 'timeline' && this.#room)
        this.#show({ ...this.#room, rev: frame.rev, timeline: frame.timeline });
      else if (frame.ev === 'chat') this.#showChat(frame.line);
      else if (frame.ev === 'closed') this.#end('J08');
    });
    this.#socket.addEventListener('close', (event: CloseEvent) => {
      this.#heard();
      this.#generation++;
      if (this.#closed) return;
      // PartySocket already reconnects on a close. A sleeping page may have
      // missed the watch deadline, or the server may have throttled the socket.
      if (event.code >= 1008 && isErrorCode(event.reason) && !this.#retryWatch(event.reason))
        return this.#end(event.reason);
      this.#requests.failAll('N02');
      callbacks.status('reconnecting');
    });
    this.#socket.addEventListener('open', () => {
      if (!this.#admitted || this.#closed) return;
      const generation = this.#generation;
      void this.#watch().catch((error: unknown) => {
        // A second drop cancels the pending watch. The next open owns recovery.
        if (this.#closed || generation !== this.#generation) return;
        const reason = error instanceof WatchSeshError ? error.code : 'S01';
        // An unanswered watch can leave the socket looking open indefinitely.
        if (this.#retryWatch(reason)) this.#socket.reconnect();
        else this.#end(reason);
      });
    });
  }

  /** Opens a new sesh when `create` is given, otherwise watches the existing one. */
  async start(create?: NewSesh, password?: string): Promise<void> {
    this.#password = create ? create.password : password;
    await this.#opened();
    if (!create) return this.#watch();
    this.#chatCursor = null; // A newly created room has no earlier messages.
    this.#show(await this.#ask('create', { ...create, name: this.name }));
    this.#admitted = true;
    this.callbacks.status('live');
  }

  /** The video and reconnects use the same admission details, even after the form is cleared. */
  videoJoin(): SiteCommand {
    return {
      do: 'join',
      code: this.code,
      name: this.name,
      ...(this.#password ? { password: this.#password } : {}),
      tab: 'new',
    };
  }

  async chat(text: string): Promise<void> {
    this.keepAlive();
    await this.#ask('chat', { text });
  }

  /** Checks that the room still answers, and reconnects if it doesn't. */
  keepAlive(): void {
    if (this.#closed || this.#socket.readyState !== WebSocket.OPEN) return;
    this.#socket.send(KEEPALIVE.ping);
    this.#unanswered ??= setTimeout(() => this.#socket.reconnect(), ANSWER_WITHIN);
  }

  /** Anything from the room proves the connection works. */
  #heard(): void {
    clearTimeout(this.#unanswered);
    this.#unanswered = undefined;
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#password = undefined;
    this.#heard();
    const reason = this.#endReason ?? 'N02';
    for (const finish of this.#opening) finish(new WatchSeshError(reason));
    this.#requests.failAll(this.#admitted ? 'N02' : reason);
    this.#socket.close();
  }

  async #watch(): Promise<void> {
    const generation = this.#generation;
    const { chat, ...room } = await this.#ask('watch', {
      code: this.code,
      name: this.name,
      ...(this.#password ? { password: this.#password } : {}),
      ...(this.#chatCursor !== undefined ? { afterChat: this.#chatCursor } : {}),
    });
    if (this.#closed || generation !== this.#generation)
      throw new WatchSeshError(this.#endReason ?? 'N02');
    this.#rewatchFailures = 0;
    this.#admitted = true;
    this.#show(room);
    if (chat) {
      for (const line of chat.lines) this.#showChat(line);
      this.#chatCursor = chat.cursor;
    }
    this.callbacks.status('live');
  }

  #showChat(line: ChatLine): void {
    this.#chatCursor = line.id;
    this.callbacks.chat(line);
  }

  #show(room: RoomView): void {
    if (this.#room && room.rev < this.#room.rev) return;
    this.#room = room;
    this.callbacks.room(room);
  }

  #end(code: ErrorCode): void {
    this.#endReason = code;
    this.close();
    // Before admission start() reports the refusal. Showing the ended screen
    // as well would clear the invite before its form can display the error.
    if (this.#admitted) this.callbacks.ended(code);
  }

  #retryWatch(code: ErrorCode): boolean {
    if (!this.#admitted || (code !== 'N05' && code !== 'N06')) return false;
    return ++this.#rewatchFailures < REWATCH_TRIES;
  }

  async #ask<Name extends OpName>(op: Name, args: ArgsOf<Name>): Promise<ReplyOf<Name>> {
    if (this.#closed || this.#socket.readyState !== WebSocket.OPEN)
      throw new WatchSeshError(this.#endReason ?? 'N04');
    const outcome = await this.#requests.send(op, args);
    if (!outcome.ok) throw new WatchSeshError(outcome.code);
    return outcome.value;
  }

  #opened(): Promise<void> {
    if (this.#closed) return Promise.reject(new WatchSeshError(this.#endReason ?? 'N02'));
    if (this.#socket.readyState === WebSocket.OPEN) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const finish = (error?: WatchSeshError) => {
        clearTimeout(timer);
        this.#opening.delete(finish);
        this.#socket.removeEventListener('open', opened);
        this.#socket.removeEventListener('close', failed);
        if (error) reject(error);
        else resolve();
      };
      const opened = () => finish();
      // PartySocket already reconnects. Wait for that connection only while
      // opening, before any create, watch or chat command has been sent.
      let failures = 0;
      const failed = (event: CloseEvent) => {
        if (railwayHost(location.host) && failedUpgrade(event) && ++failures <= 3) return;
        finish(new WatchSeshError('N01'));
      };
      const timer = setTimeout(() => finish(new WatchSeshError('N05')), 8_000);
      this.#opening.add(finish);
      this.#socket.addEventListener('open', opened);
      this.#socket.addEventListener('close', failed);
    });
  }
}
