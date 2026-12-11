import { storage } from 'wxt/utils/storage';
import { hostItem } from './host';
import { rememberCallStart } from '../call/frame-messages';
import {
  cleanName,
  friendlyName,
  type Avatar,
  type AvatarColor,
  type BuildStamp,
} from '@watchsesh/shared';

/** The name this browser joins seshes with; null until the person picks one. */
export const savedName = hostItem<string | null>('local:name', { fallback: null });

export async function saveName(name: string): Promise<void> {
  await savedName.setValue(cleanName(name));
}

/** The saved name, or a friendly one picked now for someone who hasn't chosen yet. */
export async function nameOrFriendly(): Promise<string> {
  const saved = await savedName.getValue();
  if (saved) return saved;
  const name = friendlyName();
  await saveName(name);
  return name;
}

export const savedAvatar = hostItem<Avatar | null>('local:avatar', { fallback: null });

export const savedAvatarColor = hostItem<AvatarColor | null>('local:avatar-color', {
  fallback: null,
});

export const noticeSounds = storage.defineItem<{ chat: boolean }>('local:watchsesh-notice-sounds', {
  fallback: { chat: true },
});
/** Resume only the same explicitly joined call after its player document navigates. */
type CallIntent = {
  code: string;
  memberId: string;
  mode: 'voice' | 'video';
};
const savedCall = hostItem<CallIntent | null>('local:watchsesh-call-intent', { fallback: null });
export const callIntent = {
  getValue: () => savedCall.getValue(),
  watch: (changed: (value: CallIntent | null) => void) => savedCall.watch(changed),
  setValue(value: CallIntent | null) {
    // Only the sidebar that just accepted the call can start with live devices.
    // Reading a saved intent or watching another tab's write cannot do that.
    rememberCallStart(value?.mode ?? null);
    return savedCall.setValue(value);
  },
};

/** Local listening levels; never change another member's microphone. */
export const peopleVolumes = hostItem<{
  code: string;
  levels: Record<string, number>;
} | null>('local:people-volumes', { fallback: null });
export async function savePeopleVolume(
  code: string,
  memberId: string,
  value: number,
): Promise<void> {
  const current = await peopleVolumes.getValue();
  const percent = Math.round(Math.max(0, Math.min(100, Number.isFinite(value) ? value : 100)));
  await peopleVolumes.setValue({
    code,
    levels: { ...(current?.code === code ? current.levels : {}), [memberId]: percent },
  });
}

/**
 * The newest build the connected site offers, from the last check, and the build a
 * reload was meant to pick up (to tell when the files weren't replaced yet).
 */
export const updateCheck = hostItem<{
  latest: BuildStamp | null;
  checkedAt: number;
  reloadedFor: string | null;
}>('local:update-check', { fallback: { latest: null, checkedAt: 0, reloadedFor: null } });

/**
 * What the sesh's player is waiting on, as last told to the room. Kept for the
 * browser session only, so a background that was suspended mid-ad still knows.
 */
const waitItem = hostItem<'buffering' | 'ad' | null>('session:sesh-wait', {
  fallback: null,
});

export async function rememberWait(wait: 'buffering' | 'ad' | null): Promise<void> {
  // Session storage is missing in some older browsers; the wait is then only kept in memory.
  await waitItem.setValue(wait).catch(() => undefined);
}

export function recallWait(): Promise<'buffering' | 'ad' | null> {
  return waitItem.getValue().catch(() => null);
}
