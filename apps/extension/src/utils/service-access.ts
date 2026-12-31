import { readBeforeJoin, accessStatusSchema, WatchSeshError } from '@watchsesh/shared';
import { hostOrigin, loadHost, refreshHostCalls } from '../storage/host';

export async function requireServiceAccess(
  purpose: 'join' | 'resume' | 'call' = 'call',
): Promise<void> {
  await loadHost();
  const origin = hostOrigin();
  let response: Response;
  try {
    response = await readBeforeJoin(origin, '/api/access', () => hostOrigin() === origin);
  } catch {
    // Network/permission failures must not escape as an unexplained S01.
    throw new WatchSeshError('N01');
  }
  if (response.status === 429) throw new WatchSeshError('N03');
  // A gateway can answer 401 or 503 too. Keep the interactive join messages,
  // but only clear a saved seat when WatchSesh itself confirms the refusal.
  if (!response.ok) {
    if (response.status !== 401 && response.status !== 503) throw new WatchSeshError('S02');
    if (purpose !== 'resume') throw new WatchSeshError(response.status === 401 ? 'J18' : 'J19');
  }
  // Proxies and security challenges can return HTML even with a 200 response.
  // Never treat an unreadable response as admission or a JavaScript failure.
  const body: unknown = await response.json().catch(() => null);
  if (
    !response.ok &&
    body &&
    typeof body === 'object' &&
    'errorCode' in body &&
    (body.errorCode === 'J18' || body.errorCode === 'J19')
  )
    throw new WatchSeshError(body.errorCode);
  const parsed = accessStatusSchema.safeParse(body);
  if (!parsed.success) throw new WatchSeshError('S02');
  if (parsed.data.mode === 'maintenance') throw new WatchSeshError('J19');
  if (!parsed.data.allowed) throw new WatchSeshError('J18');
  if (!response.ok) throw new WatchSeshError('S02');
  if (purpose !== 'call')
    await refreshHostCalls(origin, parsed.data.callsEnabled).catch(() => undefined);
}
