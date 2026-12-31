import { DurableObject } from 'cloudflare:workers';
import { communityPolicy, type CommunityEnv } from './community';
import type { AnalyticsEnv } from './analytics';
import { sameHash, sha256 } from './hash';
import { LIFETIME, newSeshCode, servicePolicySchema, type ServicePolicy } from '@watchsesh/shared';

export interface AccessEnv extends CommunityEnv, AnalyticsEnv {
  SERVICE_ACCESS: DurableObjectNamespace<ServiceAccess>;
  ACCESS_LIMITER: RateLimit;
  CONNECTION_LIMITER: RateLimit;
  SERVICE_ADMIN_KEY?: string;
  /** The sesh rooms, which are told when access changes. */
  rooms?: Pick<DurableObjectNamespace, 'idFromName' | 'get'>;
}
/** The room route the control plane calls when access changed; the Worker never routes it. */
export const ACCESS_CHANGED_PATH = 'access-changed';
const POLICY = 'policy';
const GRANTS = 'room-creation-grants';
const GRANT_TTL = 2 * 60_000;
const MAX_GRANTS = 40;
/** `counted` marks a room WatchSesh.com may include in its anonymous counts (analytics.ts). */
type RoomGrant = { code: string; hash: string; until: number; counted?: true };
// Rooms that asked about their members lately, and until when each is kept.
const ROOMS = 'rooms';
const ROOM_KEPT_MS = 30 * 60_000;
// A room is written down again only once this much of that time has passed.
const ROOM_RENEWED_AFTER_MS = 12 * 60_000;
const ROOMS_KEPT = 2_000;
// One change tells at most this many rooms (a request may only make so many
// calls); any others notice at their next routine check.
const ROOMS_TOLD = 40;
// Until when each opened room can still exist, one entry per code.
const OPENED = 'opened:';
// Since when opened rooms are written down. Zero when no room is older than that.
const OPENED_SINCE = 'opened-since';

/** Small control-plane state; room events and media never pass through this object. */
export class ServiceAccess extends DurableObject<AccessEnv> {
  async policy(): Promise<ServicePolicy> {
    const stored = await this.ctx.storage.get<ServicePolicy>(POLICY);
    return communityPolicy(this.env, stored);
  }

  /**
   * The policy for a new connection, and whether `code` can be a room at all.
   * Codes nobody was given are refused before a room object wakes.
   */
  async admits(code: string): Promise<{ policy: ServicePolicy; known: boolean }> {
    const now = Date.now();
    const { storage } = this.ctx;
    const [policy, opened, grants] = await Promise.all([
      this.policy(),
      storage.get<number>(OPENED + code),
      storage.get<RoomGrant[]>(GRANTS),
    ]);
    if ((opened ?? 0) > now || grants?.some((grant) => grant.code === code && grant.until > now))
      return { policy, known: true };
    // A room opened before this version wrote codes down may still be going.
    // A later registration for policy updates cannot extend that window.
    const since = await this.#openedSince(storage, now);
    const known = since !== 0 && now < since + LIFETIME;
    return { policy, known };
  }

  async #openedSince(
    storage: DurableObjectStorage | DurableObjectTransaction,
    now: number,
  ): Promise<number> {
    const saved = await storage.get<number>(OPENED_SINCE);
    if (saved !== undefined) return saved;
    const since = (await storage.get(ROOMS)) === undefined ? 0 : now;
    await storage.put(OPENED_SINCE, since);
    return since;
  }

  /** Only a live room registers for immediate policy changes. */
  async inspect(room?: string): Promise<ServicePolicy> {
    if (room) await this.#noteRoom(room, Date.now());
    return this.policy();
  }

  /** Called only by the authenticated owner route. No room object is allocated here. */
  async issueRoomGrant(counted = false) {
    const code = newSeshCode();
    const proof = crypto.randomUUID();
    const hash = await sha256(proof);
    return this.ctx.storage.transaction(async (txn) => {
      const policy = communityPolicy(this.env, await txn.get<ServicePolicy>(POLICY));
      if (policy.mode === 'maintenance') return { error: 'J19' } as const;
      const now = Date.now();
      const pending = ((await txn.get<RoomGrant[]>(GRANTS)) ?? []).filter((g) => g.until > now);
      if (pending.length >= MAX_GRANTS) return { error: 'N03' } as const;
      await txn.put(GRANTS, [
        ...pending,
        { code, hash, until: now + GRANT_TTL, ...(counted && { counted }) },
      ]);
      return { code, proof };
    });
  }

  /**
   * A proof is consumed once, for the assigned room, by this instance alone.
   * Answers with a refusal, or 'counted' for an accepted room that may be counted.
   */
  async consumeRoomGrant(code: string, proof: string): Promise<'J18' | 'J19' | 'counted' | null> {
    if (!/^[a-f0-9-]{36}$/.test(proof)) return 'J18';
    const hash = await sha256(proof);
    return this.ctx.storage.transaction(async (txn) => {
      const policy = communityPolicy(this.env, await txn.get<ServicePolicy>(POLICY));
      if (policy.mode === 'maintenance') return 'J19';
      const pending = (await txn.get<RoomGrant[]>(GRANTS)) ?? [];
      const now = Date.now();
      const grant = pending.find((g) => g.code === code && g.hash === hash && g.until > now);
      if (!grant) return 'J18';
      await txn.put(
        GRANTS,
        pending.filter((g) => g.hash !== hash && g.until > now),
      );
      await this.#openedSince(txn, now);
      const over = [...(await txn.list<number>({ prefix: OPENED }))].filter(([, t]) => t <= now);
      if (over.length) await txn.delete(over.slice(0, 128).map(([key]) => key));
      await txn.put(OPENED + code, now + LIFETIME);
      return grant.counted ? 'counted' : null;
    });
  }

  async configure(input: unknown): Promise<ServicePolicy> {
    const policy = servicePolicySchema.parse(input);
    await this.ctx.storage.transaction(async (txn) => {
      await txn.put(POLICY, policy);
      if (policy.mode === 'maintenance') await txn.delete(GRANTS);
    });
    this.ctx.waitUntil(this.#tellRooms());
    return policy;
  }

  /** A stale owner tab changing call settings must not resume a suspended instance. */
  async setCalls(enabled: boolean): Promise<ServicePolicy | null> {
    const policy = await this.ctx.storage.transaction(async (txn) => {
      const current = communityPolicy(this.env, await txn.get<ServicePolicy>(POLICY));
      if (current.mode !== 'private') return null;
      const updated = { ...current, callsEnabled: enabled };
      await txn.put(POLICY, updated);
      return updated;
    });
    if (policy) this.ctx.waitUntil(this.#tellRooms());
    return policy;
  }

  async #noteRoom(name: string, now: number): Promise<void> {
    const rooms = (await this.ctx.storage.get<Record<string, number>>(ROOMS)) ?? {};
    if ((rooms[name] ?? 0) - now > ROOM_KEPT_MS - ROOM_RENEWED_AFTER_MS) return;
    const kept = Object.entries(rooms)
      .filter(([each, until]) => until > now && each !== name)
      .toSorted((a, b) => b[1] - a[1])
      .slice(0, ROOMS_KEPT - 1);
    await this.ctx.storage.put(ROOMS, Object.fromEntries([[name, now + ROOM_KEPT_MS], ...kept]));
  }

  /** Has the rooms in use re-check their members now instead of at their next routine check. */
  async #tellRooms(): Promise<void> {
    const namespace = this.env.rooms;
    if (!namespace) return;
    const now = Date.now();
    const rooms = (await this.ctx.storage.get<Record<string, number>>(ROOMS)) ?? {};
    const names = Object.entries(rooms)
      .filter(([, until]) => until > now)
      .toSorted((a, b) => b[1] - a[1])
      .slice(0, ROOMS_TOLD)
      .map(([name]) => name);
    const told = await Promise.allSettled(
      names.map(async (name) => {
        const answer = await namespace.get(namespace.idFromName(name)).fetch(
          `https://rooms/parties/rooms/${name}/${ACCESS_CHANGED_PATH}`,
          // The header is how a room object learns its own name.
          { method: 'POST', headers: { 'x-partykit-room': name } },
        );
        await answer.body?.cancel();
        if (!answer.ok) throw new Error(`room answered ${answer.status}`);
      }),
    );
    // A room that wasn't reached notices at its next routine check.
    const missed = told.filter((each) => each.status === 'rejected');
    if (missed.length)
      console.log({
        event: 'access_change_untold',
        rooms: missed.length,
      });
  }
}

export function accessControl(env: AccessEnv): DurableObjectStub<ServiceAccess> {
  return env.SERVICE_ACCESS.getByName('service');
}

export async function adminMatches(
  candidate: string | null,
  expected: string | undefined,
): Promise<boolean> {
  if (!candidate || candidate.length > 256 || !expected || expected.length < 32) return false;
  return sameHash(await sha256(candidate), await sha256(expected));
}
