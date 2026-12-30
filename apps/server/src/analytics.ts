/**
 * Anonymous product counts for WatchSesh.com alone. Every other deployment
 * lacks both the flag and the dataset, so nothing here runs or is stored there.
 * PRIVACY.md lists every event: change both together.
 */
export interface AnalyticsEnv {
  /** The only hostname whose use may be counted. Unset everywhere but WatchSesh.com. */
  HOSTED_ANALYTICS?: string;
  PRODUCT_ANALYTICS?: AnalyticsEngineDataset;
}

const PATH = '/api/analytics/';
/** Set by the page when the browser shows an opt-out to scripts but not in its headers. */
const OPT_OUT_HEADER = 'X-WatchSesh-Opt-Out';
/** What a page may report. Room events come from the server itself. */
const PAGE_EVENTS = ['demo-controls', 'demo-chat', 'room-joined'] as const;
type RoomEvent = 'room-created' | 'room-closed';
type Event = (typeof PAGE_EVENTS)[number] | RoomEvent;

const HOUR = 60 * 60_000;
export type OpenFor = 'under-1h' | '1h-3h' | '3h-6h' | 'over-6h';

export function openForBucket(ms: number): OpenFor {
  if (ms < HOUR) return 'under-1h';
  if (ms < 3 * HOUR) return '1h-3h';
  return ms < 6 * HOUR ? '3h-6h' : 'over-6h';
}

export function analyticsOn(env: AnalyticsEnv): boolean {
  return !!env.HOSTED_ANALYTICS && !!env.PRODUCT_ANALYTICS;
}

function optedOut(headers: Headers): boolean {
  return ['Sec-GPC', 'DNT', OPT_OUT_HEADER].some((name) => headers.get(name) === '1');
}

/** Whether what this request does may be counted: on this site, by this visitor. */
export function mayCount(request: Request, env: AnalyticsEnv): boolean {
  return (
    analyticsOn(env) &&
    new URL(request.url).hostname === env.HOSTED_ANALYTICS &&
    !optedOut(request.headers)
  );
}

/** Writes one count. Losing it is fine; disturbing the room or page is not. */
export function count(env: AnalyticsEnv, event: Event, openFor?: OpenFor): void {
  if (!analyticsOn(env)) return;
  try {
    env.PRODUCT_ANALYTICS!.writeDataPoint({
      indexes: [event],
      blobs: openFor ? [event, openFor] : [event],
      doubles: [1],
    });
  } catch {
    // Never retried or logged.
  }
}

/** Answers a page's report, or null where analytics is off and the route doesn't exist. */
export async function analyticsEndpoint(
  request: Request,
  env: AnalyticsEnv & { CONNECTION_LIMITER: RateLimit },
  visitor: string,
): Promise<Response | null> {
  const url = new URL(request.url);
  if (!url.pathname.startsWith(PATH)) return null;
  if (!analyticsOn(env) || url.hostname !== env.HOSTED_ANALYTICS) return null;
  const event = PAGE_EVENTS.find((name) => url.pathname === PATH + name);
  if (!event) return null;
  if (request.method !== 'POST')
    return new Response(null, { status: 405, headers: { Allow: 'POST' } });
  if (request.headers.get('Origin') !== url.origin) return new Response(null, { status: 403 });
  if (mayCount(request, env)) {
    try {
      // The limiter's key is never written with the count.
      const { success } = await env.CONNECTION_LIMITER.limit({ key: 'analytics:' + visitor });
      if (success) count(env, event);
    } catch {
      // Without a working limiter, nothing is counted.
    }
  }
  return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
}
