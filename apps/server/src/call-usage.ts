import type { Member } from '@watchsesh/shared';

const GB = 1_000_000_000;

// Cloudflare bills Realtime past 1,000 GB of SFU and TURN egress a month, with
// no way to cap spend. WatchSesh stops calls short of that, leaving room for
// the usage that lands between two checks. Video goes first, so voice, a small
// share of the data, keeps working longer.
export const VIDEO_BUDGET_BYTES = 900 * GB;
export const REALTIME_BUDGET_BYTES = 950 * GB;
// Measured over any 31 days rather than a calendar month, so no billing cycle
// can hold more than the budget, wherever it starts.
export const USAGE_WINDOW_DAYS = 31;
/** How often the budget asks Cloudflare for measured egress. */
export const MEASURE_EVERY = 5 * 60_000;
// Without a recent measurement nobody knows the real usage, so calls pause.
export const MEASUREMENT_TRUSTED_FOR = 60 * 60_000;
// Cloudflare's analytics trail live traffic by minutes, so the rooms' own
// estimates from the last hour count on top of the measurement.
export const RECENT_REPORTS_KEPT = 60 * 60_000;

// What the call page sends per track (32 kbps of voice, 150 kbps of video)
// plus packet headers and retransmissions.
const VOICE_BYTES_PER_SEC = 8_000;
const VIDEO_BYTES_PER_SEC = 22_000;

/** How often a room with a live call adds its usage to the budget. */
export const USAGE_REPORT_EVERY = 5 * 60_000;

/**
 * Estimate as if every other member receives every track. New clients page
 * cameras, but the room cannot assume all clients limit subscriptions.
 */
export function callBytesPerSecond(members: Iterable<Pick<Member, 'call'>>): number {
  let listeners = 0;
  let published = 0;
  for (const { call } of members) {
    if (!call) continue;
    listeners += 1;
    if (call.audio) published += VOICE_BYTES_PER_SEC;
    if (call.video) published += VIDEO_BYTES_PER_SEC;
  }
  return listeners > 1 ? (listeners - 1) * published : 0;
}

export type Usage = { at: number; bytes: number };

/** What calls may send: everything, voice only, or nothing. */
export type CallAllowance = 'video' | 'voice' | 'none';

/** Measured egress plus what rooms reported since, against the budgets. */
export function callAllowance(
  measured: Usage | null,
  reports: readonly Usage[],
  now: number,
): CallAllowance {
  if (!measured || now - measured.at > MEASUREMENT_TRUSTED_FOR) return 'none';
  let used = measured.bytes;
  for (const report of reports) if (now - report.at <= RECENT_REPORTS_KEPT) used += report.bytes;
  return used < VIDEO_BUDGET_BYTES ? 'video' : used < REALTIME_BUDGET_BYTES ? 'voice' : 'none';
}

/** First UTC day of the usage window ending today, as the analytics API dates it. */
export function usageWindowStart(now: number): string {
  return new Date(now - (USAGE_WINDOW_DAYS - 1) * 86_400_000).toISOString().slice(0, 10);
}
