import { hostItem, hostRevision } from '../storage/host';
import type { ErrorCode, RoomView, ServiceId } from '@watchsesh/shared';

/** This browser's place in a sesh: what it rejoins with after a drop. */
export type Membership = {
  readonly code: string;
  readonly memberId: string;
  /** Reclaims the membership on reconnect. */
  readonly token: string;
};

/**
 * A sesh this browser left without meaning to, offered back for a while: its
 * tab closed (maybe by a slip), or it was away too long to keep its spot
 * (usually a sleeping laptop) while the sesh went on.
 */
export type Rejoin = {
  readonly why: 'closed' | 'dropped';
  readonly code: string;
  readonly service: ServiceId;
  readonly title: string;
  /** Epoch ms after which the offer is gone. */
  readonly until: number;
};

/**
 * Everything the popup and chat show, written only by the
 * background. Kept in extension storage so it survives the service worker
 * being suspended, and so every view updates the moment it changes.
 */
export type SeshState = {
  readonly link: 'off' | 'reconnecting' | 'live';
  readonly membership: Membership | null;
  readonly room: RoomView | null;
  /** The tab the sesh plays in. */
  readonly tabId: number | null;
  /** Something to tell the person while in a sesh, until it no longer applies or they dismiss it. */
  readonly notice: ErrorCode | null;
  /** Why the last sesh ended, until they dismiss it or join another. */
  readonly ended: ErrorCode | null;
  readonly rejoin: Rejoin | null;
};

const blank: SeshState = {
  link: 'off',
  membership: null,
  room: null,
  tabId: null,
  notice: null,
  ended: null,
  rejoin: null,
};

export const seshState = hostItem<SeshState>('local:sesh', { fallback: blank });

export const emptySesh = blank;

let writes = Promise.resolve();

/** Applies `change` to the stored state; changes run one at a time, in call order. */
export function updateSesh(change: (state: SeshState) => SeshState): Promise<void> {
  const revision = hostRevision();
  const write = async () => {
    if (revision !== hostRevision()) return;
    const state = await seshState.getValue();
    if (revision === hostRevision()) await seshState.setValue(change(state));
  };
  const next = writes.then(write, write);
  writes = next.catch(() => undefined);
  return next;
}

export function readSesh(): Promise<SeshState> {
  return seshState.getValue();
}

/** Back to no sesh, saying why when there is a reason worth telling. */
export function endedState(why: ErrorCode | null, rejoin: Rejoin | null = null): SeshState {
  return { ...blank, ended: why, rejoin };
}

export function withNotice(state: SeshState, notice: ErrorCode): SeshState {
  return { ...state, notice };
}

/** Takes `notice` down once it no longer applies; any other notice stays. */
export function withoutNotice(state: SeshState, notice: ErrorCode): SeshState {
  return state.notice === notice ? { ...state, notice: null } : state;
}
