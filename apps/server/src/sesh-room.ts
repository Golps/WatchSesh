import {
  memberRetirements,
  roomRetirements,
  saveWithRetirements,
  retireSession,
  nextRetirement,
  cleanRetiredCalls,
  clearRoomKeepingRetirements,
} from './call-retirement';
import { Server, type Connection } from 'partyserver';
import { analyticsOn, count, openForBucket } from './analytics';
import { CallLiveness } from './call-liveness';
import { sha256 } from './hash';
import { ACCESS_CHANGED_PATH, accessControl, type AccessEnv } from './service-access';
import { PRIVATE_POLICY, type ServicePolicy } from '@watchsesh/shared';
import { protectSession, matchesPassword, type PasswordVerifier } from './session-password';
import {
  CLOSE_OUTDATED,
  DROP_OUT_AFTER,
  FRAME_LIMIT,
  KEEPALIVE,
  LIFETIME,
  PLAYER_LIMIT,
  SERVICES,
  cleanName,
  WatchSeshError,
  describeError,
  hostOf,
  isOver,
  isPhoto,
  mayControl,
  member,
  memberByKey,
  nextDeadline,
  openRoom,
  photosOf,
  readRequest,
  reanchor,
  step,
  viewOf,
  type ArgsOf,
  type Avatar,
  type ChatLine,
  type ErrorCode,
  type Op,
  type ClientRequest,
  type Room,
  type RoomEvent,
  type RoomInput,
} from '@watchsesh/shared';
import {
  bearerToken,
  CALL_PATH,
  callError,
  forwardToRealtime,
  ownsCallSessions,
  parseCallRequest,
  type CallEnv,
} from './call';
import { callBytesPerSecond, USAGE_REPORT_EVERY, type CallAllowance } from './call-usage';
import type { ServiceAccess } from './service-access';
import type { BudgetEnv, RealtimeBudget } from './realtime-budget';
import {
  awaitsAdmission,
  countFrame,
  hearsRoom,
  JOIN_TRIES,
  newSeat,
  PASSWORD_TRIES,
  SILENT_AFTER,
  SOCKETS_PER_ROOM,
  WATCHERS_PER_ROOM,
  ADMIT_WITHIN,
  type Seat,
} from './seat';

export interface Env extends CallEnv, BudgetEnv, AccessEnv {
  rooms: DurableObjectNamespace<SeshRoom>;
  REALTIME_BUDGET: DurableObjectNamespace<RealtimeBudget>;
  ASSETS: Fetcher;
  CONNECTION_LIMITER: RateLimit;
  CALL_LIMITER: RateLimit;
}

type Saved = { room: Room; rev: number };

const SAVED_ROOM = 'sesh';
// Since when the room's live call has been counting toward the monthly budget.
const CALL_SINCE = 'call-since';
// The latest chat lines, handed to everyone who joins or rejoins.
const RECENT_CHAT = 'chat';
const RECENT_CHAT_KEPT = 50;
// When each call page last said it is still in the call (call-liveness.ts).
const CALL_SEEN = 'call-seen';
// Set on a room WatchSesh.com may count when it closes (analytics.ts).
const COUNTED = 'counted';
// How long a room trusts the call budget's last answer.
const ALLOWANCE_TRUSTED_FOR = 60_000;
// How long the last answer stands while the call budget can't be reached: long
// enough that one missed usage report (and its retry) never ends a call.
const BUDGET_SILENCE_ALLOWED = 2 * USAGE_REPORT_EVERY + 60_000;
// The call budget's last answer, kept so a room waking from hibernation still knows it.
const BUDGET_HEARD = 'budget-heard';
type BudgetHeard = { at: number; allowance: CallAllowance };
const BUDGET_HEARD_SAVED_EVERY = 60_000;
// An existing room can keep playing during a transient control-plane outage.
// A new socket still requires a fresh instance policy at the Worker.
const ACCESS_SEEN = 'instance-policy-seen';
type AccessSeen = { policy: ServicePolicy; at: number };
const ACCESS_RECHECK_MS = 10 * 60_000;
const ACCESS_RETRY_MS = 5_000;

type Answer = { ok: true; value: unknown } | { ok: false; code: ErrorCode };
const done = (value: unknown = null): Answer => ({ ok: true, value });
const refuse = (code: ErrorCode): Answer => ({ ok: false, code });

/**
 * One sesh. Every event becomes a `RoomInput` for the shared reducer; this
 * class only checks who may do what, stores the result, and tells everyone.
 * Rooms hibernate between events: per-socket state lives in each connection's
 * attachment (`Seat`) and the room is reloaded from storage on wake.
 */
export class SeshRoom extends Server<Env> {
  static override options = { hibernate: true };

  #room: Room | null = null;
  #rev = 0;
  #callSince: number | null = null;
  #chat: ChatLine[] = [];
  #password: PasswordVerifier | null = null;
  #retireAt: number | null = null;
  // The alarm this object last set (null: none). Unknown after a wake from
  // hibernation. Every setAlarm is a billed storage write, so unchanged ones are skipped.
  #alarmAt: number | null | undefined = undefined;
  #checkPlayersAt = 0;
  // What the call budget last allowed, and until when that answer may be reused.
  #allowance: CallAllowance = 'video';
  #allowanceUntil = 0;
  // When the call budget last answered at all, and when that was last saved.
  #budgetHeardAt = 0;
  #budgetSavedAt = 0;
  #queue: Promise<unknown> = Promise.resolve();
  #policy: ServicePolicy = PRIVATE_POLICY;
  // False until the control plane has answered once since this object woke.
  #policyKnown = false;
  #policyUntil = 0;
  #checkedDisabledCalls = false;
  #accessRefresh: Promise<void> | null = null;
  // Access changed while an older question was still out; ask again when it lands.
  #accessAskAgain = false;
  #callLiveness = new CallLiveness();

  /** Runs events one at a time, in arrival order, even across awaits. */
  #inOrder(work: () => Promise<void>): Promise<void> {
    const run = this.#queue.then(work, work);
    this.#queue = run.catch(() => undefined);
    return run;
  }

  override async onStart(): Promise<void> {
    this.ctx.setWebSocketAutoResponse(
      new WebSocketRequestResponsePair(KEEPALIVE.ping, KEEPALIVE.pong),
    );
    const saved = await this.ctx.storage.get<Saved>(SAVED_ROOM);
    // Anything not in today's shape (an older deploy's room) is simply gone.
    if (saved && typeof saved.rev === 'number' && saved.room?.timeline) {
      this.#room = saved.room;
      this.#rev = saved.rev;
    }
    this.#callSince = (await this.ctx.storage.get<number>(CALL_SINCE)) ?? null;
    this.#retireAt = await nextRetirement(this.ctx.storage);
    this.#password = (await this.ctx.storage.get<PasswordVerifier>('password')) ?? null;
    this.#chat = (await this.ctx.storage.get<ChatLine[]>(RECENT_CHAT)) ?? [];
    this.#callLiveness = new CallLiveness(
      (await this.ctx.storage.get<Record<string, number>>(CALL_SEEN)) ?? {},
    );
    const heard = await this.ctx.storage.get<BudgetHeard>(BUDGET_HEARD);
    if (heard) {
      this.#allowance = heard.allowance;
      this.#budgetHeardAt = this.#budgetSavedAt = heard.at;
    }
    const seen = await this.ctx.storage.get<AccessSeen>(ACCESS_SEEN);
    if (seen) {
      this.#policy = seen.policy;
      this.#policyKnown = true;
      this.#policyUntil = seen.at + ACCESS_RECHECK_MS;
    }
    await this.#missVanished();
  }

  /**
   * Counts members with no connection left as lost. A connection normally says
   * so itself when it closes, but not when the room was restarted under it (a
   * deploy does that) or its computer went to sleep, and a member nobody misses
   * would hold a spot, and hold the room open, for as long as the room lives.
   */
  async #missVanished(closing?: Connection<Seat>): Promise<void> {
    const room = this.#room;
    if (!room) return;
    const now = Date.now();
    // Losing the last unready player can start playback even without a tick.
    // An expired room must wait for closure, never release a cue.
    if (isOver(room, now)) return;
    this.#checkPlayersAt = now + DROP_OUT_AFTER;
    const here = new Set<string>();
    for (const socket of this.getConnections<Seat>()) {
      const id = socket.state?.memberId;
      // A late close must not count against a replacement socket for the same member.
      if (!id || socket === closing || socket.readyState !== WebSocket.OPEN) continue;
      if (this.#wentSilent(socket, now)) socket.close(1001, 'No answer');
      else here.add(id);
    }
    const connected = room.members.filter((each) => each.goneSince === null);
    const missing = connected.filter((each) => !here.has(each.id));
    if (!missing.length) return;
    let next = room;
    if (missing.length < connected.length && nextDeadline(room) <= now)
      next = step(room, { kind: 'tick' }, now);
    next = step(next, { kind: 'lostMany', ids: missing.map((each) => each.id) }, now);
    if (!closing) log('members_vanished');
    await this.#commit(next);
  }

  /**
   * Whether a connection's keep-alives have stopped. Sleep or a lost network
   * closes nothing, and it can take the host's network many minutes to notice.
   */
  #wentSilent(socket: Connection<Seat>, now: number): boolean {
    const answered = this.ctx.getWebSocketAutoResponseTimestamp(socket);
    if (answered === null) return false;
    // A waking player may send a command before the next ping. The current
    // burst began with a frame, so it also proves the socket was alive.
    const heard = Math.max(answered.getTime(), socket.state?.burstStart ?? 0);
    return now - heard > SILENT_AFTER;
  }

  /**
   * Whether another website viewer fits. A silent one may only be a page their
   * phone put to sleep, which gets the chat it missed when it wakes, so it keeps
   * its connection until someone needs the place.
   */
  #fitsWatcher(now: number): boolean {
    const watchers = [...this.getConnections<Seat>()].filter(
      (socket) => socket.state?.lobbyName != null,
    );
    if (watchers.length < WATCHERS_PER_ROOM) return true;
    const silent = watchers.find((socket) => this.#wentSilent(socket, now));
    if (silent) releaseSeat(silent, 1001, 'No answer');
    return silent !== undefined;
  }

  override async onConnect(connection: Connection<Seat>): Promise<void> {
    connection.setState(newSeat(Date.now()));
    const sockets = [...this.getConnections<Seat>()];
    if (sockets.length > SOCKETS_PER_ROOM) {
      // The newest connection may be a member coming back. Make room by dropping
      // the connection that has gone longest without joining or watching.
      const idle = sockets
        .filter((socket) => socket !== connection && awaitsAdmission(socket.state))
        .toSorted((a, b) => a.state!.admitBy - b.state!.admitBy)[0];
      log('socket_refused', { why: 'room_full', made_room: !!idle });
      // No error code in the reason: a browser that was about to join just reconnects.
      if (idle) idle.close(1013, 'Room busy');
      else {
        connection.close(1013, 'J02');
        return;
      }
    }
    await this.#planAlarm();
  }

  override onMessage(connection: Connection<Seat>, frame: string | ArrayBuffer): Promise<void> {
    const receivedAt = Date.now();
    return this.#inOrder(() => this.#receive(connection, frame, receivedAt));
  }

  override onClose(connection: Connection<Seat>): Promise<void> {
    return this.#inOrder(() => this.#hangUp(connection));
  }

  override onError(connection: Connection<Seat>): Promise<void> {
    return this.#inOrder(() => this.#hangUp(connection));
  }

  override async onAlarm(): Promise<void> {
    // Run due playback cues before provider cleanup, which can take seconds.
    let clean = false;
    try {
      await this.#inOrder(async () => {
        this.#alarmAt = null;
        await this.#checkAccess();
        clean = this.#retireAt !== null && this.#retireAt <= Date.now();
        if (clean) this.#retireAt = null;
        await this.#wake();
      });
      if (clean) await cleanRetiredCalls(this.ctx.storage, this.env, Date.now());
    } finally {
      // Other members can leave while the provider responds. Re-read the queue.
      if (clean) {
        await this.#inOrder(async () => {
          const next = await nextRetirement(this.ctx.storage);
          this.#retireAt = next === null ? null : Math.max(Date.now() + 1_000, next);
          await this.#planAlarm();
        });
      }
    }
  }

  /** Voice and video signalling for members; see call.ts. */
  override async onRequest(request: Request): Promise<Response> {
    const prefix = `/parties/rooms/${this.name}/${CALL_PATH}`;
    const path = new URL(request.url).pathname;
    // From the control plane only (the Worker routes nothing else here): access changed.
    if (path === `/parties/rooms/${this.name}/${ACCESS_CHANGED_PATH}`) {
      if (this.#room || [...this.getConnections()].length > 0)
        await this.#inOrder(() => this.#checkAccess(true).then(() => undefined));
      return new Response(null, { status: 204 });
    }
    if (!path.startsWith(prefix)) return callError(404, 'S03');
    // The Worker already checked this caller's access; the room only refreshes
    // its own copy when that has gone stale, so call heartbeats don't each ask.
    await this.#inOrder(() => this.#checkAccess().then(() => undefined));
    if (this.#policy.mode === 'maintenance') return callError(503, 'J19');
    const token = bearerToken(request);
    const room = this.#room;
    const caller = room && token ? memberByKey(room, await sha256(token)) : undefined;
    if (!room || !caller) return callError(401, 'C09');

    const call = await parseCallRequest(request, prefix);
    if (call instanceof Response) return call;
    // Without a Realtime app nothing is metered, and SFU calls answer C01 below.
    const metered = !!this.env.REALTIME_SFU_APP_ID && !!this.env.REALTIME_SFU_APP_TOKEN;
    const startsMedia = call.kind === 'sfu' ? call.opensMedia : call.call !== null;
    if (
      startsMedia &&
      (!this.#policy.callsEnabled || request.headers.get('X-WatchSesh-Calls') === 'off')
    )
      return callError(503, 'C12');
    const allowance = startsMedia && metered ? await this.#allowanceNow() : this.#allowance;
    if (startsMedia && allowance === 'none') return callError(503, 'C02');

    if (call.kind === 'sfu') {
      // TURN credentials end when the room must have closed.
      const ttl = Math.max(60, Math.ceil((room.createdAt + LIFETIME - Date.now()) / 1000));
      return forwardToRealtime(
        request,
        call,
        caller.id,
        prefix,
        this.env,
        this.ctx.storage,
        ttl,
        () => {
          const current = this.#room;
          if (!current?.members.some((viewer) => viewer.id === caller.id)) return [];
          return current.members.flatMap((viewer) => (viewer.call ? [viewer.call] : []));
        },
        () =>
          this.#policy.callsEnabled &&
          this.#policy.mode !== 'maintenance' &&
          !!this.#room?.members.some((viewer) => viewer.id === caller.id),
        (sessionId) =>
          this.#inOrder(async () => {
            await retireSession(this.ctx.storage, sessionId, Date.now());
            this.#retireAt = await nextRetirement(this.ctx.storage);
            await this.#planAlarm();
          }),
      );
    }
    if (call.call && !(await ownsCallSessions(call.call, caller.id, this.ctx.storage))) {
      return callError(403, 'C10');
    }
    // While video is paused nobody advertises it, so nobody can pull it either.
    if (call.call?.video && allowance !== 'video') return callError(403, 'C11');
    await this.#inOrder(async () => {
      this.#callLiveness.heard(caller.id, call.call !== null, Date.now());
      await this.ctx.storage.put(CALL_SEEN, this.#callLiveness.saved());
      if (this.#room) await this.#apply({ kind: 'call', id: caller.id, call: call.call });
    });
    return Response.json({ ok: true });
  }

  // --- socket frames --------------------------------------------------------

  async #receive(
    connection: Connection<Seat>,
    frame: string | ArrayBuffer,
    receivedAt: number,
  ): Promise<void> {
    if (!(await this.#checkAccess()) || connection.readyState !== WebSocket.OPEN) return;
    const now = Date.now();
    const counted = countFrame(connection.state ?? newSeat(now), now);
    connection.setState(counted.seat);
    if (counted.over) {
      connection.close(1008, 'N06');
      return;
    }
    const size = typeof frame === 'string' ? frame.length : frame.byteLength;
    if (size > FRAME_LIMIT) {
      log('frame_refused', { why: 'too_large', size });
      connection.close(1009, 'S03');
      return;
    }

    const read = readRequest(typeof frame === 'string' ? frame : new TextDecoder().decode(frame));
    if (!read.ok) {
      log('frame_refused', { why: 'unreadable' });
      if (read.id === null) connection.close(CLOSE_OUTDATED, 'S03');
      else reply(connection, read.id, refuse('S03'));
      return;
    }

    let answer: Answer;
    try {
      answer = await this.#handle(connection, read.request, now, receivedAt);
    } catch (error) {
      log('op_failed', { op: read.request.op, error: describeError(error) });
      answer = error instanceof WatchSeshError ? refuse(error.code) : refuse('S02');
    }
    if (connection.readyState === WebSocket.OPEN) reply(connection, read.request.id, answer);
  }

  async #handle(
    connection: Connection<Seat>,
    request: ClientRequest,
    checkedAt: number,
    receivedAt: number,
  ): Promise<Answer> {
    const seat = connection.state ?? newSeat(checkedAt);
    // Only a current player can defer loss detection to the final departure.
    // A rejected leave from the lobby must not keep an idle room alive.
    const departing =
      request.op === 'leave' &&
      seat.memberId &&
      this.#room &&
      member(this.#room, seat.memberId)?.goneSince === null
        ? seat.memberId
        : null;
    // Recheck at the idle deadline even if a recent frame saw players online.
    if (
      !departing &&
      (checkedAt >= this.#checkPlayersAt || (this.#room && checkedAt >= this.#room.closesAt))
    )
      await this.#missVanished();
    const now = Date.now();
    if (this.#room && isOver(this.#room, now)) {
      await this.#close();
      return refuse('J08');
    }
    await this.#tickIfDue(now, departing);
    const room = this.#room;
    const me = seat.memberId && room ? member(room, seat.memberId) : undefined;

    switch (request.op) {
      case 'create':
        return this.#create(connection, seat, request.args, now);
      case 'watch': {
        if (!room || request.args.code !== room.code) return refuse('J01');
        if (seat.memberId) return refuse('S03');
        if (this.#password && !(await this.#unlock(connection, request.args.password)))
          return refuse('J15');
        // A page that reconnects keeps its id, and replaces what it left behind.
        this.#releaseOtherSockets(
          connection,
          (socket) => socket.id === connection.id && socket.state?.lobbyName != null,
        );
        // Watchers share the room's sockets with players, who must always fit.
        if (seat.lobbyName === null && !this.#fitsWatcher(now)) return refuse('J02');
        connection.setState({
          ...connection.state!,
          lobbyName: cleanName(request.args.name),
        });
        const { afterChat } = request.args;
        // Send the newest cursor even on initial admission. A reconnect can
        // then ask for only unseen retained messages, without replaying chat on
        // every join. If a cursor has aged out, all retained lines are newer.
        const index = this.#chat.findIndex((line) => line.id === afterChat);
        return done({
          ...this.#view(room, this.#rev, now),
          chat: {
            cursor: this.#chat.at(-1)?.id ?? null,
            lines: afterChat === undefined ? [] : this.#chat.slice(index + 1),
          },
        });
      }
      case 'join':
        return this.#join(connection, seat, request.args, now, receivedAt);
      case 'time':
        // Queued room work and access checks are server time, not network delay.
        return done({ now: Date.now(), received: receivedAt });
      case 'chat': {
        if (!room || (!me && seat.lobbyName === null)) return refuse('J09');
        const parent = request.args.replyTo
          ? this.#chat.find((line) => line.id === request.args.replyTo)
          : undefined;
        if (request.args.replyTo && !parent) return refuse('J17');
        const line: ChatLine = {
          ...(parent
            ? {
                replyTo: {
                  id: parent.id,
                  from: parent.from,
                  name: parent.name,
                  text: parent.text,
                },
              }
            : {}),
          id: crypto.randomUUID(),
          from: me?.id ?? null,
          name: me?.name ?? seat.lobbyName!,
          text: request.args.text,
          at: now,
        };
        const chat = [...this.#chat, line].slice(-RECENT_CHAT_KEPT);
        await this.ctx.storage.put(RECENT_CHAT, chat);
        this.#chat = chat;
        this.#tell({ ev: 'chat', line });
        return done();
      }
    }

    // Everything below is for members only.
    if (!room) return refuse('J01');
    if (!me) return refuse('J09');
    return this.#memberOp(connection, room, me.id, request, now);
  }

  async #memberOp(
    connection: Connection<Seat>,
    room: Room,
    id: string,
    request: Exclude<Op, { op: 'create' | 'watch' | 'join' | 'time' | 'chat' }>,
    now: number,
  ): Promise<Answer> {
    switch (request.op) {
      case 'diagnostics':
        // Acknowledge older extensions after the same membership check.
        return done();
      case 'profile':
        if (!request.args.name.replace(/\p{Cc}/gu, '').trim()) return refuse('J11');
        try {
          await this.#apply({
            kind: 'profile',
            id,
            name: request.args.name,
            avatar: request.args.avatar,
            ...(request.args.avatarColor !== undefined
              ? { avatarColor: request.args.avatarColor }
              : {}),
          });
        } finally {
          // Photos travel separately. Use the saved change, even if scheduling
          // an alarm failed after the write and a retry would be a no-op.
          this.#tellPhoto(id, member(room, id)?.avatar, member(this.#room!, id)?.avatar);
        }
        return done(this.#view(this.#room!, this.#rev, now));
      case 'password': {
        if (hostOf(room) !== id) return refuse('J13');
        const verifier =
          request.args.password === null ? null : await protectSession(request.args.password);
        const rev = this.#rev + 1;
        await this.ctx.storage.put({
          password: verifier,
          [SAVED_ROOM]: { room, rev } satisfies Saved,
        });
        this.#password = verifier;
        this.#rev = rev;
        if (verifier)
          for (const socket of this.getConnections<Seat>()) {
            if (socket.state?.lobbyName != null) releaseSeat(socket, 1008, 'J15');
          }
        this.#tell({ ev: 'room', room: this.#view(room, this.#rev, now) });
        return done();
      }
      case 'remove': {
        if (hostOf(room) !== id) return refuse('J13');
        const target = request.args.memberId;
        if (target === id || !member(room, target)) return refuse('J09');
        await this.#removeMember(target);
        return done();
      }
      case 'leave': {
        // The final viewer can leave before queued close callbacks run.
        // Settle all losses together so no closed player can release a hold.
        const beforeLeave = this.#hasLivePlayer(room, now, id)
          ? room
          : step(room, { kind: 'lostMany', ids: room.members.map((m) => m.id) }, now);
        await this.#commit(step(beforeLeave, { kind: 'leave', id }, now));
        connection.setState({
          ...connection.state!,
          memberId: null,
          admitBy: now + ADMIT_WITHIN,
        });
        await this.#planAlarm();
        return done();
      }
      case 'intent': {
        if (!mayControl(room, id)) return refuse('J12');
        if (!SERVICES[room.service].validMedia(request.args.mediaId)) return refuse('S03');
        // A second offline episode can be ready by the time a solo rejoin
        // reaches the tab. A guest may have joined without advancing the clock.
        if (
          request.args.replaySeq !== undefined &&
          request.args.mediaId !== room.timeline.mediaId &&
          room.members.some((each) => each.id !== id && !each.dropped)
        )
          return done(this.#view(room, this.#rev, now));
        await this.#apply({ kind: 'intent', id, intent: request.args }, connection);
        return done(this.#view(this.#room!, this.#rev, now));
      }
      case 'wait':
        await this.#apply({ kind: 'wait', id, wait: request.args.wait });
        // An identical retry can repair the alarm without renewing the wait.
        if (this.#room === room) await this.#planAlarm();
        return done();
      case 'measure':
        // Only the start lead uses this, so nobody needs to hear about it.
        await this.#apply(
          { kind: 'measure', id, roundTrip: request.args.roundTrip },
          connection,
          false,
        );
        return done();
      case 'ready':
        await this.#apply({ kind: 'ready', id, seq: request.args.seq });
        return done();
      case 'continue':
        if (!mayControl(room, id)) return refuse('J12');
        await this.#apply({ kind: 'continue', id, seq: request.args.seq });
        return done();
      case 'control':
        if (hostOf(room) !== id) return refuse('J12');
        await this.#apply({ kind: 'control', control: request.args.control });
        return done();
      case 'stopped': {
        // Undo a pause the service fired just before stopping, then explain.
        await this.#apply({ kind: 'stopped', id });
        const who = member(this.#room!, id)!;
        this.#tell({
          ev: 'stopped',
          member: { id, name: who.name },
          reason: request.args.reason,
        });
        return done();
      }
    }
  }

  async #create(
    connection: Connection<Seat>,
    seat: Seat,
    args: ArgsOf<'create'> & {},
    now: number,
  ): Promise<Answer> {
    if (seat.memberId || seat.lobbyName !== null) return refuse('J03');
    if (this.#room) return refuse('J10');
    if (!SERVICES[args.service].validMedia(args.mediaId)) return refuse('S03');
    const denied = await accessControl(this.env).consumeRoomGrant(this.name, args.proof);
    const counted = denied === 'counted';
    if (denied && !counted) return refuse(denied);
    const room = openRoom(this.name, { ...args, title: args.title ?? '' }, now);
    await this.#store(
      room,
      args.password ? await protectSession(args.password) : null,
      counted ? { [COUNTED]: true } : {},
    );
    if (counted) count(this.env, 'room-created');
    await this.#planAlarm();
    await this.#checkAccess(true);
    connection.setState({ ...seat, lobbyName: cleanName(args.name) });
    return done(this.#view(room, this.#rev, now));
  }

  async #join(
    connection: Connection<Seat>,
    seat: Seat,
    args: ArgsOf<'join'> & {},
    now: number,
    receivedAt: number,
  ): Promise<Answer> {
    const room = this.#room;
    if (!room || args.code !== room.code) return refuse('J01');
    const tries = seat.joinTries + 1;
    connection.setState({ ...seat, joinTries: tries });
    if (tries > JOIN_TRIES) {
      log('join_refused', { why: 'too_many_tries' });
      connection.close(1008, 'J04');
      return refuse('J04');
    }

    // A valid token reclaims its member, even in a full room: that member
    // still holds a spot. A connection plays as one member at a time, so a
    // repeated join replaces its earlier membership rather than adding one.
    const usedKey = args.token ? await sha256(args.token) : undefined;
    const reclaimed = usedKey ? memberByKey(room, usedKey) : undefined;
    const previous = seat.memberId && member(room, seat.memberId) ? seat.memberId : null;
    if (!reclaimed && !previous && room.members.length >= PLAYER_LIMIT) return refuse('J02');
    if (args.token && !reclaimed) return refuse('J09');
    if (!reclaimed && this.#password && !(await this.#unlock(connection, args.password)))
      return refuse('J15');

    const id = reclaimed?.id ?? crypto.randomUUID();
    const token = crypto.randomUUID();
    let next =
      previous && previous !== id ? step(room, { kind: 'leave', id: previous }, now) : room;
    next = step(
      next,
      {
        kind: 'join',
        id,
        name: args.name,
        key: await sha256(token),
        ...(reclaimed && usedKey ? { usedKey } : {}),
        ...(args.avatar !== undefined ? { avatar: args.avatar } : {}),
        ...(args.avatarColor !== undefined ? { avatarColor: args.avatarColor } : {}),
      },
      now,
    );
    if (args.roundTrip !== undefined) {
      next = step(next, { kind: 'measure', id, roundTrip: args.roundTrip }, now);
    }
    // A peer can join without advancing the timeline. Check the newly joined
    // room here so admission and any solo title recovery share one commit.
    const resume = args.resumeTitle;
    const solo =
      reclaimed &&
      mayControl(next, id) &&
      !next.members.some((each) => each.id !== id && !each.dropped);
    let resumedTitle = false;
    if (
      solo &&
      resume &&
      resume.mediaId !== next.timeline.mediaId &&
      SERVICES[next.service].validMedia(resume.mediaId)
    ) {
      const { controlSeq, ...choice } = resume;
      next = step(
        next,
        {
          kind: 'intent',
          id,
          intent: { ...choice, replayControlSeq: controlSeq, rolling: choice.playing, at: now },
        },
        now,
      );
      resumedTitle = next.timeline.mediaId === choice.mediaId;
    }
    // Stored first: a join that can't be saved must leave this connection, and
    // any other the member is still on, as they were.
    await this.#commit(next, connection);
    connection.setState({
      ...connection.state!,
      memberId: id,
      lobbyName: null,
    });
    if (reclaimed) this.#releaseOtherSockets(connection, (socket) => socket.state?.memberId === id);
    this.#tellPhoto(id, reclaimed?.avatar, member(next, id)?.avatar, connection);
    return done({
      timing: { received: receivedAt, sent: Date.now() },
      ...(resumedTitle && { resumedTitle: true as const }),
      ...(solo && !resume && { canRetryTitle: true as const }),
      memberId: id,
      token,
      room: this.#view(this.#room!, this.#rev, now),
      chat: this.#chat,
      photos: photosOf(next),
    });
  }

  // --- lifecycle --------------------------------------------------------------

  #hasLivePlayer(room: Room, now: number, departing?: string | null): boolean {
    return [...this.getConnections<Seat>()].some((socket) => {
      const id = socket.state?.memberId;
      return (
        socket.readyState === WebSocket.OPEN &&
        id &&
        id !== departing &&
        member(room, id)?.goneSince === null &&
        !this.#wentSilent(socket, now)
      );
    });
  }

  // Frames and disconnects can beat a due alarm. Resolve expired waits, seats
  // and host changes before deciding what the next event is allowed to do.
  async #tickIfDue(now: number, departing?: string | null): Promise<void> {
    const room = this.#room;
    if (!room || nextDeadline(room) > now || isOver(room, now)) return;
    if (
      room.members.some((m) => m.goneSince === null) &&
      !this.#hasLivePlayer(room, now, departing)
    ) {
      if (departing) return;
      await this.#missVanished();
    }
    await this.#apply({ kind: 'tick' });
  }

  async #hangUp(connection: Connection<Seat>): Promise<void> {
    if (connection.state?.memberId) await this.#missVanished(connection);
    await this.#planAlarm();
  }

  async #wake(): Promise<void> {
    const now = Date.now();
    await this.#missVanished();
    if (this.#room && isOver(this.#room, now)) {
      await this.#close();
      return;
    }
    for (const connection of this.getConnections<Seat>()) {
      const seat = connection.state;
      if (awaitsAdmission(seat) && seat.admitBy <= now) connection.close(1008, 'N05');
    }
    // A delayed usage report must not stall an already due playback cue.
    await this.#tickIfDue(now);
    if (this.#room && this.#callSince !== null && this.#callSince + USAGE_REPORT_EVERY <= now) {
      await this.#adoptAllowance(await this.#reportCallUsage(this.#room, now));
    }
    if (this.#room) await this.#expireQuietCalls(now);
    await this.#planAlarm();
  }

  /** Stops showing calls whose pages closed without saying goodbye. */
  async #expireQuietCalls(now: number): Promise<void> {
    const room = this.#room;
    if (!room) return;
    let next = room;
    for (const id of this.#callLiveness.stale(room, now)) {
      next = step(next, { kind: 'call', id, call: null }, now);
      log('call_expired', { why: 'quiet' });
    }
    if (next === room) return;
    await this.ctx.storage.put(CALL_SEEN, this.#callLiveness.saved());
    await this.#commit(next);
  }

  async #close(): Promise<void> {
    await this.#endCalls('room_closed');
    const room = this.#room;
    if (room) await this.#reportCallUsage(room, Date.now());
    const retireAt = await nextRetirement(this.ctx.storage);
    const counted =
      analyticsOn(this.env) && (await this.ctx.storage.get(COUNTED).catch(() => undefined));
    // A failed durable deletion must leave the room available for a retry.
    // This also forgets which call sessions belonged to whom (call.ts).
    await clearRoomKeepingRetirements(this.ctx.storage);
    if (room && counted) count(this.env, 'room-closed', openForBucket(Date.now() - room.createdAt));
    this.#room = null;
    this.#password = null;
    this.#callSince = null;
    this.#chat = [];
    this.#callLiveness = new CallLiveness();
    this.#retireAt = retireAt;
    const frame = JSON.stringify({ ev: 'closed' } satisfies RoomEvent);
    for (const connection of this.getConnections<Seat>()) {
      const seat = connection.state;
      const stillMember = !!seat?.memberId && !!room && !!member(room, seat.memberId);
      try {
        if (room && hearsRoom(seat, stillMember)) connection.send(frame);
      } catch (error) {
        log('room_close_notify_failed', { error: describeError(error) });
      }
      try {
        connection.close(1001, 'J08');
      } catch (error) {
        log('room_close_socket_failed', { error: describeError(error) });
      }
    }
    await this.#planAlarm();
  }

  /**
   * Closes older sockets of someone who is back on `keep`. A browser reuses its
   * connection id when it reconnects, so only the socket itself tells them apart.
   */
  #releaseOtherSockets(keep: Connection<Seat>, theirs: (socket: Connection<Seat>) => boolean) {
    for (const socket of this.getConnections<Seat>()) {
      if (socket === keep || !theirs(socket)) continue;
      releaseSeat(socket, 1000, 'Rejoined elsewhere');
    }
  }

  // --- state ------------------------------------------------------------------

  /** Runs one input through the reducer and shares the result if it changed. */
  async #apply(input: RoomInput, sender?: Connection<Seat>, announce = true): Promise<void> {
    if (!this.#room) return;
    await this.#commit(step(this.#room, input, Date.now()), sender, announce);
  }

  /** Stores `next` and pushes it to everyone admitted, except `sender`. */
  async #commit(
    next: Room,
    sender?: Connection<Seat>,
    announce = true,
    extra: Record<string, unknown> = {},
  ): Promise<void> {
    const before = this.#room;
    if (next === before) return;
    // Whoever is no longer in the room must stop hearing its call, however they
    // went: their call sessions are closed even if their page never says goodbye.
    const gone =
      before && before.members !== next.members
        ? before.members.filter((each) => !member(next, each.id))
        : null;
    const retiring = gone?.length
      ? {
          ...(await memberRetirements(
            this.ctx.storage,
            new Set(gone.map(({ id }) => id)),
            Date.now(),
          )),
          ...extra,
        }
      : extra;
    const usage = await this.#store(next, undefined, retiring);
    try {
      if (retiring !== extra) this.#retireAt = await nextRetirement(this.ctx.storage);
      // Retry only the alarm. The room is already saved.
      try {
        await this.#planAlarm();
      } catch {
        // If an existing alarm still covers the deadline, let it wake us
        // early. Rejecting a saved join can strand the seat without its
        // token, and a saved pause would never reach the other players.
        await this.#planAlarm(announce && sender !== undefined);
      } finally {
        // A saved wait or timeout has no second transition to announce, even
        // if both alarm writes fail. The players still need the new clock.
        if (announce && !sender) this.#announce(before, next);
      }
      // A join or intent still needs to succeed before excluding its sender.
      if (announce && sender) this.#announce(before, next, sender);
    } finally {
      // An expiring seat can change the rate just as a report is due. Send
      // playback first, then enforce that report without asking a second time.
      if (usage) {
        const allowance = await this.#askBudget((budget) => budget.record(usage.bytes));
        if (usage.due) await this.#adoptAllowance(allowance);
      }
    }
  }

  #announce(before: Room | null, next: Room, sender?: Connection<Seat>): void {
    const now = Date.now();
    // Changes nobody sees (a cue's ready list, a round trip) aren't pushed, and
    // a playback change sends only the timeline.
    const seen = before ? shownChange(before, next, now) : 'room';
    if (seen === 'room') {
      this.#tell({ ev: 'room', room: this.#view(next, this.#rev, now) }, sender);
    } else if (seen === 'timeline') {
      const timeline = reanchor(next.timeline, now);
      this.#tell({ ev: 'timeline', rev: this.#rev, timeline }, sender);
    }
  }

  async #store(
    next: Room,
    password?: PasswordVerifier | null,
    extra: Record<string, unknown> = {},
  ): Promise<{ bytes: number; due: boolean } | null> {
    const now = Date.now();
    const since = this.#callSince;
    const previousRate = this.#room ? callBytesPerSecond(this.#room.members) : 0;
    const rate = callBytesPerSecond(next.members);
    const changed = previousRate !== rate;
    // Save the new interval with the room so a failed write cannot lose usage.
    const start = rate === 0 ? null : changed ? now : (since ?? now);
    const rev = this.#rev + 1;
    await saveWithRetirements(this.ctx.storage, {
      ...extra,
      [SAVED_ROOM]: { room: next, rev } satisfies Saved,
      ...(start !== since ? { [CALL_SINCE]: start } : {}),
      ...(password !== undefined ? { password } : {}),
    });
    this.#rev = rev;
    this.#room = next;
    this.#callSince = start;
    if (password !== undefined) this.#password = password;
    if (!changed || since === null || now <= since) return null;
    return { bytes: (previousRate * (now - since)) / 1000, due: since + USAGE_REPORT_EVERY <= now };
  }

  async #planAlarm(keepEarlier = false): Promise<void> {
    let next = this.#room ? nextDeadline(this.#room) : Infinity;
    for (const connection of this.getConnections<Seat>()) {
      if (awaitsAdmission(connection.state)) next = Math.min(next, connection.state.admitBy);
    }
    if (this.#retireAt !== null) next = Math.min(next, this.#retireAt);
    if (this.#callSince !== null) next = Math.min(next, this.#callSince + USAGE_REPORT_EVERY);
    if (this.#room)
      next = Math.min(next, this.#callLiveness.nextDeadline(this.#room, Date.now()) ?? Infinity);
    const at = Number.isFinite(next) ? next : null;
    if (at === this.#alarmAt) return;
    if (keepEarlier && this.#alarmAt != null && this.#alarmAt > Date.now() && this.#alarmAt < next)
      return;
    if (at === null) await this.ctx.storage.deleteAlarm();
    else await this.ctx.storage.setAlarm(at);
    this.#alarmAt = at;
  }

  #tell(event: RoomEvent, except?: Connection<Seat>): void {
    const frame = JSON.stringify(event);
    const room = this.#room;
    for (const connection of this.getConnections<Seat>()) {
      if (connection === except) continue;
      const seat = connection.state;
      const stillMember = !!seat?.memberId && !!room && !!member(room, seat.memberId);
      if (hearsRoom(seat, stillMember)) sendFrame(connection, frame);
    }
  }

  /** Tells members when `id`'s photo changes; room views leave photos out. */
  #tellPhoto(
    id: string,
    before: Avatar | null | undefined,
    after: Avatar | null | undefined,
    except?: Connection<Seat>,
  ): void {
    const photo = isPhoto(after) ? after : null;
    if (photo === (isPhoto(before) ? before : null)) return;
    this.#tell({ ev: 'photos', photos: { [id]: photo } }, except);
  }

  #view(room: Room, rev: number, now: number) {
    return {
      ...viewOf(room, rev, now),
      passwordProtected: this.#password !== null,
      callVideoPaused: this.#allowance !== 'video',
    };
  }

  /**
   * Checks a sesh password. Wrong guesses are limited per connection, never per
   * room, so one guesser can't lock friends out. A new connection is needed for
   * more, and connections are rate limited per address, which keeps guessing
   * (and its slow hashing) bounded.
   */
  async #unlock(connection: Connection<Seat>, password: string | undefined): Promise<boolean> {
    if (!password || !this.#password) return false;
    const seat = connection.state!;
    if (seat.wrongPasswords >= PASSWORD_TRIES) throw new WatchSeshError('J16');
    if (await matchesPassword(password, this.#password)) return true;
    connection.setState({ ...seat, wrongPasswords: seat.wrongPasswords + 1 });
    return false;
  }

  /** Apply instance maintenance and call settings without blocking playback on remote I/O. */
  async #checkAccess(force = false): Promise<ServicePolicy | null> {
    if (!this.#room) return this.#policy;
    if (isOver(this.#room, Date.now())) {
      await this.#close();
      return null;
    }
    if (force && this.#accessRefresh) this.#accessAskAgain = true;
    if (!this.#accessRefresh && (force || Date.now() >= this.#policyUntil)) {
      // The room queue must never wait on another object's network I/O. Keep
      // playing under the last explicit answer while refreshing in parallel.
      let timer: ReturnType<typeof setTimeout>;
      const deadline = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('access inspection timed out')), 5_000);
      });
      // Naming itself is how the room gets told when access changes later.
      const control: Pick<ServiceAccess, 'inspect'> = accessControl(this.env);
      const createdAt = this.#room.createdAt;
      this.#accessRefresh = Promise.race([control.inspect(this.name), deadline])
        .then((policy) =>
          this.#inOrder(async () => {
            // A room can expire while its inspection is outstanding. Its
            // storage is already clear and it no longer needs this answer.
            if (this.#room?.createdAt !== createdAt) return;
            this.#policy = policy;
            this.#policyKnown = true;
            this.#policyUntil = Date.now() + ACCESS_RECHECK_MS;
            await this.ctx.storage.put(ACCESS_SEEN, {
              policy,
              at: Date.now(),
            } satisfies AccessSeen);
            await this.#enforceAccess();
            await this.#planAlarm();
          }),
        )
        .catch((error) => {
          // Failure is not revocation. The Worker still checks new admissions.
          log('access_unreachable', { error: describeError(error) });
          this.#policyUntil = Date.now() + ACCESS_RETRY_MS;
        })
        .finally(() => {
          clearTimeout(timer);
          this.#accessRefresh = null;
          if (this.#accessAskAgain) {
            this.#accessAskAgain = false;
            this.ctx.waitUntil(this.#inOrder(() => this.#checkAccess(true).then(() => undefined)));
          }
        });
      this.ctx.waitUntil(this.#accessRefresh);
    }
    return this.#enforceAccess();
  }

  async #enforceAccess(): Promise<ServicePolicy | null> {
    // Nothing trusted to enforce yet: leave members, sockets and calls alone.
    if (!this.#policyKnown) return this.#policy;
    if (this.#policy.mode === 'maintenance') {
      await this.#close();
      return null;
    }
    // Always check for leftover sessions on wake or after disabling calls.
    // Only a configured SFU can finish allocating a session after that check.
    if (this.#policy.callsEnabled) this.#checkedDisabledCalls = false;
    else if (
      !this.#checkedDisabledCalls ||
      (this.env.REALTIME_SFU_APP_ID && this.env.REALTIME_SFU_APP_TOKEN) ||
      this.#room?.members.some((each) => each.call)
    ) {
      await this.#endCalls('service');
      this.#checkedDisabledCalls = true;
    }
    return this.#policy;
  }

  async #removeMember(id: string): Promise<void> {
    const room = this.#room;
    if (!room || !member(room, id)) return;
    // Storing the room without them also closes their call sessions.
    await this.#commit(step(room, { kind: 'leave', id }, Date.now()));
    for (const socket of this.getConnections<Seat>()) {
      if (socket.state?.memberId !== id) continue;
      releaseSeat(socket, 1008, 'J14', { ev: 'removed' });
    }
  }

  // --- call budget ------------------------------------------------------------

  #budget(): DurableObjectStub<RealtimeBudget> {
    return this.env.REALTIME_BUDGET.get(this.env.REALTIME_BUDGET.idFromName('realtime'));
  }

  /** What calls may send now; a fresh answer is adopted by the room first. */
  async #allowanceNow(): Promise<CallAllowance> {
    // One call setup sends several media requests; a recent answer covers them all.
    if (Date.now() < this.#allowanceUntil) return this.#allowance;
    const allowance = await this.#askBudget((budget) => budget.allows());
    await this.#inOrder(() => this.#adoptAllowance(allowance));
    return allowance;
  }

  /** Adds usage since the last report at `room`'s rate and says what calls may still send. */
  async #reportCallUsage(room: Room, now: number): Promise<CallAllowance> {
    const since = this.#callSince;
    if (since === null) return this.#allowance;
    this.#callSince = now;
    await this.ctx.storage.put(CALL_SINCE, now);
    const bytes = (callBytesPerSecond(room.members) * (now - since)) / 1000;
    return this.#askBudget((budget) => budget.record(bytes));
  }

  /**
   * Asks the call budget, once more if that fails. One lost answer must not end
   * a call, so the last answer stands until the budget has been silent for
   * longer than two usage reports; past that, unknown usage is never assumed
   * to be low and calls stop.
   */
  async #askBudget(
    ask: (budget: DurableObjectStub<RealtimeBudget>) => Promise<CallAllowance>,
  ): Promise<CallAllowance> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const allowance = await ask(this.#budget());
        const now = Date.now();
        this.#budgetHeardAt = now;
        // Saved when it changes and now and then, so a room back from
        // hibernation knows how long the budget has been silent.
        if (
          allowance !== this.#allowance ||
          now - this.#budgetSavedAt >= BUDGET_HEARD_SAVED_EVERY
        ) {
          this.#budgetSavedAt = now;
          await this.ctx.storage.put(BUDGET_HEARD, {
            at: now,
            allowance,
          } satisfies BudgetHeard);
        }
        return allowance;
      } catch (error) {
        log('call_budget_unreachable', { error: describeError(error), attempt });
      }
    }
    return Date.now() - this.#budgetHeardAt <= BUDGET_SILENCE_ALLOWED ? this.#allowance : 'none';
  }

  /** Stops what the budget no longer allows: video first, then the whole call. */
  async #adoptAllowance(allowance: CallAllowance): Promise<void> {
    const changed = allowance !== this.#allowance;
    this.#allowance = allowance;
    this.#allowanceUntil = allowance === 'none' ? 0 : Date.now() + ALLOWANCE_TRUSTED_FOR;
    const room = this.#room;
    if (!room) return;
    if (allowance === 'none' && room.members.some((each) => each.call)) {
      await this.#endCalls();
    } else if (allowance === 'voice' && room.members.some((each) => each.call?.video)) {
      // Cooperative call pages stop pulling video once nobody advertises it.
      const now = Date.now();
      let next = room;
      for (const each of room.members) {
        if (each.call?.video)
          next = step(
            next,
            { kind: 'call', id: each.id, call: { ...each.call, video: null } },
            now,
          );
      }
      log('call_video_paused', { why: 'budget' });
      await this.#commit(next);
    }
    if (changed && this.#room) {
      this.#tell({
        ev: 'room',
        room: this.#view(this.#room, this.#rev, Date.now()),
      });
    }
  }

  /** Takes everyone out of the call and closes their SFU sessions, so media stops for good. */
  async #endCalls(why: 'budget' | 'service' | 'room_closed' = 'budget'): Promise<void> {
    const room = this.#room;
    if (!room) return;
    const now = Date.now();
    let next = room;
    const retiring = await roomRetirements(this.ctx.storage, now);
    for (const each of room.members) {
      if (each.call) next = step(next, { kind: 'call', id: each.id, call: null }, now);
    }
    if (next === room && !Object.keys(retiring).length) return;
    log('calls_ended', { why });
    if (next === room) await saveWithRetirements(this.ctx.storage, retiring);
    else await this.#commit(next, undefined, true, retiring);
    this.#retireAt = await nextRetirement(this.ctx.storage);
    await this.#planAlarm();
  }
}

function reply(connection: Connection<Seat>, re: number, answer: Answer): void {
  sendFrame(connection, JSON.stringify({ re, ...answer }));
}

// Revoke admission before notifying the old connection. A lost transport
// must not block another revocation or turn a saved change into a refusal.
function releaseSeat(
  socket: Connection<Seat>,
  code: number,
  reason: string,
  lastEvent?: RoomEvent,
): void {
  socket.setState({ ...socket.state!, memberId: null, lobbyName: null });
  if (lastEvent) {
    try {
      socket.send(JSON.stringify(lastEvent));
    } catch {
      log('seat_notify_failed');
    }
  }
  try {
    socket.close(code, reason);
  } catch {
    log('seat_close_failed');
  }
}

// The room may have already committed the change. One lost connection must
// not interrupt other deliveries or turn a completed operation into a refusal.
function sendFrame(connection: Connection<Seat>, frame: string): void {
  try {
    connection.send(frame);
  } catch (error) {
    log('room_send_failed', { error: describeError(error) });
    try {
      // Let the client reconnect and pick up a fresh room snapshot.
      connection.close(1011, 'Send failed');
    } catch {
      // The socket may already be gone.
    }
  }
}

/** What members would see change between two rooms: nothing, only playback, or more. */
function shownChange(before: Room, next: Room, now: number): 'none' | 'timeline' | 'room' {
  // Reducer updates share unchanged members. Avoid copying and serializing
  // the entire roster for a press, a seek, or another viewer becoming ready.
  if (
    before.members === next.members &&
    before.control === next.control &&
    before.code === next.code &&
    before.service === next.service &&
    before.createdAt === next.createdAt
  ) {
    if (before.timeline === next.timeline) return 'none';
    if (before.timeline.seq !== next.timeline.seq) return 'timeline';
  }
  const { timeline: was, ...wasRest } = viewOf(before, 0, now);
  const { timeline: is, ...isRest } = viewOf(next, 0, now);
  if (JSON.stringify(wasRest) !== JSON.stringify(isRest)) return 'room';
  return JSON.stringify(was) === JSON.stringify(is) ? 'none' : 'timeline';
}

/** One structured line for Workers Logs, which indexes logged objects by field. */
export function log(event: string, fields: Record<string, unknown> = {}): void {
  console.log({ event, ...fields });
}
