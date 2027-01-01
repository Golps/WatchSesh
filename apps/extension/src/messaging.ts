import { defineExtensionMessaging } from '@webext-core/messaging';
import type {
  ArgsOf,
  Control,
  PlaybackSource,
  ServiceId,
  SiteAnswer,
  SiteCommand,
  StreamStop,
  Timeline,
  Wait,
} from '@watchsesh/shared';
import type { PlayerIntent } from './player/player-sync';

/** What a watch page's player shows right now. */
export type PlayerState = {
  readonly service: ServiceId;
  readonly mediaId: string;
  readonly title: string;
  readonly pos: number;
  readonly playing: boolean;
};

/** The page identity sampled with a wait, including a clear from the catalog. */
export type PlayerWait = {
  readonly service: ServiceId;
  readonly mediaId: string | null;
  readonly wait: Wait | null;
};

/** A pending title change can be canceled without a browser event. */
export type WaitReply = void | 'navigating';

/** What the sesh's tab should play, and how it may respond to its viewer. */
export type Follow = {
  /** Media IDs can overlap across services. Older backgrounds omit the service. */
  readonly service?: ServiceId;
  readonly line: Timeline;
  /**
   * A press or seek whose receipt will never come: it was discarded while
   * offline, or a later change has already replaced the line that carried it.
   */
  readonly declinedPressId?: string;
  /** Only the first follow after the host authorizes solo episode recovery. */
  readonly resumeControlSeq?: number;
  readonly source?: PlaybackSource | undefined;
  /** Add to `Date.now()` for room time. */
  readonly offset: number;
  /** False in a host-only sesh for everyone but the host. */
  readonly mayControl: boolean;
  /** Nobody else is watching, so the room follows this player. */
  readonly alone: boolean;
};

// A queued chat draft belongs to the room and seat that composed it.
export type ChatSubmission = {
  code: string;
  memberId: string;
  text: string;
  replyTo?: string;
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
  'player:intent'(intent: PlayerIntent): void;
  /** The player is ready on media the room isn't playing. */
  'player:arrived'(
    state: PlayerState & Pick<ArgsOf<'intent'>, 'source' | 'replaySeq' | 'replayControlSeq'>,
  ): void;
  'player:wait'(report: PlayerWait): WaitReply;
  /** Paused at the start point of the cued change `seq`, ready to play. */
  'player:ready'(seq: number): void;
  'player:stopped'(reason: StreamStop): void;

  // The background tells the watch page.
  'sync:follow'(follow: Follow): void;
  'sync:stop'(): void;
  'sync:read'(): PlayerState | null;
  /** Prefer the service's SPA navigation to preserve the current chat frame. */
  'sync:navigate'(request: { service: ServiceId; mediaId: string }): Promise<boolean>;

  // The popup and the chat.
  /** Opens the paired owner's website with the video and current playback position. */
  'sesh:host-video'(request: { tabId: number | null }): void;
  'popup:join'(request: {
    origin: string;
    code: string;
    name?: string;
    password?: string;
    tabId: number;
  }): void;
  'sesh:open-chat'(): void;
  /** From the chat on a page other than the show: steer the tab back to it. */
  'sesh:back-to-show'(): void;
  /** The person closed a popup notice; it stays closed. */
  'popup:dismiss'(which: 'ended' | 'notice'): void;
  'sesh:chat'(message: ChatSubmission): void;
  'sesh:profile'(profile: ArgsOf<'profile'>): void;
  'sesh:control'(control: Control): void;
  /** Play on without the viewers whose ads hold the change `seq`. */
  'sesh:continue'(seq: number): void;
  'sesh:password'(request: { password: string | null }): void;
  'sesh:remove'(request: { memberId: string }): void;
  'sesh:leave'(): void;
}

export const { onMessage, sendMessage } = defineExtensionMessaging<Messages>();
