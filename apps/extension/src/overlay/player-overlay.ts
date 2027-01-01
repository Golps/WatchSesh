import type { ChatLayout } from './frame-messages';
import type { PlayerControlSlot } from './player-chat-button';

/** A page action outside the player can open chat or setup, nothing else. */
export type PageActionState = { ready: boolean; open(): void };

/**
 * What a streaming service tells the watch page. The chat frame, the in-player
 * chat button and their lifecycle are shared; a service names its elements.
 */
export type OverlayAdapter = {
  /** Page-level iframe host; the in-player button stays in the player. */
  host?(): Element | null;
  /** Resize the sidebar live; let the native page reflow once on release. */
  deferDockResize?: boolean;
  /** Where the chat button goes in the player's own controls, while they are on the page. */
  controlSlot(): PlayerControlSlot | null;
  /** Whether the chat button may show; by default once this video has played. */
  controlsReady?(): boolean;
  /** Suspend overlays while a native modal blocks the page. */
  obscured?(): boolean;
  observeObstructions?(refresh: () => void): () => void;
  /** Extra start/reopen actions outside the player (YouTube's beside Subscribe). */
  pageAction?(layout: ChatLayout, state: PageActionState): HTMLButtonElement | null;
  dispose?(): void;
  video(): HTMLVideoElement | null;
  available(): boolean;
  eligible(video: HTMLVideoElement): boolean;
  mediaKey(): string;
  layoutKey(): string;
  layoutTargets?(): Element[];
  dockWidth(viewportWidth: number, preferred: number | null): number | null;
  dock(width: number): void;
  undock(): void;
  /** Frame placement for the open panel and for the toast. */
  placement(
    layout: Extract<ChatLayout, { kind: 'panel' | 'toast' }>,
    dockWidth: number | null,
    preferred: number | null,
  ): Record<string, string>;
};
