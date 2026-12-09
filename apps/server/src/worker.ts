import { routePartykitRequest } from 'partyserver';
import { BUILD_PATH, buildStampSchema, describeError, ERRORS, isSeshCode } from '@watchsesh/shared';
import { CALL_PATH, callError } from './call';
import { callPreflight, EXTENSION_ORIGIN, withCallCors } from './call-cors';
import { log, type Env } from './sesh-room';
import { accessDenied, accessEndpoint, authorizeService } from './access-http';
import { accessControl } from './service-access';
import { communityCallsConfigured } from './community';

export { RealtimeBudget } from './realtime-budget';
export { SeshRoom } from './sesh-room';
export { ServiceAccess } from './service-access';

const ROOM_PATH = /^\/parties\/rooms\/([^/]+)(\/.*)?$/;

// Static pages get these from _headers; Worker answers need their own.
const WORKER_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
};

export default {
  async fetch(request, env): Promise<Response> {
    const response = await answer(request, env);
    const path = new URL(request.url).pathname;
    if (response.status === 101 || !(path.startsWith('/api/') || path.startsWith('/downloads/')))
      return response;
    const hardened = new Response(response.body, response);
    for (const [name, value] of Object.entries(WORKER_HEADERS))
      if (!hardened.headers.has(name)) hardened.headers.set(name, value);
    return hardened;
  },
} satisfies ExportedHandler<Env>;

async function answer(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname === '/api/health') return Response.json({ app: 'WatchSesh' });
  try {
    if (url.pathname === '/api/instance' && env.WATCHSESH_EDITION === 'community') {
      if (request.method === 'OPTIONS') return callPreflight(request);
      if (request.method !== 'GET')
        return new Response(null, { status: 405, headers: { Allow: 'GET, OPTIONS' } });
      const calls =
        communityCallsConfigured(env) && (await accessControl(env).policy()).callsEnabled;
      return withCallCors(
        request,
        Response.json(
          { app: 'WatchSesh', protocol: 1, edition: 'community', admission: 'invite-only', calls },
          { headers: { 'Cache-Control': 'no-store' } },
        ),
      );
    }
    if (url.pathname === '/api/access' && request.method === 'OPTIONS')
      return callPreflight(request);
    const limited =
      url.pathname === '/api/access'
        ? 'access:'
        : url.pathname === '/api/admin/access'
          ? 'admin:'
          : null;
    if (
      limited &&
      !(
        await (url.pathname === '/api/access' ? env.ACCESS_LIMITER : env.CONNECTION_LIMITER).limit({
          key: limited + clientAddress(request),
        })
      ).success
    )
      return withCallCors(
        request,
        new Response('Try again in a minute.', {
          status: 429,
          headers: { 'Cache-Control': 'no-store' },
        }),
      );
    const access = await accessEndpoint(request, env);
    if (access) return withCallCors(request, access);
    if (url.pathname === BUILD_PATH) return withCallCors(request, await latestBuild(url, env));
    if (url.pathname === '/api/config') {
      return Response.json({ turnstileSiteKey: env.TURNSTILE_SITE_KEY });
    }

    const roomPath = ROOM_PATH.exec(url.pathname);
    if (url.pathname.startsWith('/downloads/')) {
      const decision = await authorizeService(request, env);
      if (!decision.allowed) return accessDenied(decision);
      const downloaded = await serveSite(request, url, env);
      const privateDownload = new Response(downloaded.body, downloaded);
      privateDownload.headers.set('Cache-Control', 'private, no-store');
      return privateDownload;
    }
    if (!roomPath) {
      if (url.pathname.startsWith('/parties/') || url.pathname.startsWith('/api/')) {
        return new Response('Not found', { status: 404 });
      }
      return serveSite(request, url, env);
    }

    const [, code, rest = ''] = roomPath;
    if (!isSeshCode(code!)) return new Response('Invalid sesh code', { status: 400 });
    const isCall = rest.startsWith(`/${CALL_PATH}/`);
    if (!isCall && rest !== '' && rest !== '/') return new Response('Not found', { status: 404 });
    if (!isCall && request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('WebSocket required', { status: 426 });
    }
    if (isCall && request.method === 'OPTIONS') return callPreflight(request);

    const routed = await routePartykitRequest(request, env, {
      onBeforeConnect: async (connect) => {
        const refused = await admitSocket(connect, url.origin, env);
        if (refused) return refused;
        return protectedRequest(connect, env);
      },
      // Only the extension's call page uses the call routes. Members prove who
      // they are with a bearer token, so a request without Origin is fine.
      onBeforeRequest: async (call) => {
        const origin = call.headers.get('Origin');
        if (origin !== null && !EXTENSION_ORIGIN.test(origin)) return callError(403, 'E01');
        if (!(await env.CALL_LIMITER.limit({ key: clientAddress(call) })).success) {
          log('call_refused', { why: 'rate_limited' });
          return callError(429, 'N03');
        }
        return protectedRequest(call, env, true);
      },
    });
    let response = routed ?? new Response('Not found', { status: 404 });
    const protocol = request.headers
      .get('Sec-WebSocket-Protocol')
      ?.split(',')
      .map((value) => value.trim())
      .find((value) => value.startsWith('watchsesh-access.'));
    if (!isCall && response.status === 101 && protocol) {
      const headers = new Headers(response.headers);
      headers.set('Sec-WebSocket-Protocol', protocol);
      response = new Response(null, { status: 101, headers, webSocket: response.webSocket });
    }
    return isCall ? withCallCors(request, response) : response;
  } catch (error) {
    // The control plane refusing to answer is still a refusal, never admission,
    // but it is logged and reported as a server fault rather than as maintenance.
    log('request_failed', { path: routeOf(url.pathname), error: describeError(error) });
    return withCallCors(
      request,
      Response.json(
        { errorCode: 'S02', message: ERRORS.S02.message },
        { status: 500, headers: { 'Cache-Control': 'no-store' } },
      ),
    );
  }
}

async function serveSite(request: Request, url: URL, env: Env): Promise<Response> {
  const response = await env.ASSETS.fetch(request);
  // The site falls back to index.html for unknown paths; a missing download
  // should say so instead of returning the home page.
  if (
    url.pathname.startsWith('/downloads/') &&
    response.headers.get('content-type')?.includes('text/html')
  ) {
    return new Response('Extension downloads have not been prepared for this deployment yet.', {
      status: 404,
    });
  }
  return response;
}

/**
 * The extension build this deployment offers for download, so a sideloaded
 * extension can tell it is behind. It names a commit and nothing else.
 */
async function latestBuild(url: URL, env: Env): Promise<Response> {
  const asset = await env.ASSETS.fetch(new URL('/downloads/build.json', url));
  const stamp = asset.headers.get('content-type')?.includes('json')
    ? buildStampSchema.safeParse(await asset.json())
    : null;
  if (!stamp?.success) return new Response('Not found', { status: 404 });
  return Response.json(stamp.data, { headers: { 'Cache-Control': 'public, max-age=60' } });
}

/** Turns away other websites and per-address floods before a room wakes. */
async function admitSocket(
  request: Request,
  siteOrigin: string,
  env: Env,
): Promise<Response | void> {
  const origin = request.headers.get('Origin');
  if (origin && origin !== siteOrigin && !EXTENSION_ORIGIN.test(origin)) {
    return new Response('Origin not allowed', { status: 403 });
  }
  if (!(await env.CONNECTION_LIMITER.limit({ key: clientAddress(request) })).success) {
    log('socket_refused', { why: 'rate_limited' });
    return new Response(ERRORS.N03.message, { status: 429 });
  }
}

/** The kind of route, without the sesh code or anything else a visitor chose. */
function routeOf(path: string): string {
  if (ROOM_PATH.test(path)) return path.includes(`/${CALL_PATH}/`) ? 'call' : 'room';
  return path.startsWith('/api/') ? path : 'site';
}

function clientAddress(request: Request): string {
  return request.headers.get('CF-Connecting-IP') ?? 'unknown';
}

/** Overwrite untrusted internal headers only after server-side approval. */
async function protectedRequest(
  request: Request,
  env: Env,
  call = false,
): Promise<Request | Response> {
  const decision = await authorizeService(request, env);
  if (!decision.allowed) return accessDenied(decision);
  if (
    call &&
    !decision.policy.callsEnabled &&
    !(request.method === 'PUT' && new URL(request.url).pathname.endsWith('/state'))
  )
    return callError(503, 'C12');
  const headers = new Headers(request.headers);
  headers.delete('X-WatchSesh-Tester');
  if (decision.testerId) headers.set('X-WatchSesh-Tester', decision.testerId);
  return new Request(request, { headers });
}
