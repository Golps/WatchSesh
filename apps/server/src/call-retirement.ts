import type { CallEnv } from './call';

const PREFIX = 'retired-call:';
export const SESSION_OWNER_PREFIX = 'call-session:';
type Retirement = { at: number; attempts: number; generation: string };

// The async Durable Object API accepts up to 128 keys per put or delete.
const BATCH_SIZE = 128;

/** Keep the room and its retirements atomic even when many viewers leave together. */
export async function saveWithRetirements(
  storage: DurableObjectStorage,
  values: Record<string, unknown>,
): Promise<void> {
  if (Object.keys(values).length <= BATCH_SIZE) return storage.put(values);
  const entries = Object.entries(values);
  await storage.transaction(async (txn) => {
    for (let i = 0; i < entries.length; i += BATCH_SIZE)
      await txn.put(Object.fromEntries(entries.slice(i, i + BATCH_SIZE)));
  });
}

/** Persist cleanup before attempting provider I/O, so eviction cannot lose it. */
export async function retireSession(
  storage: DurableObjectStorage,
  sessionId: string,
  now: number,
): Promise<void> {
  await storage.put(PREFIX + sessionId, {
    at: now,
    attempts: 0,
    generation: crypto.randomUUID(),
  } satisfies Retirement);
}
export async function memberRetirements(
  storage: DurableObjectStorage,
  memberIds: ReadonlySet<string>,
  now: number,
): Promise<Record<string, Retirement>> {
  const owners = await storage.list<string>({ prefix: SESSION_OWNER_PREFIX });
  return Object.fromEntries(
    [...owners]
      .filter(([, owner]) => memberIds.has(owner))
      .map(([key]) => [
        PREFIX + key.slice(SESSION_OWNER_PREFIX.length),
        { at: now, attempts: 0, generation: crypto.randomUUID() },
      ]),
  );
}
/** Retire allocated sessions even before the client advertises its call state. */
export async function roomRetirements(
  storage: DurableObjectStorage,
  now: number,
): Promise<Record<string, Retirement>> {
  const [owners, pending] = await Promise.all([
    storage.list<string>({ prefix: SESSION_OWNER_PREFIX }),
    storage.list<Retirement>({ prefix: PREFIX }),
  ]);
  return Object.fromEntries(
    [...owners.keys()].flatMap((key) => {
      const retiredKey = PREFIX + key.slice(SESSION_OWNER_PREFIX.length);
      return pending.has(retiredKey)
        ? []
        : [[retiredKey, { at: now, attempts: 0, generation: crypto.randomUUID() }]];
    }),
  );
}

export async function nextRetirement(storage: DurableObjectStorage): Promise<number | null> {
  const pending = await storage.list<Retirement>({ prefix: PREFIX });
  return pending.size ? Math.min(...[...pending.values()].map((value) => value.at)) : null;
}

/** Close both publications and subscriptions without needing the endpoint's SDP. */
export async function closeRetiredSession(env: CallEnv, sessionId: string): Promise<boolean> {
  if (!env.REALTIME_SFU_APP_ID || !env.REALTIME_SFU_APP_TOKEN) return false;
  const base = `https://rtc.live.cloudflare.com/v1/apps/${encodeURIComponent(env.REALTIME_SFU_APP_ID)}/sessions/${encodeURIComponent(sessionId)}`;
  const headers = {
    Authorization: `Bearer ${env.REALTIME_SFU_APP_TOKEN}`,
    'Content-Type': 'application/json',
  };
  try {
    const inspect = await fetch(base, { headers, signal: AbortSignal.timeout(5_000) });
    if (inspect.status === 404 || inspect.status === 410) {
      await inspect.body?.cancel();
      return true;
    }
    if (!inspect.ok) {
      await inspect.body?.cancel();
      return false;
    }
    const state = (await inspect.json()) as { tracks?: Array<{ mid?: unknown; status?: unknown }> };
    if (!Array.isArray(state.tracks)) return false;
    const active = state.tracks.filter((track) => track.status !== 'inactive');
    if (!active.length) return true;
    if (active.some((track) => typeof track.mid !== 'string')) return false;
    const closed = await fetch(`${base}/tracks/close`, {
      method: 'PUT',
      headers,
      signal: AbortSignal.timeout(5_000),
      body: JSON.stringify({ tracks: active.map((track) => ({ mid: track.mid })), force: true }),
    });
    if (!closed.ok) {
      await closed.body?.cancel();
      return false;
    }
    const result = (await closed.json()) as {
      tracks?: Array<{ mid?: unknown; errorCode?: unknown }>;
      errorCode?: unknown;
    };
    return (
      !result.errorCode &&
      Array.isArray(result.tracks) &&
      active.every((track) =>
        result.tracks!.some((item) => item.mid === track.mid && !item.errorCode),
      )
    );
  } catch {
    return false;
  }
}

/** Bounded provider work per alarm; unresolved closures remain durably queued. */
export async function cleanRetiredCalls(
  storage: DurableObjectStorage,
  env: CallEnv,
  now: number,
): Promise<number | null> {
  const pending = await storage.list<Retirement>({ prefix: PREFIX });
  let processed = 0;
  for (const [key, value] of pending) {
    if (value.at > now || processed >= 4) continue;
    processed++;
    const closed = await closeRetiredSession(env, key.slice(PREFIX.length));
    await storage.transaction(async (txn) => {
      const current = await txn.get<Retirement>(key);
      // A late allocation queues a new generation while provider I/O is pending.
      if (current?.generation !== value.generation) return;
      if (closed) {
        await txn.delete([key, SESSION_OWNER_PREFIX + key.slice(PREFIX.length)]);
      } else {
        await txn.put(key, {
          ...value,
          at: Date.now() + Math.min(300_000, 5_000 * 2 ** Math.min(value.attempts, 6)),
          attempts: value.attempts + 1,
        } satisfies Retirement);
      }
    });
  }
  const next = await nextRetirement(storage);
  return next === null ? null : Math.max(Date.now() + 1_000, next);
}

/** Room closure must not erase pending provider cleanup. */
export async function clearRoomKeepingRetirements(storage: DurableObjectStorage): Promise<void> {
  await storage.transaction(async (txn) => {
    const keys = [...(await txn.list()).keys()].filter((key) => !key.startsWith(PREFIX));
    for (let i = 0; i < keys.length; i += BATCH_SIZE)
      await txn.delete(keys.slice(i, i + BATCH_SIZE));
  });
}
