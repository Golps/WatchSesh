import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {
  postPlacement,
  readPageMessage,
  readLayout,
  readGesture,
  readMediaUi,
} from '../apps/extension/src/overlay/frame-messages';

import { panelWidth } from '../apps/extension/src/overlay/geometry';
import { FRAME_BASE, toCss } from '../apps/extension/src/overlay/frame-style';

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

// Exercise the production mount code with deterministic browser responses and
// timers; the iframe remains a separate document, just as it is in Safari.
function overlay(alreadyPlayed = true, deferred = false, controlsReady?: () => boolean) {
  const video = {
    played: { length: alreadyPlayed ? 1 : 0 },
    getBoundingClientRect: () => ({ left: 100, top: 50, width: 800, height: 400 }),
  };
  // Where the chat frame lives; moving it there with append reloads it (Safari).
  const wrapper = { parentElement: {} as unknown, isConnected: true };
  const reloads: unknown[] = [];
  const host = (name: string) => ({
    name,
    append(element: typeof wrapper) {
      element.parentElement = this;
      reloads.push(this);
    },
  });
  const page = {
    body: host('body'),
    fullscreenElement: null as unknown,
    querySelector: () => video,
  };
  wrapper.parentElement = page.body;
  const source = readFileSync(
    new URL('../apps/extension/src/overlay/mount.ts', import.meta.url),
    'utf8',
  );
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const listeners = new Map<string, (event?: unknown) => void>();
  const cleanups: (() => void)[] = [];
  const placements: { controlled: boolean }[] = [];
  const timers = new Map<number, { fn: () => void; ms: number }>();
  let timerId = 0;
  const buttons: { view: { kind: string; unread?: number } | null; ready: boolean }[] = [];
  let openButton: (() => void) | null = null;
  let calls = 0;
  const docks: number[] = [];
  let blocked = false;
  const frames = new Map<number, () => void>();
  let frameId = 0;
  const preferences: { width: number | null } = { width: null };
  let state = { tabId: 7, membership: null as { memberId: string } | null, link: 'off' };
  let watcher!: (next: typeof state, previous: typeof state) => void;
  let identify: () => Promise<number | null> = async () => state.tabId;
  const frame = {
    focus() {},
    // Safari masks extension frame URLs this way in the embedding page.
    src: 'webkit-masked-url://hidden/',
    contentWindow: {
      postMessage(message: { controlled: boolean }, targetOrigin: string) {
        if (targetOrigin === 'null') throw new SyntaxError('Invalid target origin');
        assert.equal(targetOrigin, '*');
        placements.push(message);
      },
    },
    style: {
      cssText: '',
      setProperty(name: string, value: string) {
        this.cssText = this.cssText.replace(
          new RegExp(`(?:^|; )${name}: [^;]+`),
          `; ${name}: ${value} !important`,
        );
      },
    },
    getBoundingClientRect: () => {
      const css = frame.style.cssText;
      const width = Number(/(?:^|; )width: ([\d.]+)px/.exec(css)?.[1] ?? 300);
      const left = Number(
        /(?:^|; )left: ([\d.]+)px/.exec(css)?.[1] ??
          1000 - Number(/(?:^|; )right: ([\d.]+)px/.exec(css)?.[1] ?? 0) - width,
      );
      return { left, top: Number(/(?:^|; )top: ([\d.]+)px/.exec(css)?.[1] ?? 68), width };
    },
    animate: () => ({ cancel() {} }),
  };
  const exports: { mountChatOverlay?: (ctx: unknown, adapter: unknown) => void } = {};
  const imports: Record<string, unknown> = {
    'wxt/utils/content-script-ui/iframe': {
      createIframeUi: () => ({ iframe: frame, wrapper, mount() {} }),
    },
    '../sesh/state': {
      seshState: {
        getValue: async () => state,
        watch: (fn: typeof watcher) => {
          watcher = fn;
          return () => undefined;
        },
      },
    },
    '../messaging': {
      sendMessage: () => {
        calls++;
        return identify();
      },
    },
    '../utils/motion': { prefersReducedMotion: () => true },
    './frame-messages': {
      FRAME_PADDING: 16,
      readLayout,
      readGesture,
      readMediaUi,
      postPlacement,
    },
    './geometry': { panelWidth },
    './frame-style': { FRAME_BASE, toCss },
    '../storage/overlay': {
      panelWidthItem: {
        getValue: async () => preferences.width,
        setValue: async (value: number) => {
          preferences.width = value;
        },
      },
    },
    './player-chat-button': {
      isChatButton: () => false,
      createPlayerChatButton: () => ({
        render(view: (typeof buttons)[number]['view'], ready: boolean, open: () => void) {
          buttons.push({ view, ready });
          openButton = open;
          return view !== null && ready;
        },
        layoutKey: () => 'attached',
        dispose() {},
      }),
    },
    './netflix-layout': {
      hasNetflixPlayer: () => true,
      dockWidthFor: () => 300,
      dockPlayer() {},
      undockPlayer() {},
    },
  };
  const ctx = {
    isInvalid: false,
    addEventListener: (_target: unknown, event: string, fn: (event?: unknown) => void) =>
      listeners.set(event, fn),
    onInvalidated: (fn: () => void) => cleanups.push(fn),
  };
  const sandbox = {
    exports,
    require: (name: string) => {
      if (name === './netflix-overlay') {
        const nested = {};
        const adapter = ts.transpileModule(
          readFileSync(
            new URL('../apps/extension/src/overlay/netflix-overlay.ts', import.meta.url),
            'utf8',
          ),
          { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
        ).outputText;
        vm.runInNewContext(adapter, { ...sandbox, exports: nested });
        return nested;
      }
      assert.ok(name in imports, name);
      return imports[name];
    },
    window: { innerWidth: 1000, innerHeight: 800 },
    document: page,
    // Safari: no moveBefore.
    Element: { prototype: {} },
    HTMLElement: { prototype: {} },
    MutationObserver: class {
      observe() {}
      disconnect() {}
    },
    setTimeout: (fn: () => void, ms: number) => {
      timers.set(++timerId, { fn, ms });
      return timerId;
    },
    clearTimeout: (id: number) => timers.delete(id),
    requestAnimationFrame: (fn: () => void) => {
      frames.set(++frameId, fn);
      return frameId;
    },
    cancelAnimationFrame: (id: number) => frames.delete(id),
    location: { pathname: '/watch/81234567' },
  };
  vm.runInNewContext(output, sandbox);
  return {
    frame,
    video,
    docks,
    block(value: boolean) {
      blocked = value;
    },
    /** The chat button in the player as last rendered. */
    get button() {
      return buttons.at(-1);
    },
    pressButton: () => openButton?.(),
    preferences,
    listeners,
    placements,
    timers,
    frames,
    paint() {
      const pending = [...frames.values()];
      frames.clear();
      for (const callback of pending) callback();
    },
    get calls() {
      return calls;
    },
    identify(fn: typeof identify) {
      identify = fn;
    },
    mount: () =>
      exports.mountChatOverlay!(ctx, {
        ...(
          sandbox.require('./netflix-overlay') as { netflixOverlay: () => object }
        ).netflixOverlay(),
        deferDockResize: deferred,
        obscured: () => blocked,
        dockWidth: (vw: number, preferred: number | null) =>
          deferred ? panelWidth(vw, preferred, true) : 300,
        dock: (width: number) => docks.push(width),
        ...(controlsReady ? { controlsReady } : {}),
      }),
    join() {
      const before = state;
      state = { ...state, membership: { memberId: 'me' }, link: 'live' };
      watcher(state, before);
    },
    load: () => listeners.get('load')!(),
    reloads,
    fullscreen(element: string | null) {
      page.fullscreenElement = element === null ? null : host(element);
      listeners.get('fullscreenchange')!();
    },
    layout(layout: object) {
      listeners.get('message')!({
        source: frame.contentWindow,
        data: { source: 'watchsesh-chat', layout },
      });
    },
    retry() {
      const entry = [...timers.entries()].find(([, timer]) => timer.ms === 1000);
      assert.ok(entry, 'failed identification should schedule a retry');
      timers.delete(entry[0]);
      entry[1].fn();
    },
    invalidate() {
      ctx.isInvalid = true;
      for (const cleanup of cleanups) cleanup();
    },
  };
}

test('chat retries an initial lookup failure even when the tab id never changes', async () => {
  const h = overlay();
  h.identify(async () => {
    throw new Error('background waking');
  });
  h.mount();
  await flush();
  assert.match(h.frame.style.cssText, /width: 1px/);
  assert.equal(h.placements.at(-1)?.controlled, false);
  h.identify(async () => 7);
  h.retry();
  await flush();
  assert.equal(h.calls, 2);
  assert.equal(h.placements.at(-1)?.controlled, true);
  h.invalidate();
  assert.equal(h.timers.size, 0);
});

test('joining in the same tab and reloading the frame refresh placement', async () => {
  const h = overlay();
  h.identify(async () => {
    throw new Error('background waking');
  });
  h.mount();
  await flush();
  h.identify(async () => 7);
  h.join();
  await flush();
  assert.equal(h.placements.at(-1)?.controlled, true);
  const before = h.placements.length;
  h.load();
  await flush();
  assert.equal(h.placements.length, before + 1);
  assert.equal(h.calls, 3);
  h.invalidate();
});

test('an older tab lookup cannot overwrite a newer successful answer', async () => {
  const h = overlay();
  let release!: (tab: number) => void;
  h.identify(
    () =>
      new Promise<number>((resolve) => {
        release = resolve;
      }),
  );
  h.mount();
  await flush();
  h.identify(async () => 7);
  h.join();
  await flush();
  release(99);
  await flush();
  assert.equal(h.placements.at(-1)?.controlled, true);
  h.invalidate();
});

test('invalidating a page cancels identity retries', async () => {
  const h = overlay();
  h.identify(async () => null);
  h.mount();
  await flush();
  h.invalidate();
  assert.equal(h.timers.size, 0);
});

test('placement targets the specific chat frame without reading its masked URL', () => {
  const delivered: unknown[] = [];
  const frame = {
    get src(): string {
      throw new Error('Frame URL must not determine message origin');
    },
    contentWindow: {
      postMessage: (message: unknown, origin: string) => {
        assert.equal(origin, '*');
        delivered.push(message);
      },
    },
  } as unknown as HTMLIFrameElement;
  postPlacement(frame, {
    controlled: true,
    docked: true,
    watchPage: true,
    playRefused: false,
  });
  assert.deepEqual(delivered, [
    {
      source: 'watchsesh-page',
      controlled: true,
      docked: true,
      watchPage: true,
      playRefused: false,
    },
  ]);
});

test('the chat accepts placement only from its parent window', (t) => {
  const parent = {};
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { parent } });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'window', previous);
    else Reflect.deleteProperty(globalThis, 'window');
  });
  const data = {
    source: 'watchsesh-page',
    controlled: true,
    docked: true,
    watchPage: true,
  };
  assert.equal(readPageMessage({ source: {}, data } as MessageEvent), null);
  assert.equal(
    readPageMessage({ source: parent, data: { ...data, source: 'other' } } as MessageEvent),
    null,
  );
  assert.equal(
    readPageMessage({ source: parent, data: { ...data, revealStart: true } } as MessageEvent)
      ?.revealStart,
    true,
  );
  assert.equal(
    readPageMessage({ source: {}, data: { ...data, revealStart: true } } as MessageEvent),
    null,
  );
  assert.deepEqual(readPageMessage({ source: parent, data } as MessageEvent), {
    controlled: true,
    docked: true,
    watchPage: true,
    playRefused: false,
  });
  assert.equal(
    readPageMessage({ source: {}, data: { ...data, revealChat: true } } as MessageEvent),
    null,
  );
  assert.equal(
    readPageMessage({ source: parent, data: { ...data, revealChat: true } } as MessageEvent)
      ?.revealChat,
    true,
  );
});

for (const kind of ['start', 'launcher'] as const) {
  test(`${kind} parks the frame and shows the chat button in the player instead`, () => {
    const h = overlay();
    h.mount();
    h.layout(kind === 'launcher' ? { kind, unread: 3 } : { kind });
    assert.match(h.frame.style.cssText, /width: 1px/);
    assert.match(h.frame.style.cssText, /opacity: 0/);
    assert.match(h.frame.style.cssText, /pointer-events: none/);
    assert.deepEqual(
      { ...h.button?.view },
      kind === 'launcher' ? { kind, unread: 3, incomingCall: false } : { kind },
    );
    assert.equal(h.button?.ready, true);
    h.pressButton();
    const placed = h.placements.at(-1) as { revealStart?: boolean; revealChat?: boolean };
    assert.equal(kind === 'start' ? placed.revealStart : placed.revealChat, true);
    h.layout({ kind: 'panel', closing: false });
    assert.equal(h.button?.view, null, 'the open panel takes the button away');
    h.invalidate();
  });
}

test('an incoming call is shown on the chat button', () => {
  const h = overlay();
  h.mount();
  h.layout({ kind: 'launcher', unread: 0, incomingCall: true });
  assert.deepEqual({ ...h.button?.view }, { kind: 'launcher', unread: 0, incomingCall: true });
  h.invalidate();
});

test('sidebar width preserves player space and remains usable on narrow screens', () => {
  assert.equal(panelWidth(1000, 900, true), 500);
  assert.equal(panelWidth(1000, 100, true), 260);
  assert.equal(panelWidth(320, 500, false), 280);
});

test('resize messages accept only the chat frame and finite bounded deltas', () => {
  const frame = { contentWindow: {} } as HTMLIFrameElement;
  const data = { source: 'watchsesh-gesture', kind: 'resize', dx: 20, dy: -10, done: true };
  assert.equal(readGesture({ source: {}, data } as MessageEvent, frame), null);
  assert.equal(
    readGesture({ source: frame.contentWindow, data: { ...data, dx: NaN } } as MessageEvent, frame),
    null,
  );
  assert.equal(
    readGesture(
      { source: frame.contentWindow, data: { ...data, kind: 'move' } } as MessageEvent,
      frame,
    ),
    null,
    'the chat no longer floats, so nothing moves it',
  );
  assert.deepEqual(readGesture({ source: frame.contentWindow, data } as MessageEvent, frame), {
    kind: 'resize',
    dx: 20,
    dy: -10,
    done: true,
  });
});

test('the chat button waits for actual playback of this video', async () => {
  const browser = overlay(false);
  browser.mount();
  await flush();
  browser.layout({ kind: 'start' });
  assert.equal(browser.button?.ready, false);
  browser.listeners.get('playing')!({ target: {} });
  assert.equal(browser.button?.ready, false);
  browser.listeners.get('playing')!({ target: browser.video });
  assert.equal(browser.button?.ready, true);
  browser.listeners.get('emptied')!({ target: browser.video });
  assert.equal(browser.button?.ready, false);
  browser.invalidate();
});

test('a service whose controls work before playback shows the button at once', async () => {
  const browser = overlay(false, false, () => true);
  browser.mount();
  await flush();
  browser.layout({ kind: 'start' });
  assert.equal(browser.button?.ready, true);
  browser.invalidate();
});

test('a burst of resize moves paints once and release saves the final width immediately', async () => {
  const browser = overlay();
  browser.mount();
  await flush();
  const receive = browser.listeners.get('message')!;
  receive({
    source: browser.frame.contentWindow,
    data: { source: 'watchsesh-chat', layout: { kind: 'panel', closing: false } },
  });
  const before = browser.placements.length;
  for (const dx of [-10, -20, -30])
    receive({
      source: browser.frame.contentWindow,
      data: { source: 'watchsesh-gesture', kind: 'resize', dx, dy: 0, done: false },
    });
  assert.equal(browser.frames.size, 1);
  assert.equal(browser.placements.length, before);
  assert.equal(browser.preferences.width, null);
  browser.paint();
  assert.equal(browser.placements.length, before + 1);
  receive({
    source: browser.frame.contentWindow,
    data: { source: 'watchsesh-gesture', kind: 'resize', dx: -10, dy: 0, done: false },
  });
  receive({
    source: browser.frame.contentWindow,
    data: { source: 'watchsesh-gesture', kind: 'resize', dx: -10, dy: 0, done: true },
  });
  assert.equal(browser.frames.size, 0);
  assert.ok(browser.preferences.width);
  browser.invalidate();
});

test('YouTube resize paints the sidebar live and reflows the page only on release', async () => {
  const h = overlay(true, true);
  h.mount();
  await flush();
  const message = h.listeners.get('message')!;
  const send = (data: object) => message({ source: h.frame.contentWindow, data });
  send({ source: 'watchsesh-chat', layout: { kind: 'panel', closing: false } });
  const before = h.docks.length;
  send({
    source: 'watchsesh-gesture',
    kind: 'resize',
    start: true,
    pointer: true,
    dx: 4,
    dy: 0,
    done: false,
  });
  send({ source: 'watchsesh-gesture', kind: 'resize', pointer: true, dx: -96, dy: 0, done: false });
  h.paint();
  assert.equal(h.docks.length, before, 'native page does not resize on drag frames');
  assert.match(h.frame.style.cssText, /width: 360px/);
  send({ source: 'watchsesh-gesture', kind: 'resize', pointer: true, dx: 4, dy: 0, done: true });
  assert.equal(h.docks.length, before + 1);
  assert.equal(h.docks.at(-1), 360);
  h.invalidate();
});

test('a native blocking dialog hides the overlay without resetting room state', async () => {
  const h = overlay();
  h.mount();
  await flush();
  h.join();
  await flush();
  h.block(true);
  h.layout({ kind: 'launcher' });
  assert.match(h.frame.style.cssText, /opacity: 0/);
  assert.equal(h.button?.view, null, 'the chat button leaves while a dialog is up');
  h.block(false);
  h.layout({ kind: 'launcher' });
  assert.equal(h.button?.view?.kind, 'launcher');
  assert.equal(h.placements.at(-1)?.controlled, true);
  h.invalidate();
});

test('setup reserves enough sidebar width for an unscaled normal browser check', async () => {
  const h = overlay();
  h.mount();
  await flush();
  h.listeners.get('message')!({
    source: h.frame.contentWindow,
    data: { source: 'watchsesh-chat', layout: { kind: 'panel', closing: false, minWidth: 332 } },
  });
  assert.match(h.frame.style.cssText, /width: 332px/);
  h.listeners.get('message')!({
    source: h.frame.contentWindow,
    data: { source: 'watchsesh-chat', layout: { kind: 'panel', closing: false, minWidth: 100000 } },
  });
  assert.match(h.frame.style.cssText, /width: 380px/, 'untrusted size request remains bounded');
  h.invalidate();
});

test('away from the show, the way back floats bottom center and is always clickable', () => {
  const h = overlay();
  h.mount();
  h.listeners.get('message')!({
    source: h.frame.contentWindow,
    data: { source: 'watchsesh-chat', layout: { kind: 'away', width: 300.4, height: 80 } },
  });
  const css = h.frame.style.cssText;
  assert.match(css, /left: 50% !important/);
  assert.match(css, /bottom: 8px !important/);
  assert.match(css, /translateX\(-50%\)/);
  assert.match(css, /width: 301px/);
  assert.doesNotMatch(css, /opacity: 0|pointer-events: none/);
  h.invalidate();
});

test('a refused play shows a hint over the video that lets clicks through to it', () => {
  const h = overlay();
  const page = h.mount() as unknown as { playRefused(refused: boolean): void };
  page.playRefused(true);
  assert.equal((h.placements.at(-1) as { playRefused?: boolean }).playRefused, true);
  h.layout({ kind: 'hint', width: 260.2, height: 80 });
  const css = h.frame.style.cssText;
  assert.match(css, /left: 500px !important/);
  assert.match(css, /top: 250px !important/);
  assert.match(css, /translate\(-50%, -50%\)/);
  assert.match(css, /width: 261px/);
  assert.match(css, /pointer-events: none/);
  page.playRefused(false);
  assert.equal((h.placements.at(-1) as { playRefused?: boolean }).playRefused, false);
  h.invalidate();
});

test('legacy fullscreen keeps chat interactive and defers the return move during a call', () => {
  const h = overlay();
  h.mount();
  h.layout({ kind: 'launcher', calling: true });
  h.fullscreen('player');
  assert.equal(h.reloads.length, 1);
  h.fullscreen(null);
  assert.equal(h.reloads.length, 1, 'exiting fullscreen need not reload the call');
  h.layout({ kind: 'launcher', calling: false });
  assert.equal((h.reloads.at(-1) as { name: string }).name, 'body');
  h.invalidate();
});

test('movie volume accepts only bounded local changes from its own extension frame', () => {
  const source = {} as Window;
  const frame = { contentWindow: source } as HTMLIFrameElement;

  assert.equal(readMediaUi(mediaUiEvent(0, source), frame), 0);
  assert.equal(readMediaUi(mediaUiEvent(0.45, source), frame), 0.45);
  assert.equal(readMediaUi(mediaUiEvent(1, source), frame), 1);
  for (const value of [-1, 1.1, NaN, Infinity, '0.5', undefined])
    assert.equal(readMediaUi(mediaUiEvent(value, source), frame), null);
  assert.equal(readMediaUi(mediaUiEvent(0.5, {}), frame), null);
});

function mediaUiEvent(volume: unknown, sender: unknown): MessageEvent {
  return { source: sender, data: { source: 'watchsesh-media-ui', volume } } as MessageEvent;
}
