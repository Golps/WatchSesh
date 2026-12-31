import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import * as shared from '../packages/shared/src/index';
import type { RoomView, ServiceId, SiteAnswer, SiteCommand } from '../packages/shared/src/index';
import type { Follow } from '../apps/extension/src/messaging';
import { loadRuntime } from './helpers/runtime';

const code = 'QA234DEFGH';
const movie = 'https://www.netflix.com/watch/81234567';
const catalog = 'https://www.netflix.com/browse';
const otherMovie = 'https://www.netflix.com/watch/81234568';
const elsewhere = 'https://example.test/';
const siteUrl = 'https://watchsesh.test/join';
const siteTab = 5;
const watchTab = 7;
const newTab = 8;
const noop = () => undefined;

const destinations = {
  netflix: { id: '81234567', browse: catalog, watch: movie },
  youtube: {
    id: 'aqz-KE-bpKQ',
    browse: 'https://www.youtube.com/feed/subscriptions',
    watch: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ',
  },
  disneyplus: {
    id: 'play/7a1b2c3d-4e5f-6789-abcd-ef0123456789',
    browse: 'https://www.disneyplus.com/browse',
    watch: 'https://www.disneyplus.com/play/7a1b2c3d-4e5f-6789-abcd-ef0123456789',
  },
  hbomax: {
    id: '1a2b3c4d-0000-4000-8000-00000000000a/5e6f7a8b-0000-4000-8000-00000000000b',
    browse: 'https://play.max.com/show/1a2b3c4d',
    watch:
      'https://play.hbomax.com/video/watch/1a2b3c4d-0000-4000-8000-00000000000a/5e6f7a8b-0000-4000-8000-00000000000b',
  },
  hulu: {
    id: '0f1e2d3c-4b5a-4968-8776-655443322110',
    browse: 'https://www.hulu.com/hub/movies',
    watch: 'https://www.hulu.com/watch/0f1e2d3c-4b5a-4968-8776-655443322110',
  },
  primevideo: {
    id: 'B0ABCDEF12',
    browse: 'https://www.amazon.com/gp/video/storefront',
    watch: 'https://www.primevideo.com/detail/B0ABCDEF12',
  },
  paramountplus: {
    id: 'shows/Abc_123xyz',
    browse: 'https://www.paramountplus.com/browse/',
    watch: 'https://www.paramountplus.com/shows/video/Abc_123xyz/',
  },
  peacock: {
    id: 'GMO_00000000224126_02_HDSDR/1d2c3b4a-0000-4000-8000-000000000001',
    browse: 'https://www.peacocktv.com/watch/tv',
    watch:
      'https://www.peacocktv.com/watch/playback/vod/GMO_00000000224126_02_HDSDR/1d2c3b4a-0000-4000-8000-000000000001',
  },
} satisfies Record<ServiceId, { id: string; browse: string; watch: string }>;

type Tab = {
  url: string;
  pendingUrl?: string;
  openerTabId?: number;
  status?: 'loading' | 'complete';
};
type TabUpdate = { active?: boolean; url?: string };
type SiteMessage = { data: SiteCommand; sender: { id: string; url: string; tab: { id: number } } };
type PopupMessage = { data: { origin: string; code: string; tabId: number; password?: string } };
type TabControl = new (
  onClose: () => void,
  onLoad: () => Promise<void>,
  onLeave: () => void,
) => {
  listen(): void;
  steerBack(room: RoomView, follow: Follow, claimedTab?: number): Promise<void>;
};

function harness(
  t: TestContext,
  player: Tab,
  returning = true,
  service: ServiceId = 'netflix',
  scheme = 'chrome-extension',
  probe: () => Promise<boolean> = async () => true,
) {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const room = shared.viewOf(
    shared.openRoom(
      code,
      {
        service,
        mediaId: destinations[service].id,
        title: '',
        pos: 10,
        playing: true,
        control: 'everyone',
      },
      1000,
    ),
    0,
    1000,
  );
  const follow: Follow = { line: room.timeline, offset: 0, mayControl: true, alone: false };
  const seat = { code, memberId: 'viewer', token: 'fixture' };
  let state = {
    tabId: returning ? watchTab : null,
    membership: returning ? seat : null,
    room: returning ? room : null,
    link: returning ? 'live' : 'off',
    notice: null,
  };
  const tabs = new Map<number, Tab>([
    [watchTab, player],
    [siteTab, { url: siteUrl, openerTabId: watchTab }],
  ]);
  const focused: number[] = [];
  const reloaded: number[] = [];
  const navigated: [number, string][] = [];
  let revision = 0;
  let switchOnRead = false;
  const browser = {
    tabs: {
      onRemoved: { addListener: noop },
      onReplaced: { addListener: noop },
      onUpdated: { addListener: noop },
      async get(id: number) {
        if (switchOnRead) revision++;
        const tab = tabs.get(id);
        return tab && { ...tab };
      },
      async reload(id: number) {
        reloaded.push(id);
      },
      async create(tab: TabUpdate) {
        if (tab.active) focused.push(newTab);
        tabs.set(newTab, { url: tab.url ?? 'about:blank' });
        return { id: newTab };
      },
      async update(id: number, change: TabUpdate) {
        if (change.active) focused.push(id);
        if (change.url) {
          navigated.push([id, change.url]);
          tabs.set(id, { url: change.url });
        }
        return tabs.get(id);
      },
    },
    runtime: {
      id: 'extension',
      getURL: (path: string) => `${scheme}://extension${path}`,
      onInstalled: { addListener: noop },
      onConnect: { addListener: noop },
      getManifest: () => ({ version: 'fixture' }),
    },
    alarms: { onAlarm: { addListener: noop }, get: async () => returning },
  };
  const storage = {
    readSesh: async () => state,
    async updateSesh(change: (current: typeof state) => typeof state) {
      state = change(state);
    },
  };
  const { WatchTab } = loadRuntime<{ WatchTab: TabControl }>(
    new URL('../apps/extension/src/sesh/watch-tab.ts', import.meta.url),
    {
      '@watchsesh/shared': shared,
      'wxt/browser': { browser },
      '../messaging': { sendMessage: async () => undefined },
      './state': storage,
    },
  );
  class Sesh {
    tab = new WatchTab(noop, async () => undefined, noop);
    async resume() {}
    async restoredSeat() {
      return state;
    }
    async backToShow() {
      await this.tab.steerBack(room, follow, state.tabId ?? undefined);
    }
    async join(_code: string, tabFor: (service: ServiceId, mediaId: string) => Promise<number>) {
      const tabId = await tabFor(room.service, room.timeline.mediaId);
      state = { ...state, tabId, membership: seat, room, link: 'live' };
    }
  }
  let popup!: (message: PopupMessage) => Promise<void>;
  let command!: (message: SiteMessage) => Promise<SiteAnswer>;
  loadRuntime(new URL('../apps/extension/src/entrypoints/background.ts', import.meta.url), {
    '@watchsesh/shared': shared,
    'wxt/browser': { browser },
    'wxt/utils/define-background': { defineBackground: (init: () => void) => init() },
    '../messaging': {
      onMessage(name: string, handler: typeof command | typeof popup) {
        if (name === 'site:command') command = handler as typeof command;
        if (name === 'popup:join') popup = handler as typeof popup;
      },
    },
    '../storage/host': {
      hostRevision: () => revision,
      loadHost: async () => ({ origin: new URL(siteUrl).origin }),
      onHostChange: noop,
    },
    '../storage/pairing': { configurePairing: noop },
    '../sesh/sesh': { Sesh },
    '../sesh/watch-tab': { watchPageAnswers: probe },
    '../sesh/chat-log': {},
    '../sesh/state': { ...storage, seshState: { watch: noop } },
    '../storage/overlay': { chatOpenItem: { setValue: noop } },
    '../storage/settings': { nameOrFriendly: noop, savedName: { getValue: () => 'Viewer' } },
  });
  return {
    focused,
    reloaded,
    popup: (origin = new URL(siteUrl).origin) =>
      popup({ data: { origin, code, tabId: watchTab, password: 'fixture' } }),
    switchDuringTabRead() {
      switchOnRead = true;
    },
    navigated,
    get tabId() {
      return state.tabId;
    },
    async join(tab: 'here' | 'new') {
      const result = await command({
        data: { do: 'join', code, tab },
        sender: { id: browser.runtime.id, url: siteUrl, tab: { id: siteTab } },
      });
      assert.equal(result.ok, true, JSON.stringify(result));
    },
  };
}

test('a popup from a previous pairing cannot join on the new site', async (t) => {
  const h = harness(t, { url: movie }, false);
  await assert.rejects(h.popup('https://other.test'), { code: 'E01' });
  assert.equal(h.tabId, null);
});

test('changing pairing while reading the active tab cancels the popup join', async (t) => {
  const h = harness(t, { url: movie }, false);
  h.switchDuringTabRead();
  await assert.rejects(h.popup(), { code: 'E01' });
  assert.equal(h.tabId, null);
});

for (const service of Object.keys(destinations) as ServiceId[]) {
  const destination = destinations[service];
  test(`${service}: returning from the invite restores the title from the catalog`, async (t) => {
    const h = harness(t, { url: destination.browse }, true, service);
    await h.join('here');
    assert.deepEqual(h.focused, [watchTab]);
    assert.deepEqual(h.navigated, [[watchTab, destination.watch]]);
  });
}

test('returning from an invite restores the room’s title from a different title', async (t) => {
  const h = harness(t, { url: otherMovie });
  await h.join('here');
  assert.deepEqual(h.focused, [watchTab]);
  assert.deepEqual(h.navigated, [[watchTab, movie]]);
});

test('returning does not reload the room’s title when it is already opening', async (t) => {
  const h = harness(t, { url: catalog, pendingUrl: movie });
  await h.join('here');
  assert.deepEqual(h.focused, [watchTab]);
  assert.deepEqual(h.navigated, []);
});

for (const [target, pendingUrl] of [
  ['another site', elsewhere],
  ['another title', otherMovie],
] as const) {
  test(`returning through an invite preserves pending navigation to ${target}`, async (t) => {
    const h = harness(t, { url: movie, pendingUrl });
    await h.join('here');
    assert.equal(h.tabId, siteTab);
    assert.deepEqual(h.focused, []);
    assert.deepEqual(h.navigated, [[siteTab, movie]]);
  });
}

test('creating a room preserves an opener’s in-flight navigation away', async (t) => {
  const h = harness(t, { url: movie, pendingUrl: otherMovie }, false);
  await h.join('new');
  assert.equal(h.tabId, newTab);
  assert.deepEqual(h.focused, [newTab]);
});

test('creating a room reuses the opener when it is still on the requested title', async (t) => {
  const h = harness(t, { url: movie }, false);
  await h.join('new');
  assert.equal(h.tabId, watchTab);
  assert.deepEqual(h.focused, [watchTab]);
});

for (const [browser, scheme] of [
  ['Firefox', 'moz-extension'],
  ['Safari', 'safari-web-extension'],
]) {
  test(`${browser}: returning leaves a tab with an unknown destination alone`, async (t) => {
    const h = harness(t, { url: catalog, status: 'loading' }, true, 'netflix', scheme);
    await h.join('here');
    assert.equal(h.tabId, siteTab);
    assert.deepEqual(h.focused, []);
    assert.deepEqual(h.navigated, [[siteTab, movie]]);
  });

  test(`${browser}: a loading opener cannot be selected by its old title`, async (t) => {
    const h = harness(t, { url: movie, status: 'loading' }, false, 'netflix', scheme);
    await h.join('new');
    assert.equal(h.tabId, newTab);
    assert.deepEqual(h.focused, [newTab]);
  });
}

test('Chromium reuses a loading title when no other navigation is pending', async (t) => {
  const h = harness(t, { url: movie, status: 'loading' }, false);
  await h.join('new');
  assert.equal(h.tabId, watchTab);
  assert.deepEqual(h.focused, [watchTab]);
});

for (const [browser, scheme] of [
  ['Firefox', 'moz-extension'],
  ['Safari', 'safari-web-extension'],
] as const) {
  for (const answers of [true, false]) {
    test(`${browser}: popup respects a navigation during its player probe (answer=${answers})`, async (t) => {
      const player: Tab = { url: catalog };
      const h = harness(t, player, false, 'netflix', scheme, async () => {
        player.status = 'loading';
        return answers;
      });
      await h.popup();
      assert.deepEqual(h.reloaded, []);
      assert.equal(h.tabId, newTab);
    });
  }
}

for (const [label, change, expected] of [
  ['another site', { pendingUrl: elsewhere }, newTab],
  ['a different title', { pendingUrl: otherMovie }, newTab],
  ['a newly committed title', { url: otherMovie }, newTab],
  ['an account page', { url: 'https://www.netflix.com/account' }, newTab],
  ['the room title', { pendingUrl: movie }, watchTab],
] as const) {
  test(`popup rechecks the tab when it navigates to ${label} during the probe`, async (t) => {
    const player: Tab = { url: catalog };
    const h = harness(t, player, false, 'netflix', 'chrome-extension', async () => {
      Object.assign(player, change);
      return true;
    });
    await h.popup();
    assert.deepEqual(h.reloaded, []);
    assert.equal(h.tabId, expected);
  });
}

for (const answers of [true, false]) {
  test(`popup reuses a stable service tab (answer=${answers})`, async (t) => {
    const h = harness(
      t,
      { url: catalog },
      false,
      'netflix',
      'chrome-extension',
      async () => answers,
    );
    await h.popup();
    assert.deepEqual(h.reloaded, answers ? [] : [watchTab]);
    assert.equal(h.tabId, watchTab);
  });
}

for (const [video, expected] of [
  ['abcdefghijk', watchTab],
  ['lmnopqrstuv', newTab],
] as const) {
  test(`popup compares YouTube title identity after a URL change to ${video}`, async (t) => {
    const player: Tab = { url: 'https://www.youtube.com/watch?v=abcdefghijk' };
    const h = harness(t, player, false, 'youtube', 'chrome-extension', async () => {
      player.url = `https://www.youtube.com/watch?v=${video}&t=15#details`;
      return true;
    });
    await h.popup();
    assert.equal(h.tabId, expected);
  });
}
