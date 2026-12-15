/** Scope wake handling to one generated Railway hostname, never a lookalike. */
export function railwayHost(host: string): boolean {
  return /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.up\.railway\.app$/.test(host);
}

export function gatewayUnavailable(status: number): boolean {
  return status === 502 || status === 503 || status === 504;
}

export const WAKE_DELAYS = [500, 1500] as const;

/** Only discovery, admission and dashboard reads. Keep the caller's original deadline across attempts. */
export async function readBeforeJoin(
  origin: string,
  endpoint: '/api/instance' | '/api/access' | { ownerKey: string },
  stillCurrent: () => boolean | Promise<boolean>,
): Promise<Response> {
  const url = new URL(typeof endpoint === 'string' ? endpoint : '/api/admin/access', origin);
  const signal = AbortSignal.timeout(8_000);
  const railway = url.protocol === 'https:' && railwayHost(url.host);
  for (let attempt = 0; ; attempt++) {
    const options = {
      redirect: 'error',
      credentials: 'omit',
      cache: 'no-store',
      ...(endpoint === '/api/instance' ? ({ referrerPolicy: 'no-referrer' } as const) : {}),
      ...(typeof endpoint === 'object'
        ? ({
            mode: 'same-origin',
            referrerPolicy: 'origin',
            headers: { Authorization: 'Bearer ' + endpoint.ownerKey },
          } as const)
        : {}),
      signal,
    } as const;
    const response = await fetch(url.href, options);
    const delay = WAKE_DELAYS[attempt];
    if (!railway || delay === undefined || !gatewayUnavailable(response.status)) return response;

    // A real maintenance or refusal from WatchSesh is final, even on a 503.
    if (response.status === 503 && response.headers.get('content-type')?.includes('json')) {
      const body: unknown = await response
        .clone()
        .json()
        .catch(() => null);
      if (
        body &&
        typeof body === 'object' &&
        (('mode' in body && body.mode === 'maintenance') ||
          ('allowed' in body && body.allowed === false) ||
          ('errorCode' in body && body.errorCode))
      )
        return response;
    }
    const after = response.headers.get('retry-after');
    if (after !== null && (!/^\d+$/.test(after) || Number(after) * 1000 > delay)) return response;
    await response.body?.cancel().catch(() => undefined);
    await new Promise<void>((resolve, reject) => {
      signal.throwIfAborted();
      const abort = () => {
        clearTimeout(timer);
        reject(signal.reason);
      };
      const timer = setTimeout(() => {
        signal.removeEventListener('abort', abort);
        resolve();
      }, delay);
      signal.addEventListener('abort', abort, { once: true });
    });
    if (!(await stillCurrent())) throw new Error('The host or its permission changed.');
    signal.throwIfAborted();
  }
}
