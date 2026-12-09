import { DurableObject } from 'cloudflare:workers';
import { communityPolicy, type CommunityEnv } from './community';
import {
  PRIVATE_POLICY,
  servicePolicySchema,
  testerPassKey,
  testerPassSchema,
  type ServicePolicy,
} from '@watchsesh/shared';

export interface AccessEnv extends CommunityEnv {
  SERVICE_ACCESS: DurableObjectNamespace<ServiceAccess>;
  ACCESS_LIMITER: RateLimit;
  CONNECTION_LIMITER: RateLimit;
  SERVICE_ADMIN_KEY?: string;
  /** Owner-named tester codes, separated by commas or new lines. */
  TESTER_CODES?: string;
  /** The sesh rooms, which are told when access changes. */
  rooms?: Pick<DurableObjectNamespace, 'idFromName' | 'get'>;
}
export type Tester = { id: string; label: string; until: number };
export type AccessDecision = { policy: ServicePolicy; allowed: boolean; testerId: string | null };
/** The room route the control plane calls when access changed; the Worker never routes it. */
export const ACCESS_CHANGED_PATH = 'access-changed';
const POLICY = 'policy';
const TESTERS = 'testers';
// Rooms that asked about their members lately, and until when each is kept.
const ROOMS = 'rooms';
const ROOM_KEPT_MS = 30 * 60_000;
// A room is written down again only once this much of that time has passed.
const ROOM_RENEWED_AFTER_MS = 12 * 60_000;
const ROOMS_KEPT = 2_000;
// One change tells at most this many rooms (a request may only make so many
// calls); any others notice at their next routine check.
const ROOMS_TOLD = 40;
type StoredTester = Tester & { hash: string };

/** Small control-plane state; room events and media never pass through this object. */
export class ServiceAccess extends DurableObject<AccessEnv> {
  async policy(): Promise<ServicePolicy> {
    const stored = await this.ctx.storage.get<ServicePolicy>(POLICY);
    if (this.env.WATCHSESH_EDITION === 'community') return communityPolicy(this.env, stored);
    return stored ?? PRIVATE_POLICY;
  }

  async authorize(hash: string | null): Promise<AccessDecision> {
    const policy = await this.policy();
    const tester = hash
      ? (await this.#testers()).find((entry) => entry.hash === hash && entry.until > Date.now())
      : undefined;
    const testerId =
      tester?.id ?? (hash ? (await this.#codes()).find((code) => code.hash === hash)?.id : null);
    return {
      policy,
      allowed: policy.mode === 'public' || (policy.mode === 'private' && !!testerId),
      testerId: testerId ?? null,
    };
  }

  /** What applies to `ids` now. A live room names itself, to be told when that changes. */
  async inspect(
    ids: readonly string[],
    room?: string,
  ): Promise<{ policy: ServicePolicy; valid: string[] }> {
    const policy = await this.policy();
    const now = Date.now();
    if (room) await this.#noteRoom(room, now);
    const wanted = new Set(ids.slice(0, 20));
    return {
      policy,
      valid: [
        ...(await this.#testers())
          .filter((entry) => wanted.has(entry.id) && entry.until > now)
          .map((entry) => entry.id),
        ...(await this.#codes()).filter((code) => wanted.has(code.id)).map((code) => code.id),
      ],
    };
  }

  async configure(input: unknown): Promise<ServicePolicy> {
    const policy = servicePolicySchema.parse(input);
    await this.ctx.storage.put(POLICY, policy);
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

  async list(): Promise<{ policy: ServicePolicy; testers: Tester[] }> {
    return {
      policy: await this.policy(),
      testers: (await this.#testers()).map(({ id, label, until }) => ({ id, label, until })),
    };
  }

  async issue(label: string, days: number): Promise<Tester & { pass: string }> {
    const now = Date.now();
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    const pass =
      'wsb_' +
      btoa(String.fromCharCode(...bytes))
        .replaceAll('+', '-')
        .replaceAll('/', '_')
        .replaceAll('=', '');
    const tester = { id: crypto.randomUUID(), label, until: now + days * 86_400_000 };
    const hash = await passHash(pass);
    await this.ctx.storage.transaction(async (txn) => {
      const testers = ((await txn.get<StoredTester[]>(TESTERS)) ?? []).filter(
        (entry) => entry.until > now,
      );
      if (testers.length >= 100) throw new Error('Tester limit reached');
      await txn.put(TESTERS, [...testers, { ...tester, hash }]);
    });
    return { ...tester, pass };
  }

  async revoke(id: string): Promise<void> {
    await this.ctx.storage.transaction(async (txn) => {
      const testers = (await txn.get<StoredTester[]>(TESTERS)) ?? [];
      await txn.put(
        TESTERS,
        testers.filter((entry) => entry.id !== id),
      );
    });
    this.ctx.waitUntil(this.#tellRooms());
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
        error: String((missed[0] as PromiseRejectedResult).reason),
      });
  }

  async #testers(): Promise<StoredTester[]> {
    return (await this.ctx.storage.get<StoredTester[]>(TESTERS)) ?? [];
  }

  /** Codes stay valid while they are listed in the Worker secret; removing one revokes it. */
  async #codes(): Promise<{ id: string; hash: string }[]> {
    if (this.env.WATCHSESH_EDITION === 'community') return [];
    return ownerCodes(this.env.TESTER_CODES);
  }
}

export function accessControl(env: AccessEnv): DurableObjectStub<ServiceAccess> {
  return env.SERVICE_ACCESS.getByName('service');
}

export async function ownerCodes(
  list: string | undefined,
): Promise<{ id: string; hash: string }[]> {
  const codes = (list ?? '')
    .split(/[\s,]+/)
    .filter((code) => code && !code.startsWith('wsb_') && testerPassSchema.safeParse(code).success)
    .slice(0, 100);
  return Promise.all(
    codes.map(async (code) => {
      const hash = await testerHash(code);
      return { id: 'code-' + hash.slice(0, 24), hash };
    }),
  );
}

/** The stored form of a tester pass or owner-named code. */
export function testerHash(pass: string): Promise<string> {
  return passHash(testerPassKey(pass));
}

export async function passHash(pass: string): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(pass));
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function adminMatches(
  candidate: string | null,
  expected: string | undefined,
): Promise<boolean> {
  if (!candidate || candidate.length > 256 || !expected || expected.length < 32) return false;
  const [left, right] = await Promise.all([passHash(candidate), passHash(expected)]);
  let different = 0;
  for (let i = 0; i < left.length; i++) different |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return different === 0;
}
