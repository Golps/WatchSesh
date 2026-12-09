import { ACCESS_HEADER, accessStatusSchema, WatchSeshError } from '@watchsesh/shared';
import { hostOrigin, loadHost, refreshHostCalls } from '../storage/host';
import { testerPassItem } from '../storage/settings';

export async function requireServiceAccess(refreshCapabilities = false): Promise<string | null> {
  await loadHost();
  const origin = hostOrigin();
  const pass = await testerPassItem.getValue();
  let response: Response;
  try {
    response = await fetch(`${origin}/api/access`, {
      headers: pass ? { [ACCESS_HEADER]: pass } : {},
      redirect: 'error',
      credentials: 'omit',
      cache: 'no-store',
      signal: AbortSignal.timeout(8_000),
    });
  } catch {
    // Network/permission failures must not escape as an unexplained S01.
    throw new WatchSeshError('N01');
  }
  if (response.status === 429) throw new WatchSeshError('N03');
  if (response.status === 401) throw new WatchSeshError('J18');
  if (response.status === 503) throw new WatchSeshError('J19');
  if (!response.ok) throw new WatchSeshError('S02');
  // Proxies and security challenges can return HTML even with a 200 response.
  // Never treat an unreadable response as admission or a JavaScript failure.
  const parsed = accessStatusSchema.safeParse(await response.json().catch(() => null));
  if (!parsed.success) throw new WatchSeshError('S02');
  if (parsed.data.mode === 'maintenance') throw new WatchSeshError('J19');
  if (!parsed.data.allowed) throw new WatchSeshError('J18');
  if (refreshCapabilities)
    await refreshHostCalls(origin, parsed.data.callsEnabled).catch(() => undefined);
  return pass;
}
