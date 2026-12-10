/**
 * The chat runs as an extension page in a frame on the watch page, so the
 * page's own scripts never see a key or click meant for the chat (Netflix
 * reads both for its player shortcuts). The frame says what it shows; the
 * watch page places the frame and tells it how it is placed. The parent can request that chat opens, but cannot send playback, room or call
 * commands. Look-alike page messages can only affect presentation on that page.
 */

/** Space kept around the toast, hint and way back inside the frame for their shadow (matches --frame-padding). */
export const FRAME_PADDING = 16;

export type ChatLayout = (
  | { kind: 'hidden' }
  // closing: the panel is on its way out; the page fades the frame, then the
  // chat button in the player takes over.
  | { kind: 'panel'; closing: boolean; minWidth?: number }
  // Chat is hidden: the page shows the chat button in the player's controls.
  | { kind: 'launcher'; unread?: number }
  | { kind: 'toast'; width: number; height: number }
  // Off the watch page in a sesh: a way back to the show, placed by the page itself.
  | { kind: 'away'; width: number; height: number; unread?: number }
  // The browser won't start the video until the viewer clicks it: a hint over
  // the video that lets clicks through to it.
  | { kind: 'hint'; width: number; height: number }
  // Not in a sesh: the page shows the chat button that starts one.
  | { kind: 'start' }
) & {
  /** A voice or video call runs in the frame, so reloading it would end the call. */
  calling?: boolean;
  incomingCall?: boolean;
};

export interface PagePlacement {
  /** This tab is the one the sesh plays in; the chat shows only there. */
  controlled: boolean;
  /** UI-only request from a native page control; never a playback command. */
  revealChat?: boolean;
  /** UI-only request to reveal setup, never create or join a room. */
  revealStart?: boolean;
  /** The panel is a full-height sidebar beside the narrowed player. */
  docked: boolean;
  /** Netflix's player is on the page, so a sesh can start from here. */
  watchPage: boolean;
  /** The room plays, but the browser won't start this video until the viewer clicks it. */
  playRefused: boolean;
  /** The content clock is still ambiguous after a YouTube transition. */
  reloadHint?: boolean;
  /** This tab’s own video volume; never a room playback command. */
  movieVolume?: number;
}

type FrameMessage = { source: 'watchsesh-chat'; layout: ChatLayout };
type PageMessage = { source: 'watchsesh-page' } & PagePlacement;

/** From the frame: what it shows now. */
export function postLayout(layout: ChatLayout): void {
  const message: FrameMessage = { source: 'watchsesh-chat', layout };
  window.parent.postMessage(message, '*');
}

/** On the watch page: a layout from the given chat frame, ignoring everything else. */
export function readLayout(event: MessageEvent, frame: HTMLIFrameElement): ChatLayout | null {
  if (event.source !== frame.contentWindow || !hasSource(event.data, 'watchsesh-chat')) return null;
  return (event.data as FrameMessage).layout;
}

/** From the watch page: how the frame is placed. */
export function postPlacement(frame: HTMLIFrameElement, placement: PagePlacement): void {
  const message: PageMessage = { source: 'watchsesh-page', ...placement };
  // Safari masks the extension iframe's src to a webkit-masked-url. Parsing that
  // URL produces the invalid target origin "null" and throws before chat
  // receives its placement. Target this specific WindowProxy instead; the
  // message contains only UI flags and the receiver checks window.parent.
  frame.contentWindow?.postMessage(message, '*');
}

/** In the frame: the placement the watch page sent. */
export function readPageMessage(event: MessageEvent): PagePlacement | null {
  if (event.source !== window.parent || !hasSource(event.data, 'watchsesh-page')) return null;
  const { controlled, docked, watchPage, playRefused, revealChat, revealStart, movieVolume } =
    event.data as PageMessage;
  return {
    controlled: controlled === true,
    ...(typeof movieVolume === 'number' && Number.isFinite(movieVolume)
      ? { movieVolume: Math.max(0, Math.min(1, movieVolume)) }
      : {}),
    ...(revealChat === true ? { revealChat: true } : {}),
    ...(revealStart === true ? { revealStart: true } : {}),
    docked: docked === true,
    watchPage: watchPage === true,
    playRefused: playRefused === true,
    ...((event.data as PageMessage).reloadHint === true ? { reloadHint: true } : {}),
  };
}

function hasSource(data: unknown, source: string): boolean {
  return (
    typeof data === 'object' && data !== null && (data as { source?: unknown }).source === source
  );
}

export type OverlayGesture = {
  kind: 'resize';
  dx: number;
  dy: number;
  done: boolean;
  pointer?: boolean;
  start?: boolean;
};
export function postGesture(gesture: OverlayGesture): void {
  window.parent.postMessage({ source: 'watchsesh-gesture', ...gesture }, '*');
}
export function readGesture(event: MessageEvent, frame: HTMLIFrameElement): OverlayGesture | null {
  if (event.source !== frame.contentWindow || !hasSource(event.data, 'watchsesh-gesture'))
    return null;
  const { kind, dx, dy, done, pointer, start } = event.data as OverlayGesture;
  if (
    kind !== 'resize' ||
    !Number.isFinite(dx) ||
    !Number.isFinite(dy) ||
    Math.abs(dx) > 10000 ||
    Math.abs(dy) > 10000 ||
    typeof done !== 'boolean'
  )
    return null;
  if (
    (pointer !== undefined && typeof pointer !== 'boolean') ||
    (start !== undefined && typeof start !== 'boolean')
  )
    return null;
  return {
    kind,
    dx,
    dy,
    done,
    ...(pointer ? { pointer: true } : {}),
    ...(start ? { start: true } : {}),
  };
}

/** Only the existing extension frame may change local player audio. */
export function readMediaUi(event: MessageEvent, frame: HTMLIFrameElement): number | null {
  if (event.source !== frame.contentWindow || !hasSource(event.data, 'watchsesh-media-ui'))
    return null;
  const volume = (event.data as { volume?: unknown }).volume;
  return typeof volume === 'number' && Number.isFinite(volume) && volume >= 0 && volume <= 1
    ? volume
    : null;
}
