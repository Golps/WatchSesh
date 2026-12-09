import { browser } from 'wxt/browser';
import { storage } from 'wxt/utils/storage';
import { WatchSeshError } from '@watchsesh/shared';
import { hostPattern, pairingUrl, scopedKey, type PairedHost } from './host-policy';

export const communityBuild = !__SITE_ORIGIN__;
export const pairingItem = storage.defineItem<PairedHost | null>(
  'local:watchsesh-paired-instance',
  { fallback: null },
);

// Older builds kept instance-wide tester credentials, optionally scoped to a
// paired host. Remove their value and WXT metadata on upgrade, preserving rooms.
export async function removeRetiredPasses(): Promise<void> {
  const area = browser.storage.local;
  const keys = area.getKeys ? await area.getKeys() : Object.keys(await area.get(null));
  const retired = keys.filter((key) => /^(?:host:[^:]+:)?tester-pass\$?$/.test(key));
  if (retired.length) await area.remove(retired);
}

let current: PairedHost | null = __SITE_ORIGIN__ ? { origin: __SITE_ORIGIN__, calls: true } : null;
let loading: Promise<PairedHost | null> | undefined;
const listeners = new Set<() => void>();
let revision = 0;
export const hostRevision = () => revision;

/** Only the background switches in place, under the session's idle lock. */
function activateHost(host: PairedHost | null): void {
  const switched = current?.origin !== host?.origin;
  current = host;
  loading = Promise.resolve(host);
  if (!switched) return;
  revision++;
  for (const listener of listeners) listener();
}

// Pairing and delayed access replies share a single writer in the background.
let changes = Promise.resolve();
export function changeHost(
  change: (selected: PairedHost | null) => PairedHost | null,
): Promise<void> {
  const apply = async () => {
    const selected = await pairingItem.getValue();
    const next = change(selected);
    if (selected === next) return;
    if (next) await pairingItem.setValue(next);
    else await pairingItem.removeValue();
    activateHost(next);
  };
  const next = changes.then(apply, apply);
  changes = next.catch(() => undefined);
  return next;
}
export function refreshHostCalls(origin: string, calls: boolean): Promise<void> {
  if (!communityBuild || current?.origin !== origin || current.calls === calls)
    return Promise.resolve();
  return changeHost((selected) =>
    selected?.origin === origin && selected.calls !== calls ? { ...selected, calls } : selected,
  );
}

export function loadHost(): Promise<PairedHost | null> {
  if (!communityBuild) return Promise.resolve(current);
  const started = revision;
  return (loading ??= pairingItem.getValue().then(async (host) => {
    const url = host && pairingUrl(host.origin, __PAIR_LOOPBACK__);
    if (!url || url.origin !== host?.origin || typeof host.calls !== 'boolean') return null;
    // The background can miss a permission-removal event while suspended.
    if (
      browser.permissions &&
      !(await browser.permissions.contains({ origins: [hostPattern(url)] }))
    )
      return null;
    const checked = { origin: url.origin, calls: host.calls };
    if (started === revision) current = checked;
    return checked;
  }));
}

export function hostOrigin(): string {
  if (!current) throw new WatchSeshError('E01');
  return current.origin;
}
export function hasHost(): boolean {
  return current !== null;
}
export function hostCalls(): boolean {
  return current?.calls ?? false;
}

/** Rebind the embedded chat/call document without disturbing its streaming tab. */
export function refreshViewOnHostChange(): void {
  if (communityBuild)
    pairingItem.watch((next, previous) => {
      if (next?.origin !== previous?.origin || next?.calls !== previous?.calls) location.reload();
    });
}

type Key = `${'local' | 'session'}:${string}`;
export function hostItem<T>(key: Key, options: { fallback: T }) {
  const define = (name: Key) => storage.defineItem<T>(name, options);
  if (!communityBuild) return define(key);
  let memo: { origin: string; item: ReturnType<typeof define> } | undefined;
  const forHost = async () => {
    // Capture the current origin promise when an operation starts. Even when a
    // storage write is delayed, it finishes in the starting host's namespace.
    const host = await loadHost();
    if (!host) return null;
    if (memo?.origin !== host.origin)
      memo = { origin: host.origin, item: define(scopedKey(key, host.origin)) };
    return memo.item;
  };
  return {
    async getValue(): Promise<T> {
      return (await (await forHost())?.getValue()) ?? options.fallback;
    },
    async setValue(value: T): Promise<void> {
      const target = await forHost();
      if (!target) throw new WatchSeshError('E01');
      await target.setValue(value);
    },
    watch(callback: (value: T, previous: T) => void): () => void {
      let generation = 0;
      let unsubscribe: (() => void) | undefined;
      const bind = () => {
        unsubscribe?.();
        const expected = ++generation;
        void forHost()
          .then((item) => {
            if (generation === expected) unsubscribe = item?.watch(callback);
          })
          .catch(() => undefined);
      };
      bind();
      listeners.add(bind);
      return () => {
        generation++;
        listeners.delete(bind);
        unsubscribe?.();
      };
    },
  };
}
