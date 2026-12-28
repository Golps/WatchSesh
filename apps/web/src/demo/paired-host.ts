// Stands in for the extension's paired host in the demo build: the demo page is
// its own host, and what it stores lasts only as long as the page (host.ts).
import { demoHost } from './host';

type Key = `${'local' | 'session'}:${string}`;

export function hostItem<T>(key: Key, { fallback }: { fallback: T }) {
  const split = key.indexOf(':');
  const area = key.slice(0, split) as 'local' | 'session';
  const name = key.slice(split + 1);
  const { storage } = demoHost().browser;
  return {
    getValue: async (): Promise<T> =>
      ((await storage[area].get(name))[name] as T | undefined) ?? fallback,
    setValue: (value: T): Promise<void> => storage[area].set({ [name]: value }),
    watch(callback: (value: T, previous: T) => void): () => void {
      const changed: Parameters<typeof storage.onChanged.addListener>[0] = (changes, from) => {
        const change = from === area ? changes[name] : undefined;
        if (change)
          callback((change.newValue as T) ?? fallback, (change.oldValue as T) ?? fallback);
      };
      storage.onChanged.addListener(changed);
      return () => void storage.onChanged.removeListener(changed);
    },
  };
}

export const hasHost = (): boolean => true;

export const hostOrigin = (): string => location.origin;

// The demo is bound to this page for its whole lifetime.
export const hostRevision = (): number => 0;

export const refreshViewOnHostChange = (): void => {};
