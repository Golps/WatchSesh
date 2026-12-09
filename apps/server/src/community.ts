import type { ServicePolicy } from '@watchsesh/shared';
import type { CallEnv } from './call';
import type { BudgetEnv } from './realtime-budget';

export interface CommunityEnv extends CallEnv, BudgetEnv {
  WATCHSESH_EDITION?: string;
}

/** Media is optional. Only the instance owner's provider and metering keys may enable it. */
export function communityCallsConfigured(env: CommunityEnv): boolean {
  return !!(
    env.REALTIME_SFU_APP_ID &&
    env.REALTIME_SFU_APP_TOKEN &&
    env.REALTIME_TURN_KEY_ID &&
    env.REALTIME_TURN_KEY_TOKEN &&
    env.REALTIME_ACCOUNT_ID &&
    env.REALTIME_ANALYTICS_TOKEN
  );
}

export function communityPolicy(env: CommunityEnv, stored?: ServicePolicy): ServicePolicy {
  return {
    mode: stored?.mode === 'maintenance' ? 'maintenance' : 'private',
    callsEnabled: stored?.callsEnabled === true && communityCallsConfigured(env),
  };
}
