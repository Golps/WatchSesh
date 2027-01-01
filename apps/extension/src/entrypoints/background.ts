import { browser } from 'wxt/browser';
import { defineBackground } from 'wxt/utils/define-background';
import {
  SERVICES,
  servicePage,
  siteCommandSchema,
  toUserError,
  WatchSeshError,
  type ExtensionStatus,
  type SiteAnswer,
  type SiteCommand,
} from '@watchsesh/shared';
import { onMessage } from '../messaging';
import { hostRevision, loadHost, onHostChange, removeRetiredSettings } from '../storage/host';
import { configurePairing } from '../storage/pairing';
import { appendActivity } from '../sesh/chat-log';
import { Sesh } from '../sesh/sesh';
import { watchPageAnswers } from '../sesh/watch-tab';
import { readSesh, seshState, updateSesh, withNotice } from '../sesh/state';
import { chatOpenItem } from '../storage/overlay';
import { nameOrFriendly, savedName, saveName } from '../storage/settings';

// Chrome suspends an extension's service worker after about 30 s of quiet; a
// keep-alive on the room socket this often keeps it, and the sesh, running.
// The room answers keep-alives without waking, so a short interval costs
// nothing and finds a dead socket (after sleep, a network switch) sooner.
const HEARTBEAT_EVERY = 10_000;
// Timers alone don't keep a sesh connected: browsers slow them in hidden tabs
// and Safari suspends an idle background. An alarm wakes the background on its
// own clock, and a port held open by the sesh's tab keeps it from idling.
const PULSE_ALARM = 'sesh-pulse';
const PULSE_ALARM_MINUTES = 0.5;
const SESH_TAB_PORT = 'sesh-tab';

export default defineBackground(() => {
  const sesh = new Sesh();
  configurePairing(sesh);
  sesh.tab.listen(listenToWatchPages(sesh));
  reloadTabOnUpdate();
  listenToPopupAndChat(sesh);
  listenToWebsite(sesh);
  keepAwakeInSesh(sesh);
  void sesh.resume().catch((error: unknown) => notice(toUserError(error, 'S01').code));
});

/** Keeps the pulse alarm set exactly while this browser is in a sesh. */
async function planPulseAlarm(inSesh: boolean): Promise<void> {
  const set = await browser.alarms.get(PULSE_ALARM);
  if (inSesh && !set)
    await browser.alarms.create(PULSE_ALARM, { periodInMinutes: PULSE_ALARM_MINUTES });
  else if (!inSesh && set) await browser.alarms.clear(PULSE_ALARM);
}

function keepAwakeInSesh(sesh: Sesh): void {
  // Even an idle pulse reads extension storage, resetting Chrome's idle timer.
  // A saved seat needs pulses while offline too, even without an open socket.
  const pulse = () => void sesh.pulse().catch(() => undefined);
  let timer: ReturnType<typeof setInterval> | undefined;
  let planned: boolean | undefined;
  let alarms = Promise.resolve();
  const schedule = (inSesh: boolean) => {
    if (planned === inSesh) return;
    planned = inSesh;
    if (inSesh) {
      timer ??= setInterval(() => {
        // Failed alarm creation may leave no alarm to wake this background.
        if (planned === undefined) refresh();
        pulse();
      }, HEARTBEAT_EVERY);
    } else {
      clearInterval(timer);
      timer = undefined;
    }
    // A quick leave can follow a join before the alarm has been created.
    alarms = alarms
      .then(() => planPulseAlarm(inSesh))
      .catch(() => {
        if (planned === inSesh) planned = undefined;
      });
  };

  // Switching hosts can reveal a stored membership without a storage change.
  // A later switch or membership event wins over an outstanding read.
  let revision = 0;
  const refresh = () => {
    const check = ++revision;
    void readSesh()
      .then(({ membership }) => {
        if (check === revision) schedule(membership !== null);
      })
      .catch(() => {
        setTimeout(() => {
          if (check === revision) refresh();
        }, HEARTBEAT_EVERY);
      });
  };
  seshState.watch(({ membership }) => {
    revision++;
    schedule(membership !== null);
  });
  onHostChange(refresh);
  refresh();
  browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name !== PULSE_ALARM) return;
    if (planned === undefined) refresh();
    else if (planned) pulse();
  });
  // Nothing is said over the port; being open is its whole job.
  browser.runtime.onConnect.addListener((port) => {
    if (port.name === SESH_TAB_PORT) port.onDisconnect.addListener(() => undefined);
  });
}

function notice(code: Parameters<typeof withNotice>[1]): Promise<void> {
  return updateSesh((state) => withNotice(state, code));
}

/**
 * Pages loaded before an update can't reach this version of the extension. The
 * sesh's own tab is reloaded so it keeps playing in sync with the room. Other
 * open tabs are left alone; the popup offers to reload them when needed.
 */
function reloadTabOnUpdate(): void {
  browser.runtime.onInstalled.addListener(async ({ reason }) => {
    if (reason !== 'update') return;
    await removeRetiredSettings();
    const { tabId, membership, room } = await readSesh();
    if (!membership || tabId === null || !room) return;
    // The saved tab may now contain a draft, even on the same service.
    const tab = await browser.tabs.get(tabId).catch(() => null);
    if (!tab || tab.pendingUrl) return;
    const page = destinationPage(tab);
    if (page?.service.id !== room.service || page.mediaId !== room.timeline.mediaId) return;
    try {
      await browser.tabs.reload(tabId);
    } catch {
      return;
    }
    await appendActivity(membership.code, ['WatchSesh updated, so this tab reloaded']);
  });
}

/** Messages from a watch page count only when they come from the sesh's tab. */
async function fromSeshTab(tabId: number | undefined): Promise<boolean> {
  return tabId !== undefined && (await readSesh()).tabId === tabId;
}

function listenToWatchPages(sesh: Sesh): (tabId: number, url: string) => void {
  let nextWait = 0;
  let acceptedWait = 0;
  const checkingWaits = new Set<{ tabId: number; url?: string }>();
  onMessage('page:tab-id', ({ sender }) => sender.tab?.id ?? null);
  onMessage('page:loaded', async ({ sender }) => {
    if (sender.tab?.id !== undefined) await sesh.pageLoaded(sender.tab.id);
  });
  onMessage('page:alive', async ({ sender }) => {
    if (await fromSeshTab(sender.tab?.id)) await sesh.pulse();
  });
  onMessage('player:intent', async ({ data, sender }) => {
    if (await fromSeshTab(sender.tab?.id)) await sesh.intent(data);
  });
  onMessage('player:arrived', async ({ data, sender }) => {
    if (await fromSeshTab(sender.tab?.id)) await sesh.arrived(data);
  });
  onMessage('player:wait', async ({ data, sender }) => {
    const tabId = sender.tab?.id;
    if (tabId === undefined || !data || typeof data !== 'object') return;
    const order = ++nextWait;
    const revision = hostRevision();
    const before = await readSesh();
    if (before.tabId !== tabId || before.room?.service !== data.service || !before.membership)
      return;

    const checking: { tabId: number; url?: string } = { tabId };
    checkingWaits.add(checking);
    const matches = (page: ReturnType<typeof servicePage>) =>
      page?.service.id === data.service && page.mediaId === data.mediaId;
    try {
      // sender.url can retain the original document URL after pushState. Compare
      // the identity the player sampled with the browser's current destination.
      const tab = await browser.tabs.get(tabId);
      const current = servicePage(tab.pendingUrl || tab.url);
      const page =
        data.wait === null && tab.pendingUrl && current?.service.id !== data.service
          ? servicePage(tab.url)
          : current;
      const state = await readSesh();
      if (
        order < acceptedWait ||
        revision !== hostRevision() ||
        state.tabId !== tabId ||
        state.membership?.code !== before.membership.code ||
        state.membership.memberId !== before.membership.memberId ||
        (checking.url !== undefined && !matches(servicePage(checking.url)))
      )
        return;
      if (!matches(page)) {
        // If the viewer cancels a title change, the original player may
        // have no further transition to report. Ask it to check again.
        if (tab.pendingUrl && current?.service.id === data.service && matches(servicePage(tab.url)))
          return 'navigating' as const;
        return;
      }
      acceptedWait = order;
      return await sesh.wait(data.wait);
    } finally {
      checkingWaits.delete(checking);
    }
  });
  onMessage('player:ready', async ({ data, sender }) => {
    if (await fromSeshTab(sender.tab?.id)) await sesh.ready(data);
  });
  onMessage('player:stopped', async ({ data, sender }) => {
    if (await fromSeshTab(sender.tab?.id)) await sesh.stopped(data);
  });
  // A tab can commit another page while a wait is checking storage.
  return (tabId, url) => {
    for (const checking of checkingWaits) if (checking.tabId === tabId) checking.url = url;
  };
}

function listenToPopupAndChat(sesh: Sesh): void {
  onMessage('sesh:host-video', async ({ data, sender }) => {
    const tabId = data.tabId ?? sender.tab?.id;
    if (tabId === undefined) throw new WatchSeshError('E02');
    if ((await readSesh()).membership) throw new WatchSeshError('J03');
    const host = await loadHost();
    if (!host) throw new WatchSeshError('E01');
    const revision = hostRevision();
    const { player, windowId } = await requireWatchTab(tabId, sesh);
    if (hostRevision() !== revision) throw new WatchSeshError('E01');
    const owner = new URL('/owner', host.origin);
    owner.hash = new URLSearchParams({
      video: SERVICES[player.service].watchUrl(player.mediaId),
      pos: String(Math.max(0, player.pos)),
      playing: player.playing ? '1' : '0',
    }).toString();
    await browser.tabs.create({ url: owner.href, active: true, windowId, openerTabId: tabId });
  });
  onMessage('popup:join', async ({ data }) => {
    // A different site can be paired before a popup reloads or during a tab read.
    const revision = hostRevision();
    const host = await loadHost();
    const state = await readSesh();
    if (!host || host.origin !== data.origin || revision !== hostRevision())
      throw new WatchSeshError('E01');
    if (state.membership) throw new WatchSeshError('J03');
    if (data.name) await saveName(data.name);
    else await nameOrFriendly();
    // The popup's tab plays the sesh only when it is already on the sesh's
    // service; anything else someone had open there stays as it was.
    const activeTab = await browser.tabs.get(data.tabId).catch(() => {
      throw new WatchSeshError('E02');
    });
    if (revision !== hostRevision()) throw new WatchSeshError('E01');
    const here = servicePage(activeTab.url);
    await sesh.join(
      data.code,
      async (service, mediaId) => {
        if (here?.service.id !== service) return newTab();
        const answered = await watchPageAnswers(data.tabId);
        // A previous document can still answer while another page is loading.
        const current = await browser.tabs.get(data.tabId).catch(() => null);
        const page = destinationPage(current);
        if (!current || page?.service.id !== service) return newTab();
        // A watch URL can change without changing titles. For catalogs only the URL is known.
        if (current.pendingUrl || (here.mediaId ?? activeTab.url) !== (page.mediaId ?? current.url))
          return answered && page.mediaId === mediaId ? data.tabId : newTab();
        // A page loaded before WatchSesh was installed or updated can't sync until it reloads.
        if (!answered) {
          await browser.tabs.reload(data.tabId).catch(() => {
            throw new WatchSeshError('E04');
          });
        }
        return data.tabId;
      },
      data.password,
    );
    await chatOpenItem.setValue(true);
  });
  onMessage('sesh:open-chat', async () => {
    const { tabId } = await readSesh();
    if (tabId === null) throw new WatchSeshError('P03');
    await chatOpenItem.setValue(true);
    await bringForward(tabId);
  });
  onMessage('sesh:back-to-show', async ({ sender }) => {
    if (await fromSeshTab(sender.tab?.id)) await sesh.backToShow();
  });
  onMessage('popup:dismiss', ({ data }) =>
    updateSesh((state) =>
      data === 'ended' ? { ...state, ended: null } : { ...state, notice: null },
    ),
  );
  onMessage('sesh:profile', ({ data }) => sesh.profile(data));
  onMessage('sesh:chat', ({ data }) => sesh.chat(data));
  onMessage('sesh:control', ({ data }) => sesh.control(data));
  onMessage('sesh:continue', ({ data }) => sesh.continuePastAds(data));
  onMessage('sesh:password', ({ data }) => sesh.password(data.password));
  onMessage('sesh:remove', ({ data }) => sesh.remove(data.memberId));
  onMessage('sesh:leave', () => sesh.leave());
}

function listenToWebsite(sesh: Sesh): void {
  onMessage('site:command', async ({ data, sender }): Promise<SiteAnswer> => {
    try {
      const expected = hostRevision();
      const guard = () => {
        if (hostRevision() !== expected) throw new WatchSeshError('E01');
      };
      const host = await loadHost();
      guard();
      if (
        !host ||
        sender.id !== browser.runtime.id ||
        (sender.frameId ?? 0) !== 0 ||
        sender.tab?.id === undefined ||
        !sender.url ||
        new URL(sender.url).origin !== host.origin
      ) {
        throw new WatchSeshError('E01');
      }
      const command = siteCommandSchema.parse(data);
      if (command.do === 'join') await joinFromWebsite(command, sender.tab.id, sesh, guard);
      else if (command.do === 'leave') await sesh.leave(false, command.code);
      else if (command.do === 'remote') await sesh.remote(command.press, command.code);
      const result = await status();
      guard();
      return { ok: true, status: result };
    } catch (error) {
      return { ok: false, code: toUserError(error, 'S01').code };
    }
  });
}

async function status(): Promise<ExtensionStatus> {
  const state = await readSesh();
  return {
    version: browser.runtime.getManifest().version,
    roomControls: true,
    isHost: !!state.membership && state.room?.hostId === state.membership.memberId,
    link: state.link,
    code: state.membership?.code ?? null,
    notice: state.notice,
    name: await savedName.getValue(),
  };
}

type TabDestination = {
  status?: string | undefined;
  pendingUrl?: string | undefined;
  url?: string | undefined;
};

function destinationPage(tab: TabDestination | null) {
  // Firefox and Safari don't expose pendingUrl. While a tab is loading, its
  // last committed URL cannot establish which page it is navigating to.
  if (
    tab?.status === 'loading' &&
    !tab.pendingUrl &&
    !browser.runtime.getURL('/').startsWith('chrome-extension:')
  )
    return null;
  return servicePage(tab?.pendingUrl || tab?.url);
}

async function joinFromWebsite(
  command: Extract<SiteCommand, { do: 'join' }>,
  siteTabId: number,
  sesh: Sesh,
  guard: () => void,
): Promise<void> {
  const state = await readSesh();
  guard();
  if (state.membership?.code === command.code) {
    // A restarted browser can have a membership without a valid socket or
    // watch tab. Let its one rejoin settle before focusing or taking a tab.
    const { tabId: saved, room } = await sesh.restoredSeat(state.membership);
    guard();
    if (saved !== null && saved !== siteTabId) {
      const tab = await browser.tabs.get(saved).catch(() => null);
      guard();
      const page = destinationPage(tab);
      if (room && page?.service.id === room.service) {
        const onShow = page.mediaId === room.timeline.mediaId;
        // Let an in-flight navigation to another title finish in its own tab.
        if (onShow || !tab?.pendingUrl) {
          await bringForward(saved);
          guard();
          if (!onShow) await sesh.backToShow();
          return;
        }
      }
    }
    const tabId = command.tab === 'here' ? siteTabId : await newTab();
    await updateSesh((current) => {
      guard();
      if (!current.membership) throw new WatchSeshError(current.ended ?? 'J09');
      if (
        current.membership.code !== command.code ||
        current.membership.memberId !== state.membership?.memberId
      )
        throw new WatchSeshError('J03');
      if (current.tabId !== saved || current.link !== 'live') throw new WatchSeshError('N04');
      return { ...current, tabId };
    });
    guard();
    await sesh.backToShow();
    return;
  }
  if (state.membership) throw new WatchSeshError('J03');
  if (command.name) await saveName(command.name);
  else await nameOrFriendly();

  guard();
  // The invite's own tab can become the sesh's: once joined, the room steers
  // it to the show, so a wrong code leaves the visitor on the site to read why.
  await sesh.join(
    command.code,
    async (service, mediaId) => {
      if (command.tab === 'here') return siteTabId;
      // The owner page was opened from this video. Reuse it only if the
      // original tab still exists and still has the same movie or episode.
      const ownerTab = await browser.tabs.get(siteTabId).catch(() => null);
      const openerId = ownerTab?.openerTabId;
      if (openerId !== undefined) {
        const opener = await browser.tabs.get(openerId).catch(() => null);
        const page = destinationPage(opener);
        if (page?.service.id === service && page.mediaId === mediaId) {
          try {
            await bringForward(openerId);
            return openerId;
          } catch {
            /* The tab closed while it was being selected. */
          }
        }
      }
      return newTab();
    },
    command.password,
  );
  await chatOpenItem.setValue(true);
}

/**
 * A tab for a sesh that has just been joined; the room steers it to the show.
 * It opens only once the join worked, so a wrong code leaves no stray tab.
 */
async function newTab(): Promise<number> {
  const tab = await browser.tabs.create({ url: 'about:blank', active: true }).catch(() => {
    throw new WatchSeshError('P04');
  });
  if (tab.id === undefined) throw new WatchSeshError('P04');
  return tab.id;
}

/** The player state of a tab that is on a watch page with its player ready. */
async function requireWatchTab(tabId: number, sesh: Sesh) {
  const tab = await browser.tabs.get(tabId);
  const page = servicePage(tab.url);
  if (!page?.mediaId) throw new WatchSeshError('P01');
  const player = await sesh.tab.read(tabId);
  if (!player || player.service !== page.service.id || player.mediaId !== page.mediaId)
    throw new WatchSeshError('P02');
  return { player, windowId: tab.windowId };
}

async function bringForward(tabId: number): Promise<void> {
  const tab = await browser.tabs.update(tabId, { active: true });
  if (tab?.windowId !== undefined) await browser.windows.update(tab.windowId, { focused: true });
}
