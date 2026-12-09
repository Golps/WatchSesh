// The homepage demo runs the extension's real chat and call frames, with the
// WatchSesh background replaced by a script. This page plays the part of the
// browser: extension storage lives here, and the frames reach it through
// their parents (see browser.ts).

type Changes = Record<string, { oldValue?: unknown; newValue?: unknown }>;
type Listener = (changes: Changes, area: string) => void;

export interface CallMember {
  id: string;
  name: string;
  video: MediaStreamTrack | null;
}

/** What the demo's call frame shows: who is on video, and who is talking. */
export interface CallFeed {
  /** This viewer's own camera; null until they join. */
  me: CallMember | null;
  /** Everyone else on the call. */
  members: CallMember[];
  speaking: string[];
}

export interface DemoHost {
  browser: ReturnType<typeof fakeBrowser>;
  /** Messages the chat sends to the background ("sesh:chat" and so on). */
  send(type: string, data: unknown): Promise<unknown>;
  call: {
    read(): CallFeed;
    watch(listener: () => void): () => void;
  };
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

/** Sets up the browser stand-in on this page; the frames find it with demoHost(). */
export function installHost(send: DemoHost['send'], call: DemoHost['call']): DemoHost['browser'] {
  const browser = fakeBrowser();
  window.watchseshDemo = { browser, send, call };
  return browser;
}

/** The demo page's host, from this window or the nearest parent that has it. */
export function demoHost(): DemoHost {
  let w: Window = window;
  while (!w.watchseshDemo && w.parent !== w) w = w.parent;
  if (!w.watchseshDemo) throw new Error('The demo host is missing');
  return w.watchseshDemo;
}
