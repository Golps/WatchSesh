import type { ErrorCode } from './errors';
import {
  replyValue,
  type ArgsOf,
  type OpName,
  type Outcome,
  type Reply,
  type ReplyOf,
} from './wire';

/** How long a request waits for its reply before giving up. */
export const REPLY_WITHIN = 8_000;

type Waiting = {
  readonly op: OpName;
  readonly settle: (outcome: Outcome<unknown>) => void;
  readonly timer: ReturnType<typeof setTimeout>;
};

/**
 * Numbers a client's requests and pairs each reply with the request it
 * answers. Transport-free: the website and the extension each own a socket
 * and hand this its send function and incoming replies.
 */
export class Requests {
  #nextId = 0;
  readonly #waiting = new Map<number, Waiting>();

  constructor(private readonly transmit: (frame: string) => void) {}

  send<Name extends OpName>(op: Name, args?: ArgsOf<Name>): Promise<Outcome<ReplyOf<Name>>> {
    const id = this.#nextId++;
    return new Promise((resolve) => {
      const settle = (outcome: Outcome<unknown>) => {
        const waiting = this.#waiting.get(id);
        if (waiting) clearTimeout(waiting.timer);
        this.#waiting.delete(id);
        resolve(outcome as Outcome<ReplyOf<Name>>);
      };
      const timer = setTimeout(() => settle({ ok: false, code: 'N05' }), REPLY_WITHIN);
      this.#waiting.set(id, { op, settle, timer });
      // A socket can stop accepting frames between the ready-state check and send.
      // Settle through the same path as a close, including removal of its timer.
      try {
        this.transmit(JSON.stringify(args === undefined ? { id, op } : { id, op, args }));
      } catch {
        settle({ ok: false, code: 'N02' });
      }
    });
  }

  /** Delivers a reply from the room to the request it answers. */
  settle(reply: Reply): void {
    const waiting = this.#waiting.get(reply.re);
    waiting?.settle(replyValue(waiting.op, reply));
  }

  /** Ends every unanswered request, e.g. when the socket closes. */
  failAll(code: ErrorCode): void {
    for (const waiting of this.#waiting.values()) waiting.settle({ ok: false, code });
  }
}
