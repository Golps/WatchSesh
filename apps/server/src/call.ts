import { SESSION_OWNER_PREFIX } from './call-retirement';
import { routePartyTracksRequest } from 'partytracks/server';
import {
  ERRORS,
  hasHelp,
  memberCallSchema,
  type ErrorCode,
  type MemberCall,
} from '@watchsesh/shared';

/**
 * Voice and video run through Cloudflare Realtime SFU. The room is the only
 * signaling path: a member's watch page calls the SFU API through
 * `/parties/rooms/<code>/call/*`, authenticated with the member's resume token,
 * and publishes which tracks it sends with `PUT …/call/state`. Everyone else
 * pulls those tracks. Media itself never touches the Worker.
 */
export interface CallEnv {
  REALTIME_SFU_APP_ID?: string;
  REALTIME_SFU_APP_TOKEN?: string;
  REALTIME_TURN_KEY_ID?: string;
  REALTIME_TURN_KEY_TOKEN?: string;
}

export const CALL_PATH = 'call';
const SESSION_COUNT_PREFIX = 'call-session-count:';
// Each SFU session can pull every track in the room, so egress grows with the
// sessions a member opens. Joining, leaving and rejoining a call opens one each;
// this allows plenty of that while stopping a script from multiplying pulls.
export const MAX_CALL_SESSIONS_PER_MEMBER = 20;

export type CallRequest =
  | { kind: 'state'; call: MemberCall | null }
  | {
      kind: 'sfu';
      sessionId: string | null;
      createsSession: boolean;
      // Starts media flowing to this member: refused once the month's budget is spent.
      opensMedia: boolean;
    };

/** Splits a call request into a state change or an SFU API call. */
export async function parseCallRequest(
  request: Request,
  prefix: string,
): Promise<CallRequest | Response> {
  const path = new URL(request.url).pathname.slice(prefix.length);
  if (path === '/state') {
    if (request.method !== 'PUT') return callError(405, 'S03');
    const parsed = memberCallSchema
      .nullable()
      .safeParse(await request.json().catch(() => undefined));
    return parsed.success ? { kind: 'state', call: parsed.data } : callError(400, 'S03');
  }
  if (path === '/generate-ice-servers')
    return request.method === 'GET'
      ? { kind: 'sfu', sessionId: null, createsSession: false, opensMedia: true }
      : callError(405, 'S03');
  if (path === '/sessions/new')
    return request.method === 'POST'
      ? { kind: 'sfu', sessionId: null, createsSession: true, opensMedia: true }
      : callError(405, 'S03');
  // Expose only the operations PartyTracks uses, not the rest of the app API.
  const route =
    /^\/sessions\/([A-Za-z0-9_-]{1,128})\/(tracks\/(?:new|update|close)|renegotiate)$/.exec(path);
  if (!route) return callError(404, 'S03');
  const operation = route[2];
  if (request.method !== (operation === 'tracks/new' ? 'POST' : 'PUT'))
    return callError(405, 'S03');
  return {
    kind: 'sfu',
    sessionId: route[1]!,
    createsSession: false,
    opensMedia: operation === 'tracks/new' || operation === 'tracks/update',
  };
}

/**
 * Forwards an SFU API call with the app secret. A session can only be changed
 * by the member who created it, so one viewer can't close another's tracks.
 */
export async function forwardToRealtime(
  request: Request,
  call: Extract<CallRequest, { kind: 'sfu' }>,
  memberId: string,
  prefix: string,
  env: CallEnv,
  storage: DurableObjectStorage,
  // TURN credentials stop working when the room can no longer exist, so they
  // can't be kept as a bandwidth relay after the sesh is over.
  turnCredentialTtlSec: number,
  /** Read after request parsing so departed members cannot supply stale grants. */
  publishedCalls: () => readonly MemberCall[],
  isMember: () => boolean,
  retire: (sessionId: string) => Promise<void>,
): Promise<Response> {
  const sessionCountKey = SESSION_COUNT_PREFIX + memberId;
  if (
    call.sessionId !== null &&
    (await storage.get(SESSION_OWNER_PREFIX + call.sessionId)) !== memberId
  ) {
    return callError(403, 'C10');
  }
  if (!env.REALTIME_SFU_APP_ID || !env.REALTIME_SFU_APP_TOKEN) {
    return callError(503, 'C01');
  }

  // Reserve before any upstream I/O. Failed/ambiguous attempts still count:
  // the SFU may have created a session even if its response never reached us.
  if (call.createsSession) {
    const reserved = await storage.transaction(async (txn) => {
      const count = (await txn.get<number>(sessionCountKey)) ?? 0;
      if (count >= MAX_CALL_SESSIONS_PER_MEMBER) return false;
      await txn.put(sessionCountKey, count + 1);
      return true;
    });
    if (!reserved) return callError(429, 'C07');
  }

  const upstream = await withLayerFallback(request);
  if (!isMember()) return callError(401, 'C09');
  const rejected = await authorizeTracks(upstream, call.sessionId, publishedCalls);
  if (rejected) return rejected;

  let response: Response;
  try {
    response = await routePartyTracksRequest({
      appId: env.REALTIME_SFU_APP_ID,
      token: env.REALTIME_SFU_APP_TOKEN,
      // Without a TURN key, viewers behind strict firewalls fall back to STUN only.
      ...(env.REALTIME_TURN_KEY_ID && env.REALTIME_TURN_KEY_TOKEN
        ? {
            turnServerAppId: env.REALTIME_TURN_KEY_ID,
            turnServerAppToken: env.REALTIME_TURN_KEY_TOKEN,
            turnServerCredentialTTL: turnCredentialTtlSec,
          }
        : {}),
      prefix,
      request: upstream,
      // Ownership is checked above against room membership instead of a cookie,
      // which extension pages can't rely on across browsers.
      lockSessionToInitiator: false,
    });
  } catch (error) {
    console.log(JSON.stringify({ event: 'call_upstream_failed', error: String(error) }));
    if (!isMember() && call.sessionId) await retire(call.sessionId);
    return callError(502, 'C06');
  }

  let sessionId = call.sessionId;
  if (call.createsSession && response.ok) {
    const created: { sessionId?: unknown } = await response.clone().json();
    if (typeof created.sessionId === 'string') {
      sessionId = created.sessionId;
      await storage.put({
        [SESSION_OWNER_PREFIX + created.sessionId]: memberId,
      });
    }
  }
  if (!isMember()) {
    if (sessionId) await retire(sessionId);
    await response.body?.cancel();
    return callError(401, 'C09');
  }
  return response;
}

/** A receiving session is owned by the caller, but its sources must also be in this room. */
async function authorizeTracks(
  request: Request,
  receiver: string | null,
  publishedCalls: () => readonly MemberCall[],
): Promise<Response | null> {
  if (!/\/tracks\/(new|update)$/.test(new URL(request.url).pathname)) return null;
  const body = (await request
    .clone()
    .json()
    .catch(() => null)) as { tracks?: unknown } | null;
  if (!body || !Array.isArray(body.tracks) || body.tracks.length === 0)
    return callError(400, 'S03');
  const sources = publishedCalls().flatMap((call) => [call.audio, call.video]);
  for (const value of body.tracks) {
    if (!value || typeof value !== 'object') return callError(400, 'S03');
    const track = value as { location?: unknown; sessionId?: unknown; trackName?: unknown };
    if (typeof track.trackName !== 'string' || !track.trackName) return callError(400, 'S03');
    if (track.location === 'local') {
      if (track.sessionId !== undefined && track.sessionId !== receiver)
        return callError(403, 'C10');
    } else if (track.location === 'remote') {
      if (
        !sources.some(
          (source) =>
            source && source.sessionId === track.sessionId && source.trackName === track.trackName,
        )
      ) {
        return callError(403, 'C10');
      }
    } else return callError(400, 'S03');
  }
  return null;
}

// Cameras send simulcast layers named best first ('a', 'b'). partytracks only
// sends the preferred layer, and the SFU's default is to send nothing when that
// layer is missing or doesn't fit the viewer's bandwidth. Falling back down the
// alphabet lets the SFU drop to a smaller picture instead.
const LAYER_FALLBACK = { priorityOrdering: 'asciibetical', ridNotAvailable: 'asciibetical' };

export async function withLayerFallback(request: Request): Promise<Request> {
  if (!/\/tracks\/(new|update)$/.test(new URL(request.url).pathname)) return request;
  const body = (await request
    .clone()
    .json()
    .catch(() => null)) as { tracks?: Array<{ simulcast?: object }> } | null;
  if (!Array.isArray(body?.tracks) || !body.tracks.some((track) => track?.simulcast))
    return request;
  for (const track of body.tracks) {
    if (track?.simulcast) track.simulcast = { ...track.simulcast, ...LAYER_FALLBACK };
  }
  const text = JSON.stringify(body);
  const headers = new Headers(request.headers);
  headers.set('Content-Length', String(new TextEncoder().encode(text).byteLength));
  return new Request(request.url, { method: request.method, headers, body: text });
}

/** True when every track in the call belongs to a session this member created. */
export async function ownsCallSessions(
  call: MemberCall,
  memberId: string,
  storage: DurableObjectStorage,
): Promise<boolean> {
  for (const track of [call.audio, call.video]) {
    if (track && (await storage.get(SESSION_OWNER_PREFIX + track.sessionId)) !== memberId)
      return false;
  }
  return true;
}

export function bearerToken(request: Request): string | null {
  return /^Bearer (\S{1,128})$/.exec(request.headers.get('Authorization') ?? '')?.[1] ?? null;
}

// Preserve the provider endpoint’s response descriptions outside browser bundles.
const callMessages = {
  C01: "Voice and video aren't available.",
  C02: 'Voice and video are at capacity right now.',
  C03: "WatchSesh can't use your microphone.",
  C04: "Couldn't find a microphone or camera.",
  C05: 'Your microphone stopped working.',
  C06: "Couldn't reach the call service.",
  C07: 'Too many call reconnects.',
  C08: 'Call connection dropped. Reconnecting…',
  C09: 'Join the sesh before joining the call.',
  C10: 'This call belongs to someone else.',
  C11: 'Video is at capacity right now. Voice works.',
  C12: 'Calls are paused right now.',
} as const satisfies Record<Exclude<ErrorCode, keyof typeof ERRORS>, string>;

// partytracks reads every response as JSON, errors included.
/** Same shape as Realtime's own errors, with a catalog code the call page shows. */
export function callError(status: number, code: ErrorCode): Response {
  const errorDescription = hasHelp(code) ? ERRORS[code].message : callMessages[code];
  return Response.json({ errorCode: code, errorDescription }, { status });
}
