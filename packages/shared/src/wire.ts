import { z } from 'zod';
import { avatarSchema, avatarColorSchema, isPhoto, type Avatar } from './profile';
import { ERROR_CODES, type ErrorCode } from './errors';
import { SERVICE_IDS } from './services/service';
import { isSeshCode } from './sesh-code';
import { NAME_MAX, TITLE_MAX } from './text';
import { LONGEST_MEDIA_SEC, type Timeline } from './timeline';

// ---------------------------------------------------------------------------
// What travels over a room's WebSocket. A client sends `{ id, op, args }` and
// gets exactly one `{ re: id, ok, ... }` back. The room also pushes events
// (`{ ev, ... }`) to everyone in it. Room states carry `rev`, which only goes
// up, so a client can drop a state older than one it already has.
// ---------------------------------------------------------------------------

// Registering a content script only needs the service catalog. Keep the
// validator here so those scripts don't have to load the wire protocol.
export const serviceIdSchema = z.enum(SERVICE_IDS);

/** Frames bigger than this are refused before they are parsed. */
export const FRAME_LIMIT = 8_192;

/** Keepalive frames the room's runtime answers without waking the room. */
export const KEEPALIVE = { ping: 'ping', pong: 'pong' } as const;

/**
 * Room socket retry timing. partysocket waits 3 s before its first retry by
 * default, long enough for a room to count a network blip as a drop-out, so
 * retry quickly at first and back off to a few seconds.
 */
export const SOCKET_RETRY = {
  minReconnectionDelay: 250,
  reconnectionDelayGrowFactor: 2,
  maxReconnectionDelay: 5_000,
  // A socket that opened at all has recovered; the next blip starts fast again.
  minUptime: 1_000,
} as const;

/** WebSocket close code for a client the room no longer understands. */
export const CLOSE_OUTDATED = 4_400;

export const sessionPasswordSchema = z.string().min(4).max(128);
const waitSchema = z.enum(['buffering', 'ad']);
const controlSchema = z.enum(['everyone', 'host']);
// idle: the service paused to ask whether anyone is still watching.
const stopSchema = z.enum(['screens', 'error', 'idle']);
const codeSchema = z
  .string()
  .transform((raw) => raw.trim().toUpperCase())
  .refine(isSeshCode);
const nameSchema = z.string().max(NAME_MAX * 4);
const titleSchema = z.string().max(TITLE_MAX * 4);
const mediaSchema = z.string().trim().min(1).max(96);
const positionSchema = z.number().min(0).max(LONGEST_MEDIA_SEC);
const playbackSourceSchema = z.object({
  code: codeSchema,
  mediaId: mediaSchema,
  since: z.number().int().nonnegative(),
});
const millisSchema = z.number().int().min(0).max(60_000);

// A track a member sends through the call service; others pull it by this pair.
const trackSchema = z
  .object({
    sessionId: z.string().min(1).max(128),
    trackName: z.string().min(1).max(128),
  })
  .strict();

/** What a member in the voice or video call is sending; null when not in the call. */
export const memberCallSchema = z
  .object({
    audio: trackSchema.nullable(),
    video: trackSchema.nullable(),
    muted: z.boolean(),
  })
  .strict();

/**
 * A call page repeats its call state this often while it is in the call. A
 * page that closes without saying goodbye (a crash, a frozen tab, a lost
 * keepalive request) stops repeating, and after CALL_STALE_AFTER the room
 * stops showing it in the call. A page that was only cut off puts itself back
 * with its next repeat.
 */
export const CALL_HEARTBEAT_MS = 45_000;
export const CALL_STALE_AFTER = 150_000;

export type Wait = z.output<typeof waitSchema>;
export type Control = z.output<typeof controlSchema>;
export type StreamStop = z.output<typeof stopSchema>;
export type MemberCall = z.output<typeof memberCallSchema>;
export type CallTrack = z.output<typeof trackSchema>;

// --- client to room ---------------------------------------------------------

const opSchema = z.discriminatedUnion('op', [
  // Older clients still send this operation. Strip its payload at the wire boundary.
  z.object({ op: z.literal('diagnostics'), args: z.object({}) }),
  z.object({
    op: z.literal('create'),
    args: z.object({
      name: nameSchema,
      service: serviceIdSchema,
      mediaId: mediaSchema,
      title: titleSchema.optional(),
      pos: positionSchema,
      playing: z.boolean(),
      control: controlSchema,
      // One-use creation grant issued to this instance owner for this room code.
      proof: z.string().min(1).max(2_048),
      password: sessionPasswordSchema.optional(),
    }),
  }),
  z.object({
    op: z.literal('watch'),
    args: z.object({
      code: codeSchema,
      name: nameSchema,
      password: sessionPasswordSchema.optional(),
      // Omit on initial admission, or send the last seen line when reconnecting.
      afterChat: z.string().min(1).max(128).nullable().optional(),
    }),
  }),
  z.object({
    op: z.literal('join'),
    args: z.object({
      code: codeSchema,
      name: nameSchema,
      avatar: avatarSchema.nullable().optional(),
      avatarColor: avatarColorSchema.nullable().optional(),
      password: sessionPasswordSchema.optional(),
      // From an earlier join: reclaims that member during the reconnect grace.
      token: z.string().min(1).max(128).optional(),
      // A bad optional player sample must not cost a returning viewer their seat.
      resumeTitle: z
        .object({
          source: playbackSourceSchema,
          mediaId: mediaSchema,
          title: titleSchema,
          pos: positionSchema,
          playing: z.boolean(),
          controlSeq: z.number().int().nonnegative(),
        })
        .optional()
        .catch(undefined),
      roundTrip: millisSchema.optional(),
    }),
  }),
  z.object({
    op: z.literal('profile'),
    args: z
      .object({
        name: z.string().trim().min(1).max(NAME_MAX),
        avatar: avatarSchema.nullable(),
        avatarColor: avatarColorSchema.nullable().optional(),
      })
      .strict(),
  }),
  z.object({
    op: z.literal('password'),
    args: z.object({ password: sessionPasswordSchema.nullable() }).strict(),
  }),
  z.object({ op: z.literal('leave') }),
  z.object({
    op: z.literal('remove'),
    args: z.object({ memberId: z.string().min(1).max(128) }).strict(),
  }),
  z.object({ op: z.literal('time') }),
  z.object({
    op: z.literal('intent'),
    args: z.object({
      pressId: z.string().uuid().optional(),
      afterSeq: z.number().int().nonnegative().optional(),
      replaySeq: z.number().int().nonnegative().optional(),
      replayControlSeq: z.number().int().nonnegative().optional(),
      source: playbackSourceSchema.optional(),
      mediaId: mediaSchema,
      title: titleSchema.optional(),
      pos: positionSchema,
      playing: z.boolean(),
      rolling: z.boolean(),
      at: z.number(),
    }),
  }),
  z.object({
    op: z.literal('wait'),
    args: z.object({ wait: waitSchema.nullable() }),
  }),
  z.object({
    op: z.literal('measure'),
    args: z.object({ roundTrip: millisSchema }),
  }),
  // At the start point of the cued change `seq`, paused and able to play.
  z.object({
    op: z.literal('ready'),
    args: z.object({ seq: z.number().int().min(0) }),
  }),
  // Stop waiting for the ads holding the change `seq`.
  z.object({
    op: z.literal('continue'),
    args: z.object({ seq: z.number().int().min(0) }),
  }),
  z.object({
    op: z.literal('control'),
    args: z.object({ control: controlSchema }),
  }),
  z.object({
    op: z.literal('chat'),
    args: z.object({
      text: z.string().trim().min(1).max(500),
      replyTo: z.string().min(1).max(128).optional(),
    }),
  }),
  z.object({
    op: z.literal('stopped'),
    args: z.object({ reason: stopSchema }),
  }),
]);

const requestIdSchema = z.number().int().min(0);
const requestSchema = z.intersection(z.object({ id: requestIdSchema }), opSchema);

export type Op = z.output<typeof opSchema>;
export type OpName = Op['op'];
export type ClientRequest = z.output<typeof requestSchema>;
/** What a client passes for `op` (before the room trims and checks it). */
export type ArgsOf<Name extends OpName> =
  Extract<z.input<typeof opSchema>, { op: Name }> extends { args: infer Args } ? Args : undefined;

export type ReadRequest =
  | { readonly ok: true; readonly request: ClientRequest }
  | { readonly ok: false; readonly id: number | null };

/** Parses a client frame. On failure, `id` says whom to answer, if anyone. */
export function readRequest(frame: string): ReadRequest {
  let json: unknown;
  try {
    json = JSON.parse(frame);
  } catch {
    return { ok: false, id: null };
  }
  const parsed = requestSchema.safeParse(json);
  if (parsed.success) return { ok: true, request: parsed.data };
  const id = requestIdSchema.safeParse((json as { id?: unknown } | null)?.id);
  return { ok: false, id: id.success ? id.data : null };
}

// --- room to client ---------------------------------------------------------

const timelineSchema = z.object({
  pressId: z.string().uuid().optional(),
  seq: z.number().int(),
  mediaSince: z.number().int().nonnegative().optional(),
  mediaId: z.string(),
  title: z.string(),
  pos: z.number(),
  at: z.number(),
  rate: z.union([z.literal(0), z.literal(1)]),
  hold: z.boolean(),
  by: z.string().nullable(),
}) satisfies z.ZodType<Timeline>;

const memberViewSchema = z.object({
  id: z.string(),
  name: z.string(),
  avatar: avatarSchema.nullable().optional(),
  avatarColor: avatarColorSchema.nullable().optional(),
  joinedAt: z.number(),
  wait: waitSchema.nullable(),
  // Waited for as long as the room allows; it plays on and this player catches up.
  behind: z.boolean().optional(),
  // Gone past the drop-out time and not back yet.
  dropped: z.boolean(),
  call: memberCallSchema.nullable(),
});

export const roomViewSchema = z.object({
  rev: z.number().int(),
  code: z.string(),
  service: serviceIdSchema,
  createdAt: z.number(),
  control: controlSchema,
  controlSeq: z.number().int().nonnegative().optional(),
  hostId: z.string().nullable(),
  passwordProtected: z.boolean().optional(),
  // Call video is off until there's room for it again; voice keeps going.
  callVideoPaused: z.boolean().optional(),
  // Older community servers predate this field and hold four players.
  playerLimit: z.number().int().positive().optional(),
  // Older community servers cannot end an ad wait early.
  canContinue: z.boolean().optional(),
  members: z.array(memberViewSchema),
  timeline: timelineSchema,
});

export const chatLineSchema = z.object({
  id: z.string(),
  replyTo: z
    .object({
      id: z.string(),
      // The quoted sender's member id, so a viewer can tell their own message. Older rooms omit it.
      from: z.string().nullable().optional(),
      name: z.string(),
      text: z.string(),
    })
    .optional(),
  // The sender's member id; null for someone chatting from the website lobby.
  from: z.string().nullable(),
  name: z.string(),
  text: z.string(),
  at: z.number(),
});

export const joinedSchema = z.object({
  /** This host adopted the episode offered by a returning solo viewer. */
  resumedTitle: z.literal(true).optional(),
  /** The host can recheck solo status if the player was unreadable at rejoin. */
  canRetryTitle: z.literal(true).optional(),
  /** Server clock at reply, so a new player can follow on its first round trip. */
  timing: z.object({ received: z.number(), sent: z.number() }).optional(),
  memberId: z.string(),
  token: z.string(),
  room: roomViewSchema,
  /** The room's latest chat, oldest first: a joiner sees the conversation, a rejoiner what it missed. */
  chat: z.array(chatLineSchema),
  /** Members' photos, which room views leave out. */
  photos: z.record(z.string(), avatarSchema),
});

export const timeSchema = z.object({
  now: z.number(),
  /** Server clock when the request arrived, before it waited behind other room work. Older servers omit it. */
  received: z.number().optional(),
});

export type MemberView = z.output<typeof memberViewSchema>;
export type RoomView = z.output<typeof roomViewSchema>;
export type ChatLine = z.output<typeof chatLineSchema>;
export type Joined = z.output<typeof joinedSchema>;

/** What each op answers with when it succeeds. */
export const REPLIES = {
  create: roomViewSchema,
  watch: roomViewSchema.extend({
    chat: z.object({ cursor: z.string().nullable(), lines: z.array(chatLineSchema) }).optional(),
  }),
  join: joinedSchema,
  profile: roomViewSchema,
  leave: z.null(),
  remove: z.null(),
  password: z.null(),
  time: timeSchema,
  intent: roomViewSchema,
  wait: z.null(),
  measure: z.null(),
  ready: z.null(),
  continue: z.null(),
  control: z.null(),
  chat: z.null(),
  stopped: z.null(),
  diagnostics: z.null(),
} satisfies Record<OpName, z.ZodType>;

export type ReplyOf<Name extends OpName> = z.output<(typeof REPLIES)[Name]>;

const replySchema = z.discriminatedUnion('ok', [
  z.object({ re: requestIdSchema, ok: z.literal(true), value: z.unknown() }),
  z.object({
    re: requestIdSchema,
    ok: z.literal(false),
    code: z.enum(ERROR_CODES),
  }),
]);

const eventSchema = z.discriminatedUnion('ev', [
  z.object({ ev: z.literal('room'), room: roomViewSchema }),
  // Only the playback changed; everything else is as in the last room view.
  z.object({
    ev: z.literal('timeline'),
    rev: z.number().int(),
    timeline: timelineSchema,
  }),
  // Photos that changed; null when a member no longer has one.
  z.object({
    ev: z.literal('photos'),
    photos: z.record(z.string(), avatarSchema.nullable()),
  }),
  z.object({ ev: z.literal('chat'), line: chatLineSchema }),
  z.object({
    ev: z.literal('stopped'),
    member: z.object({ id: z.string(), name: z.string() }),
    reason: stopSchema,
  }),
  z.object({ ev: z.literal('closed') }),
  z.object({ ev: z.literal('removed') }),
]);

export type Reply = z.output<typeof replySchema>;
export type RoomEvent = z.output<typeof eventSchema>;
export type ServerFrame = Reply | RoomEvent;

/**
 * Puts photos back into a room view, which leaves them out. `photoOf` answers
 * with what this client already knows; a member's own icon always wins.
 */
export function withPhotos(
  room: RoomView,
  photoOf: (id: string) => Avatar | null | undefined,
): RoomView {
  return {
    ...room,
    members: room.members.map((each) => {
      if (each.avatar) return each;
      const photo = photoOf(each.id);
      return isPhoto(photo) ? { ...each, avatar: photo } : each;
    }),
  };
}

/** The photo a room view already shows for `id`, if any. */
export function photoIn(room: RoomView | null | undefined, id: string): Avatar | null {
  const avatar = room?.members.find((each) => each.id === id)?.avatar;
  return isPhoto(avatar) ? avatar : null;
}

/** Applies a `photos` event to a room view this client keeps. */
export function setPhotos(room: RoomView, photos: Record<string, Avatar | null>): RoomView {
  return {
    ...room,
    members: room.members.map((each) => {
      if (!(each.id in photos)) return each;
      const photo = photos[each.id];
      // A removed photo leaves any icon alone; the next room view brings the new avatar.
      if (photo) return { ...each, avatar: photo };
      return isPhoto(each.avatar) ? { ...each, avatar: null } : each;
    }),
  };
}

/** Parses a frame from the room, or null for anything unrecognised. */
export function readServerFrame(frame: unknown): ServerFrame | null {
  if (typeof frame !== 'string') return null;
  let json: unknown;
  try {
    json = JSON.parse(frame);
  } catch {
    return null;
  }
  const parsed =
    json !== null && typeof json === 'object' && 're' in json
      ? replySchema.safeParse(json)
      : eventSchema.safeParse(json);
  return parsed.success ? parsed.data : null;
}

export type Outcome<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly code: ErrorCode };

/** Checks a successful reply's value against what `op` promises. */
export function replyValue<Name extends OpName>(op: Name, reply: Reply): Outcome<ReplyOf<Name>> {
  if (!reply.ok) return { ok: false, code: reply.code };
  const parsed = REPLIES[op].safeParse(reply.value ?? null);
  return parsed.success
    ? { ok: true, value: parsed.data as ReplyOf<Name> }
    : { ok: false, code: 'S03' };
}
