import { DurableObject } from 'cloudflare:workers';
import {
  callAllowance,
  type CallAllowance,
  MEASURE_EVERY,
  RECENT_REPORTS_KEPT,
  usageWindowStart,
  type Usage,
} from './call-usage';

export interface BudgetEnv {
  REALTIME_ACCOUNT_ID?: string;
  /** API token with Account Analytics read, for measured Realtime egress. */
  REALTIME_ANALYTICS_TOKEN?: string;
}

const MEASURED = 'measured';
const REPORTS = 'reports';
// A failed measurement is retried this soon at the earliest.
const RETRY_AFTER = 60_000;

// Every Realtime app and TURN key in the account draws on the same free
// allowance, so the query counts the whole account.
const EGRESS_QUERY = `query Egress($account: string!, $since: Date!) {
  viewer {
    accounts(filter: { accountTag: $account }) {
      sfu: callsUsageAdaptiveGroups(limit: 1, filter: { date_geq: $since }) { sum { egressBytes } }
      turn: callsTurnUsageAdaptiveGroups(limit: 1, filter: { date_geq: $since }) { sum { egressBytes } }
    }
  }
}`;

type Groups = Array<{ sum?: { egressBytes?: number } }>;

function egressBytes(groups: Groups | undefined): number {
  if (!Array.isArray(groups)) throw new Error('Missing bandwidth dataset');
  let total = 0;
  for (const group of groups) {
    const bytes = group?.sum?.egressBytes;
    if (typeof bytes !== 'number' || !Number.isSafeInteger(bytes) || bytes < 0)
      throw new Error('Invalid bandwidth counter');
    total += bytes;
  }
  return total;
}
type EgressAnswer = {
  data?: { viewer?: { accounts?: Array<{ sfu?: Groups; turn?: Groups }> } };
  errors?: unknown[] | null;
};

/**
 * One object decides whether calls may run. It asks Cloudflare's analytics what
 * Realtime actually sent over the last 31 days, adds what rooms reported since,
 * and turns off video, then voice, as that nears the free allowance. A stale
 * measurement turns calls off: unknown usage is never assumed to be low.
 */
export class RealtimeBudget extends DurableObject<BudgetEnv> {
  #measuring: Promise<void> | null = null;
  #triedAt = 0;

  /** Adds a room's estimated usage and says what calls may still send. */
  async record(bytes: number): Promise<CallAllowance> {
    const now = Date.now();
    const reports = (await this.#reports(now)).concat({
      at: now,
      bytes: Math.max(0, bytes),
    });
    await this.ctx.storage.put(REPORTS, reports);
    // Room reducers await this RPC. Never make them wait for external analytics.
    // Refresh in the background while enforcing the last trusted measurement
    // plus all recent reports. Missing/stale measurements still fail closed.
    const measured = (await this.ctx.storage.get<Usage>(MEASURED)) ?? null;
    this.ctx.waitUntil(this.#refresh(measured));
    return callAllowance(measured, reports, Date.now());
  }

  async allows(): Promise<CallAllowance> {
    let measured = (await this.ctx.storage.get<Usage>(MEASURED)) ?? null;
    await this.#refresh(measured);
    measured = (await this.ctx.storage.get<Usage>(MEASURED)) ?? null;
    const now = Date.now();
    return callAllowance(measured, await this.#reports(now), now);
  }

  async #refresh(measured: Usage | null): Promise<void> {
    // An admission may wait for an already-running refresh, but room reports do not.
    if (this.#measuring) return this.#measuring;
    if (
      (!measured || Date.now() - measured.at >= MEASURE_EVERY) &&
      Date.now() - this.#triedAt >= RETRY_AFTER
    ) {
      this.#measuring = this.#measure().finally(() => (this.#measuring = null));
      await this.#measuring;
    }
  }

  async #reports(now: number): Promise<Usage[]> {
    const reports = (await this.ctx.storage.get<Usage[]>(REPORTS)) ?? [];
    return reports.filter((report) => now - report.at <= RECENT_REPORTS_KEPT);
  }

  async #measure(): Promise<void> {
    const now = Date.now();
    this.#triedAt = now;
    const { REALTIME_ACCOUNT_ID: account, REALTIME_ANALYTICS_TOKEN: token } = this.env;
    if (!account || !token) {
      console.log(
        JSON.stringify({
          event: 'call_usage_unmeasured',
          why: 'not configured',
        }),
      );
      return;
    }
    try {
      const response = await fetch('https://api.cloudflare.com/client/v4/graphql', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          query: EGRESS_QUERY,
          variables: { account, since: usageWindowStart(now) },
        }),
        signal: AbortSignal.timeout(10_000),
      });
      const answer: EgressAnswer = await response.json();
      const usage = answer.data?.viewer?.accounts?.[0];
      if (!response.ok || answer.errors?.length || !usage)
        throw new Error(JSON.stringify(answer.errors ?? response.status));
      const bytes = egressBytes(usage.sfu) + egressBytes(usage.turn);
      await this.ctx.storage.put(MEASURED, { at: now, bytes } satisfies Usage);
      console.log(JSON.stringify({ event: 'call_usage_measured', bytes }));
    } catch (error) {
      console.log(JSON.stringify({ event: 'call_usage_unmeasured', why: String(error) }));
    }
  }
}
