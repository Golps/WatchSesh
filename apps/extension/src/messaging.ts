import { defineExtensionMessaging } from '@webext-core/messaging';
import type {
  ArgsOf,
  Control,
  ServiceId,
  SiteAnswer,
  SiteCommand,
  StreamStop,
  Timeline,
  Wait,
} from '@watchsesh/shared';

/** What a watch page's player shows right now. */
export type PlayerState = {
  readonly service: ServiceId;
  readonly mediaId: string;
  readonly title: string;
  readonly pos: number;
  readonly playing: boolean;
};

/** What the sesh's tab should play, and how it may respond to its viewer. */
export type Follow = {
  readonly line: Timeline;
  /** Add to `Date.now()` for room time. */
  readonly offset: number;
  /** False in a host-only sesh for everyone but the host. */
  readonly mayControl: boolean;
  /** Nobody else is watching, so the room follows this player. */
  readonly alone: boolean;
};

interface Messages {
  'host:pair'(request: { url: string; tabId: number }): void;
  // The website, through its content script.
  'site:command'(command: SiteCommand): SiteAnswer;

  // The watch page tells the background.
  'page:tab-id'(): number | null;
  'page:loaded'(): void;
  /** The sesh's tab is still playing; wakes a background the browser suspended. */
  'page:alive'(): void;
  'player:intent'(intent: ArgsOf<'intent'>): void;
  /** The player is ready on media the room isn't playing. */
  'player:arrived'(state: PlayerState): void;
  'player:wait'(wait: Wait | null): void;
  /** Paused at the start point of the cued change `seq`, ready to play. */
  'player:ready'(seq: number): void;
  'player:stopped'(reason: StreamStop): void;

  // The background tells the watch page.
  'sync:follow'(follow: Follow): void;
  'sync:stop'(): void;
  'sync:read'(): PlayerState | null;
  /** Prefer the service's SPA navigation so its existing call frame survives. */
  'sync:navigate'(request: { service: ServiceId; mediaId: string }): Promise<boolean>;

  // The popup and the chat.
  /**
   * Starts a sesh for what a watch tab plays: the popup names the tab, the
   * chat frame's Watch together means its own. `proof` is the browser check.
   */
  'sesh:start'(request: {
    tabId: number | null;
    proof: string;
    name?: string;
    password?: string;
  }): void;
  'popup:join'(request: { code: string; name?: string; password?: string; tabId: number }): void;
  'sesh:open-chat'(): void;
  /** From the chat on a page other than the show: steer the tab back to it. */
  'sesh:back-to-show'(): void;
  /** The person closed a popup notice; it stays closed. */
  'popup:dismiss'(which: 'ended' | 'notice'): void;
  'sesh:chat'(message: { text: string; replyTo?: string }): void;
  'sesh:profile'(profile: ArgsOf<'profile'>): void;
  'sesh:control'(control: Control): void;
  'sesh:password'(request: { password: string | null }): void;
  'sesh:remove'(request: { memberId: string }): void;
  'sesh:leave'(): void;
}

export const { onMessage, sendMessage } = defineExtensionMessaging<Messages>();
