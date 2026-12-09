import {
  ACCESS_HEADER,
  ACCESS_PROTOCOL,
  communityAdminSchema,
  ERRORS,
  serviceAdminSchema,
  testerPassSchema,
} from '@watchsesh/shared';
import {
  accessControl,
  adminMatches,
  testerHash,
  type AccessEnv,
  type AccessDecision,
} from './service-access';
import { communityCallsConfigured } from './community';

const cookieName = (request: Request) =>
  new URL(request.url).protocol === 'https:' ? '__Host-watchsesh-access' : 'watchsesh-access';

export function requestPass(request: Request): string | null {
  const header = request.headers.get(ACCESS_HEADER);
  const protocol = request.headers
    .get('Sec-WebSocket-Protocol')
    ?.split(',')
    .map((value) => value.trim())
    .find((value) => value.startsWith(ACCESS_PROTOCOL))
    ?.slice(ACCESS_PROTOCOL.length);
  const cookie = request.headers
    .get('Cookie')
    ?.split(';')
    .map((value) => value.trim())
    .find((value) => value.startsWith(cookieName(request) + '='))
    ?.slice(cookieName(request).length + 1);
  const value = header ?? protocol ?? cookie;
  return value && testerPassSchema.safeParse(value).success ? value : null;
}

// Every socket, call and download asks the one access object, wherever it is.
// An isolate reuses an admission for a few seconds so a join's parallel checks
// and quick reconnects skip that trip. Refusals and failures are never reused,
// and rooms re-check their members on their own, so a revocation still ends
// existing seats within seconds.
const ADMISSION_REUSE_MS = 10_000;
const ADMISSIONS_KEPT = 200;
const admissions = new Map<string, { until: number; decision: Promise<AccessDecision> }>();
let admissionNamespace: AccessEnv['SERVICE_ACCESS'] | undefined;

export async function authorizeService(request: Request, env: AccessEnv): Promise<AccessDecision> {
  // A configuration change can reuse an isolate with a different resource binding.
  if (admissionNamespace !== env.SERVICE_ACCESS) {
    admissionNamespace = env.SERVICE_ACCESS;
    forgetAdmissions();
  }
  const pass = requestPass(request);
  const hash = pass ? await testerHash(pass) : null;
  const key = hash ?? '';
  const now = Date.now();
  const kept = admissions.get(key);
  if (kept && kept.until > now) return kept.decision;
  const decision = accessControl(env).authorize(hash);
  if (admissions.size >= ADMISSIONS_KEPT) admissions.clear();
  const entry = { until: now + ADMISSION_REUSE_MS, decision };
  admissions.set(key, entry);
  const forget = () => {
    if (admissions.get(key) === entry) admissions.delete(key);
  };
  decision.then((answer) => {
    if (!answer.allowed) forget();
  }, forget);
  return decision;
}

/** Owner changes to access apply at once in the isolate that made them. */
export function forgetAdmissions(): void {
  admissions.clear();
}

export function accessDenied(decision?: AccessDecision): Response {
  const code = !decision || decision.policy.mode === 'maintenance' ? 'J19' : 'J18';
  return Response.json(
    { errorCode: code, message: ERRORS[code].message },
    {
      status: code === 'J18' ? 401 : 503,
      headers: { 'Cache-Control': 'no-store', ...(code === 'J19' ? { 'Retry-After': '60' } : {}) },
    },
  );
}

/** Short codes and new submissions are limited before any credential evaluation. */
async function credentialAttempt(request: Request, env: AccessEnv): Promise<Response | null> {
  const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown';
  if ((await env.CONNECTION_LIMITER.limit({ key: 'access-attempt:' + ip })).success) return null;
  return Response.json(
    { errorCode: 'N03', message: ERRORS.N03.message },
    { status: 429, headers: { 'Cache-Control': 'no-store', 'Retry-After': '60' } },
  );
}

/** Bounded parsing for public authentication and owner control requests. */
async function smallJson(request: Request): Promise<unknown> {
  if (!request.headers.get('Content-Type')?.startsWith('application/json')) return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      length += part.value.byteLength;
      if (length > 2_048) {
        await reader.cancel();
        return null;
      }
      chunks.push(part.value);
    }
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
}

export async function accessEndpoint(request: Request, env: AccessEnv): Promise<Response | null> {
  const path = new URL(request.url).pathname;
  if (path !== '/api/access' && path !== '/api/admin/access') return null;
  const control = accessControl(env);
  const noStore = { 'Cache-Control': 'no-store' };
  if (path === '/api/admin/access') {
    const community = env.WATCHSESH_EDITION === 'community';
    const origin = request.headers.get('Origin');
    if (community && origin && origin !== new URL(request.url).origin)
      return new Response(null, { status: 403, headers: noStore });
    const key = request.headers.get('Authorization')?.replace(/^Bearer /, '') ?? null;
    if (!(await adminMatches(key, env.SERVICE_ADMIN_KEY)))
      return new Response(null, { status: 401, headers: noStore });
    if (request.method === 'GET') {
      const info = await control.list();
      return Response.json(
        community ? { ...info, callProviderReady: communityCallsConfigured(env) } : info,
        { headers: noStore },
      );
    }
    if (request.method !== 'POST') return new Response(null, { status: 405, headers: noStore });
    const parsed = (community ? communityAdminSchema : serviceAdminSchema).safeParse(
      await smallJson(request),
    );
    if (!parsed.success)
      return new Response('Invalid service control request', { status: 400, headers: noStore });
    const command = parsed.data;
    forgetAdmissions();
    if (command.do === 'setCalls') {
      if (command.enabled && !communityCallsConfigured(env))
        return new Response('Call service is not configured', { status: 400, headers: noStore });
      const policy = await control.setCalls(command.enabled);
      if (!policy)
        return new Response('Instance is in maintenance', { status: 409, headers: noStore });
      return Response.json(policy, { headers: noStore });
    }
    if (command.do === 'configure') {
      if (
        env.WATCHSESH_EDITION === 'community' &&
        (command.policy.mode === 'public' ||
          (command.policy.callsEnabled && !communityCallsConfigured(env)))
      )
        return new Response('Unsupported instance policy', { status: 400, headers: noStore });
      return Response.json(await control.configure(command.policy), { headers: noStore });
    }
    if (command.do === 'revoke') {
      await control.revoke(command.id);
      return Response.json({ ok: true }, { headers: noStore });
    }
    return Response.json(await control.issue(command.label, command.days), { headers: noStore });
  }
  if (request.method !== 'GET' && request.method !== 'POST')
    return new Response(null, { status: 405, headers: noStore });
  let pass: string | null = requestPass(request);
  // Issued passes have 256 bits of entropy. Their status reads can use the
  // broader ceiling; human-chosen codes must retain the strict guessing cap.
  if (request.method === 'POST' || (pass && !pass.startsWith('wsb_'))) {
    const limited = await credentialAttempt(request, env);
    if (limited) return limited;
  }
  if (request.method === 'POST') {
    const body = await smallJson(request);
    const value = body && typeof body === 'object' && 'pass' in body ? body.pass : null;
    if (!testerPassSchema.safeParse(value).success)
      return accessDenied({ policy: await control.policy(), allowed: false, testerId: null });
    pass = value as string;
  }
  const decision = await control.authorize(pass ? await testerHash(pass) : null);
  const { mode, callsEnabled } = decision.policy;
  const headers = new Headers(noStore);
  if (decision.allowed && pass) {
    const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
    headers.set(
      'Set-Cookie',
      `${cookieName(request)}=${pass}; Path=/; HttpOnly; SameSite=Strict; Max-Age=2592000${secure}`,
    );
  }
  return Response.json(
    { mode, callsEnabled, allowed: decision.allowed },
    { headers, status: mode === 'maintenance' ? 503 : 200 },
  );
}
