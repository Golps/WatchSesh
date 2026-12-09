import { createSubscriber } from 'svelte/reactivity';

type Source<T> = {
  getValue(): Promise<T>;
  watch(callback: (value: T) => void): () => void;
};

/**
 * A stored value as reactive state. It reads storage only while something on
 * screen reads it, and a change that arrives during the first read wins over
 * that read's (older) answer.
 */
export function stored<T>(
  source: Source<T>,
  initial: T,
): { readonly current: T; readonly loaded: boolean } {
  let value = initial;
  let known = false;
  const track = createSubscriber((changed) => {
    let open = true;
    const settle = (next: T): void => {
      value = next;
      known = true;
      changed();
    };
    const unwatch = source.watch(settle);
    source.getValue().then(
      (first) => open && !known && settle(first),
      () => open && !known && settle(value),
    );
    return () => {
      open = false;
      unwatch();
    };
  });
  return {
    get current() {
      track();
      return value;
    },
    get loaded() {
      track();
      return known;
    },
  };
}
