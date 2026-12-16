// The real chat frame and the homepage share one in-memory browser.

type Changes = Record<string, { oldValue?: unknown; newValue?: unknown }>;
type Listener = (changes: Changes, area: string) => void;

export interface DemoHost {
  browser: ReturnType<typeof fakeBrowser>;
  /** Messages the chat sends to the background ("sesh:chat" and so on). */
  send(type: string, data: unknown): Promise<unknown>;
}

declare global {
  interface Window {
    watchseshDemo?: DemoHost;
  }
}

function fakeBrowser() {
  const listeners = new Set<Listener>();
  const events = {
    addListener: (listener: Listener) => listeners.add(listener),
    removeListener: (listener: Listener) => listeners.delete(listener),
    hasListener: (listener: Listener) => listeners.has(listener),
  };
  // One store per storage area the extension uses. A missing area would throw
  // inside the extension's own modules, so every area it reads has a stand-in.
  const area = (name: string) => {
    const data = new Map<string, unknown>();
    const notify = (changes: Changes) => {
      for (const listener of listeners) listener(changes, name);
    };
    const keysOf = (keys?: string | string[] | null) =>
      keys == null ? [...data.keys()] : typeof keys === 'string' ? [keys] : keys;
    const store = {
      async get(keys?: string | string[] | null) {
        const out: Record<string, unknown> = {};
        for (const key of keysOf(keys)) if (data.has(key)) out[key] = data.get(key);
        return out;
      },
      async set(items: Record<string, unknown>) {
        const changes: Changes = {};
        for (const [key, value] of Object.entries(items)) {
          changes[key] = { oldValue: data.get(key), newValue: value };
          data.set(key, value);
        }
        notify(changes);
      },
      async remove(keys: string | string[]) {
        const changes: Changes = {};
        for (const key of keysOf(keys)) {
          if (!data.has(key)) continue;
          changes[key] = { oldValue: data.get(key) };
          data.delete(key);
        }
        notify(changes);
      },
      async clear() {
        await store.remove([...data.keys()]);
      },
      onChanged: events,
    };
    return store;
  };
  const local = area('local');
  const session = area('session');
  return {
    storage: { local, session, onChanged: events },
    runtime: {
      id: 'watchsesh-demo',
      getURL: (path: string) => new URL(`/demo/${path.replace(/^\//, '')}`, location.origin).href,
      onMessage: { addListener() {}, removeListener() {} },
      async sendMessage() {},
    },
    tabs: { async create() {} },
  };
}

/** Sets up the browser stand-in on this page; the chat frame finds it with demoHost(). */
export function installHost(send: DemoHost['send']): DemoHost['browser'] {
  const browser = fakeBrowser();
  window.watchseshDemo = { browser, send };
  return browser;
}

/** The demo page's host, from this window or the nearest parent that has it. */
export function demoHost(): DemoHost {
  let w: Window = window;
  while (!w.watchseshDemo && w.parent !== w) w = w.parent;
  if (!w.watchseshDemo) throw new Error('The demo host is missing');
  return w.watchseshDemo;
}
