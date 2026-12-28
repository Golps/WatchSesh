import { browser, type Browser } from 'wxt/browser';
import { SERVICES, servicePage, WatchSeshError, type RoomView } from '@watchsesh/shared';
import { sendMessage, type Follow, type PlayerState } from '../messaging';
import { hostOrigin } from '../storage/host';
import { readSesh, updateSesh, withNotice, withoutNotice } from './state';

type TitleChoice = { mediaId: string; status: 'offered' | 'interrupted' | 'restore' };

// After steering the tab to new media, the old page can still report what it
// had loaded; that isn't the viewer choosing something else.
const NAVIGATION_GRACE = 15_000;

// A browser can put a hidden tab to sleep. Its page gets messages once it wakes,
// and neither the sesh nor leaving it can wait for that. An awake page answers in
// milliseconds, or within 1.5 seconds when it opens another video itself.
const ANSWER_WITHIN = 3_000;

/** What a tab answers, or `otherwise` when it can't. */
function answer<T>(sent: Promise<T>, otherwise: T): Promise<T> {
  return new Promise((resolve) => {
    const asleep = setTimeout(() => resolve(otherwise), ANSWER_WITHIN);
    void sent.then(resolve, () => resolve(otherwise)).finally(() => clearTimeout(asleep));
  });
}

/** Even a null player state means the watch page answered the popup or join probe. */
export function watchPageAnswers(tabId: number): Promise<boolean> {
  return answer(
    sendMessage('sync:read', undefined, { tabId }).then(() => true),
    false,
  );
}

/**
 * The tab a sesh plays in. It follows the tab through reloads, episode
 * changes and the browser swapping in a new tab id (Safari does this with
 * preloaded pages), steers it to what the room is playing when the room
 * changes media, and hands it the room's timeline to follow.
 */
export class WatchTab {
  /** The room media this tab was last steered to. */
  #steeredTo: string | null = null;
  #choice: TitleChoice | null = null;
  #resumeControlSeq: number | null = null;
  #claimedTab: number | undefined;
  #generation = 0;
  #session = 0;
  #route: { tabId: number; mediaId: string; result: Promise<boolean> } | null = null;
  #seen: { code: string; rev: number } | null = null;
  #delivery: Promise<unknown> = Promise.resolve();
  #navigating: { to: string; since: number } | null = null;
  readonly #pendingNavigation = new Map<number, { replacement: boolean }>();

  constructor(
    private readonly closed: () => void,
    private readonly loaded: (tabId: number) => Promise<void>,
    private readonly away: () => void,
  ) {}

  listen(onNavigate?: (tabId: number, url: string) => void): void {
    browser.tabs.onRemoved.addListener((tabId) => void this.#removed(tabId));
    browser.tabs.onReplaced.addListener((added, removed) => void this.#replaced(added, removed));
    browser.tabs.onUpdated.addListener((tabId, change) => {
      if (change.url) {
        onNavigate?.(tabId, change.url);
        void this.#navigated(tabId, change.url);
      }
      if (change.status === 'complete') void this.loaded(tabId);
    });
  }

  /** Forgets the room's media, e.g. for a new sesh. */
  reset(): void {
    this.#generation++;
    this.#session++;
    this.#pendingNavigation.clear();
    this.#claimedTab = undefined;
    this.#route = null;
    this.#seen = null;
    this.#resumeControlSeq = null;
    this.#choice = null;
    this.#steeredTo = null;
    this.#navigating = null;
  }

  /**
   * Makes the tab play what the room plays. `openOnly` only starts loading the
   * room's media when the tab isn't on it, and hands over no timeline.
   * Only an explicit join or Go back can claim a tab outside the service.
   */
  async follow(
    room: RoomView,
    follow: Follow,
    openOnly = false,
    claimedTab?: number,
  ): Promise<void> {
    if (this.#seen?.code === room.code && room.rev < this.#seen.rev) return;
    this.#seen = { code: room.code, rev: room.rev };
    const generation = ++this.#generation;
    // A page-complete event can supersede the join while the browser looks
    // up the tab. Only the latest follow may consume this one-time handoff.
    if (claimedTab !== undefined) this.#claimedTab = claimedTab;
    const mediaId = room.timeline.mediaId;
    // Wait for the rejoin snapshot before correcting an interrupted choice.
    // A page-complete event can supersede this follow while the tab settles.
    if (mediaId === this.#choice?.mediaId || mediaId !== this.#steeredTo) this.#choice = null;
    if (openOnly && this.#choice?.status === 'interrupted') this.#choice.status = 'restore';
    if (
      this.#resumeControlSeq !== null &&
      (!follow.alone || !follow.mayControl || this.#resumeControlSeq !== (room.controlSeq ?? 0))
    ) {
      this.#resumeControlSeq = null;
      if (this.#choice) this.#choice.status = 'restore';
    }
    if (this.#route?.mediaId !== mediaId) this.#route = null;
    const tabId = await this.find(room, generation);
    if (generation !== this.#generation) return;
    if (tabId === null) {
      this.#claimedTab = undefined;
      this.away();
      return;
    }
    // A replacement can report page-ready before its address is known.
    // The latest navigation will deliver the current timeline after checking it.
    if (this.#pendingNavigation.get(tabId)?.replacement) return;
    const restore = this.#choice?.status === 'restore' ? this.#choice : null;
    if (mediaId !== this.#steeredTo || restore) {
      const tab = await browser.tabs.get(tabId).catch(() => null);
      if (generation !== this.#generation) return;
      const url = tab?.pendingUrl || tab?.url;
      const page = servicePage(url);
      if (restore && !this.#stillOnChoice(tab, room, restore)) {
        this.#route = null;
        this.#navigating = null;
        if (this.#choice === restore && (tab?.pendingUrl || tab?.status !== 'loading'))
          this.#choice = null;
        if (page?.service.id !== room.service || page.mediaId !== mediaId) return;
      }
      // An invite tab can change sites while the room is admitting this viewer.
      const claimed =
        this.#claimedTab === tabId &&
        // A browser may report no address for the blank tab it just opened.
        (!url || url === 'about:blank' || url?.startsWith(hostOrigin() + '/'));
      this.#claimedTab = undefined;
      if (page?.service.id !== room.service && !claimed) {
        await this.#navigated(tabId, url ?? '');
        return;
      }
      if (page?.service.id !== room.service || page.mediaId !== mediaId) {
        if (!restore) this.#steeredTo = null;
        this.#navigating = { to: mediaId, since: Date.now() };
        let routed = false;
        if (room.service === 'youtube' && page?.service.id === 'youtube') {
          // A newer timeline for this video must await the same SPA navigation.
          // Only its latest caller may deliver the timeline or fall back to a page load.
          if (this.#route?.tabId !== tabId) {
            const sent = sendMessage(
              'sync:navigate',
              { service: room.service, mediaId },
              { tabId },
            );
            this.#route = { tabId, mediaId, result: answer(sent.then(Boolean), false) };
          }
          routed = await this.#route.result;
          if (generation !== this.#generation) return;
          if (!routed) {
            // The viewer may have left YouTube while the native router was answering.
            const current = await browser.tabs.get(tabId).catch(() => null);
            if (generation !== this.#generation) return;
            if (
              restore
                ? !this.#stillOnChoice(current, room, restore)
                : servicePage(current?.pendingUrl || current?.url)?.service.id !== room.service
            ) {
              if (restore === this.#choice) this.#choice = null;
              this.#route = null;
              this.#navigating = null;
              return;
            }
          }
        }
        if (restore === this.#choice) this.#choice = null;
        if (!routed) {
          this.#route = null;
          this.#steeredTo = mediaId;
          try {
            await browser.tabs.update(tabId, { url: SERVICES[room.service].watchUrl(mediaId) });
          } catch {
            if (generation === this.#generation) {
              // A retry must still verify the original page before replacing it.
              if (restore) this.#choice ??= restore;
              else this.#steeredTo = null;
              this.#navigating = null;
            }
            throw new WatchSeshError('P04');
          }
          return;
        }
      }
      this.#route = null;
      this.#steeredTo = mediaId;
    } else this.#claimedTab = undefined;
    if (openOnly) return;
    await this.#deliver(async () => {
      if (generation !== this.#generation) return;
      if (this.#resumeControlSeq !== null) {
        follow = { ...follow, resumeControlSeq: this.#resumeControlSeq };
        this.#resumeControlSeq = null;
        this.#choice = null;
      }
      await answer(sendMessage('sync:follow', follow, { tabId }), undefined);
    });
  }

  /**
   * The tab's player is ready on media the room isn't playing. True when the
   * viewer chose it (so the room should switch); false when it's a page left
   * over from steering, which is ignored.
   */
  chose(state: PlayerState): boolean {
    // The page will check its current episode against the admitted snapshot.
    if (this.#resumeControlSeq !== null) return false;
    const steering = this.#navigating;
    if (
      steering &&
      state.mediaId !== steering.to &&
      Date.now() - steering.since < NAVIGATION_GRACE
    ) {
      return false;
    }
    this.#navigating = null;
    // A second page-ready event during admission must not replay an
    // offline switch. A fresh live choice may still be awaiting a reply.
    if (this.#choice?.mediaId === state.mediaId && this.#choice.status !== 'offered') return false;
    this.#choice = { mediaId: state.mediaId, status: 'offered' };
    return true;
  }

  /** Remember only choices made before the socket regained its seat. */
  rejoined(recovery?: RoomView): void {
    this.#resumeControlSeq = recovery ? (recovery.controlSeq ?? 0) : null;
    if (recovery) this.confirmedTitle(recovery);
    else if (this.#choice) this.#choice.status = 'interrupted';
  }

  /** Acknowledging local playback must not navigate a newer page back to it. */
  confirmedTitle(room: RoomView): void {
    if (this.#seen?.code === room.code && room.rev < this.#seen.rev) return;
    // A page load can still read the previous episode during chat restoration.
    this.#generation++;
    this.#seen = { code: room.code, rev: room.rev };
    this.#steeredTo = room.timeline.mediaId;
    if (this.#choice?.mediaId === this.#steeredTo) this.#choice = null;
  }

  /** Restore only the rejected page. Browsing away retires the choice. */
  retryDeclined(mediaId: string): boolean {
    if (this.#choice?.mediaId !== mediaId) return false;
    this.#choice.status = 'restore';
    return true;
  }

  #stillOnChoice(tab: Browser.tabs.Tab | null, room: RoomView, choice: TitleChoice): boolean {
    if (!tab || tab.pendingUrl || tab.status === 'loading' || this.#choice !== choice) return false;
    const page = servicePage(tab.url);
    return page?.service.id === room.service && page.mediaId === choice.mediaId;
  }

  /** Sends the tab back to the room's media, e.g. in a host-only sesh. */
  steerBack(room: RoomView, follow: Follow, claimedTab?: number): Promise<void> {
    this.#steeredTo = null;
    return this.follow(room, follow, false, claimedTab);
  }

  async stop(tabId: number | null): Promise<void> {
    this.reset();
    // Finish a message already in flight before stopping; queued follows were
    // invalidated by reset, so none can reach the page after this stop.
    await this.#deliver(async () => {
      if (tabId !== null) await answer(sendMessage('sync:stop', undefined, { tabId }), undefined);
    });
  }

  /** What a tab's player shows, or null when it can't tell. */
  read(tabId: number, expectedMedia?: string): Promise<PlayerState | null> {
    const result = answer(sendMessage('sync:read', undefined, { tabId }), null);
    if (!expectedMedia) return result;
    return result.then(async (player) => {
      if (!player || player.mediaId !== expectedMedia) return null;
      const tab = await browser.tabs.get(tabId).catch(() => null);
      if (!tab || tab.pendingUrl) return null;
      const page = servicePage(tab.url);
      return page?.service.id === player.service && page.mediaId === expectedMedia ? player : null;
    });
  }

  /**
   * The sesh's tab id, re-found when it stopped working without the browser
   * saying so. Only a unique tab already opening the room's title is safe to
   * recover automatically.
   */
  async find(room: RoomView, generation = this.#generation): Promise<number | null> {
    const { tabId } = await readSesh();
    if (tabId !== null && (await browser.tabs.get(tabId).catch(() => null))) return tabId;
    const tabs = await browser.tabs.query({ url: [...SERVICES[room.service].pages] });
    const matchesTitle = (tab: { url?: string | undefined; pendingUrl?: string | undefined }) => {
      const page = servicePage(tab.pendingUrl || tab.url);
      return page?.service.id === room.service && page.mediaId === room.timeline.mediaId;
    };
    const matches = tabs.filter(matchesTitle);
    const only = matches.length === 1 ? matches[0]?.id : undefined;
    if (only === undefined || generation !== this.#generation) return null;

    // The candidate can change pages since the query was taken.
    const candidate = await browser.tabs.get(only).catch(() => null);
    if (!candidate || !matchesTitle(candidate) || generation !== this.#generation) return null;
    let adopted = false;
    await updateSesh((state) => {
      if (
        generation !== this.#generation ||
        state.tabId !== tabId ||
        state.room?.code !== room.code ||
        state.room.timeline.mediaId !== room.timeline.mediaId
      )
        return state;
      adopted = true;
      return { ...state, tabId: only };
    });
    if (generation !== this.#generation) return null;
    if (!adopted) {
      // Another operation already owns tab selection. This follow cannot report the tab missing.
      this.#generation++;
      return null;
    }
    // Recovery found a tab already on the title. Never navigate it as part of claiming it.
    this.#choice = null;
    this.#steeredTo = room.timeline.mediaId;
    return only;
  }

  async #navigated(tabId: number, url?: string): Promise<void> {
    const session = this.#session;
    // A URL-only update can supersede the lookup without another load event.
    const event = {
      replacement: url === undefined || !!this.#pendingNavigation.get(tabId)?.replacement,
    };
    this.#pendingNavigation.set(tabId, event);
    const current = () => session === this.#session && this.#pendingNavigation.get(tabId) === event;
    try {
      // A preloaded page can finish navigating before it replaces our tab.
      // Read its address under the same guard as a normal URL change.
      if (url === undefined) {
        const tab = await browser.tabs.get(tabId).catch(() => null);
        if (!current()) return;
        if (!tab) {
          // Let follow retry or recover a missing tab without trusting the old URL.
          this.#steeredTo = null;
          return this.loaded(tabId);
        }
        // A pending departure can still be cancelled. The committed page
        // receives messages until the browser reports another URL.
        url = tab.url || tab.pendingUrl;
      }
      const state = await readSesh();
      // An older departure can finish reading after this tab has come back.
      if (!current() || tabId !== state.tabId || !state.room) return;
      const page = servicePage(url);
      if (page?.mediaId && page.mediaId === this.#navigating?.to) this.#navigating = null;
      // Off the service entirely, the sesh can't play here until they come back;
      // once they do, the notice has done its job.
      const away = page?.service.id !== state.room.service;
      if (this.#choice && (away || page?.mediaId !== this.#choice.mediaId)) {
        if (this.#choice.status === 'restore') {
          this.#navigating = null;
          this.#route = null;
        }
        this.#choice = null;
      }
      if (away) {
        // The departing content script cannot report that its ad or stall ended.
        this.#steeredTo = null;
        this.away();
        if (state.notice === 'P05') return;
      }
      await updateSesh((now) => {
        if (!current() || now.tabId !== tabId) return now;
        return away ? withNotice(now, 'P05') : withoutNotice(now, 'P05');
      });
      if (!away && event.replacement && current()) {
        if (page.mediaId === state.room.timeline.mediaId) this.#steeredTo = page.mediaId;
        return this.loaded(tabId);
      }
    } finally {
      if (this.#pendingNavigation.get(tabId) === event) this.#pendingNavigation.delete(tabId);
    }
  }

  async #replaced(added: number, removed: number): Promise<void> {
    const session = this.#session;
    let adopted = false;
    await updateSesh((state) => {
      if (session !== this.#session || state.tabId !== removed) return state;
      adopted = true;
      return { ...state, tabId: added };
    });
    if (!adopted || session !== this.#session) return;
    // A pending follow may still be looking up the retired tab.
    this.#generation++;
    this.#choice = null;
    await this.#navigated(added);
  }

  #deliver(work: () => Promise<void>): Promise<void> {
    const next = this.#delivery.then(work, work);
    this.#delivery = next.catch(() => undefined);
    return next;
  }

  async #removed(tabId: number): Promise<void> {
    const session = this.#session;
    if ((await readSesh()).tabId !== tabId || session !== this.#session) return;
    this.reset();
    this.closed();
  }
}
