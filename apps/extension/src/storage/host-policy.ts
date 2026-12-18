import { trimPasted } from '@watchsesh/shared';

export type PairedHost = { origin: string; calls: boolean };

/** Only an explicit HTTP loopback test build may connect without TLS. */
export function pairingUrl(input: string, allowLoopback = false): URL | null {
  try {
    const url = new URL(trimPasted(input));
    const loopback = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
    if (url.protocol !== 'https:' && !(allowLoopback && loopback && url.protocol === 'http:'))
      return null;
    if (
      url.username ||
      url.password ||
      !['/', '/join', '/join/', '/install', '/install/', '/owner', '/owner/'].includes(url.pathname)
    )
      return null;
    return url;
  } catch {
    return null;
  }
}

export function communityHost(value: unknown, origin: string): PairedHost | null {
  if (!value || typeof value !== 'object') return null;
  const { app, edition, protocol, admission, guestAccess, calls } = value as Record<
    string,
    unknown
  >;
  return app === 'WatchSesh' &&
    edition === 'community' &&
    protocol === 1 &&
    admission === 'invite-only' &&
    guestAccess === 'room-code' &&
    typeof calls === 'boolean'
    ? { origin, calls }
    : null;
}

/** Browser match patterns cover every port. Network and sender checks use the full origin. */
export function hostPattern(url: URL): string {
  return `${url.protocol}//${url.hostname}/*`;
}

export function scopedKey(key: `${'local' | 'session'}:${string}`, origin: string): typeof key {
  const area = key.startsWith('session:') ? 'session' : 'local';
  return `${area}:host:${encodeURIComponent(origin)}:${key.slice(area.length + 1)}`;
}
