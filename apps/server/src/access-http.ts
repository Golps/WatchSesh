import { communityAdminSchema, ERRORS, type ServicePolicy } from '@watchsesh/shared';
import { accessControl, adminMatches, type AccessEnv } from './service-access';
import { mayCount } from './analytics';
import { communityCallsConfigured } from './community';

const noStore = { 'Cache-Control': 'no-store' };
const pending = new WeakMap<AccessEnv['SERVICE_ACCESS'], Promise<ServicePolicy>>();

/** Coalesce concurrent reads only. A new request must see an owner's maintenance switch. */
export function admissionPolicy(env: AccessEnv): Promise<ServicePolicy> {
  const existing = pending.get(env.SERVICE_ACCESS);
  if (existing) return existing;
  const read = accessControl(env)
    .policy()
    .finally(() => {
      if (pending.get(env.SERVICE_ACCESS) === read) pending.delete(env.SERVICE_ACCESS);
    });
  pending.set(env.SERVICE_ACCESS, read);
  return read;
}

export function accessDenied(): Response {
  return Response.json(
    { errorCode: 'J19', message: ERRORS.J19.message },
    { status: 503, headers: { ...noStore, 'Retry-After': '60' } },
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
  const url = new URL(request.url);
  if (url.pathname === '/api/access') {
    if (request.method === 'POST') return new Response(null, { status: 410, headers: noStore });
    if (request.method !== 'GET') return new Response(null, { status: 405, headers: noStore });
    const policy = await admissionPolicy(env);
    const allowed = policy.mode !== 'maintenance';
    const headers = new Headers(noStore);
    const secure = url.protocol === 'https:';
    const oldCookie = secure ? '__Host-watchsesh-access' : 'watchsesh-access';
    if (
      request.headers
        .get('Cookie')
        ?.split(';')
        .some((part) => part.trimStart().startsWith(oldCookie + '='))
    )
      headers.set(
        'Set-Cookie',
        oldCookie + '=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0' + (secure ? '; Secure' : ''),
      );
    return Response.json({ ...policy, allowed }, { headers, status: allowed ? 200 : 503 });
  }
  if (url.pathname !== '/api/admin/access') return null;
  const origin = request.headers.get('Origin');
  if (origin && origin !== url.origin) return new Response(null, { status: 403, headers: noStore });
  const key = /^Bearer (.+)$/.exec(request.headers.get('Authorization') ?? '')?.[1] ?? null;
  if (!(await adminMatches(key, env.SERVICE_ADMIN_KEY)))
    return new Response(null, { status: 401, headers: noStore });
  const control = accessControl(env);
  if (request.method === 'GET')
    return Response.json(
      { policy: await control.policy(), callProviderReady: communityCallsConfigured(env) },
      { headers: noStore },
    );
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: noStore });
  const parsed = communityAdminSchema.safeParse(await smallJson(request));
  if (!parsed.success)
    return new Response('Invalid owner request', { status: 400, headers: noStore });
  const command = parsed.data;
  if (command.do === 'createRoom') {
    const grant = await control.issueRoomGrant(mayCount(request, env));
    if ('error' in grant) {
      if (grant.error === 'J19') return accessDenied();
      return Response.json(
        { errorCode: 'N03' },
        { status: 429, headers: { ...noStore, 'Retry-After': '60' } },
      );
    }
    return Response.json(grant, { headers: noStore });
  }
  pending.delete(env.SERVICE_ACCESS);
  if (command.do === 'setCalls') {
    if (command.enabled && !communityCallsConfigured(env))
      return new Response('Call service is not configured', { status: 400, headers: noStore });
    const policy = await control.setCalls(command.enabled);
    if (!policy)
      return new Response('Instance is in maintenance', { status: 409, headers: noStore });
    return Response.json(policy, { headers: noStore });
  }
  if (command.policy.callsEnabled && !communityCallsConfigured(env))
    return new Response('Unsupported instance policy', { status: 400, headers: noStore });
  return Response.json(await control.configure(command.policy), { headers: noStore });
}
