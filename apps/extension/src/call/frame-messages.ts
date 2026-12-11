import { browser } from 'wxt/browser';

/**
 * The call frame reports layout, profile and camera state to its sidebar.
 * Camera commands require the exact parent window and extension origin, so
 * the streaming website cannot steer the call.
 */
type Payload =
  | { type: 'size'; height: number }
  | { type: 'ended' }
  | { type: 'media'; cameraOn: boolean }
  | { type: 'profile'; memberId: string };

export type CallFrameMessage = Payload & { source: 'watchsesh-call' };

export function postToSidebar(message: Payload): void {
  window.parent.postMessage({ source: 'watchsesh-call', ...message }, '*');
}

// A freshly accepted call is local to this sidebar document. A restored
// sidebar still joins the same call, but cannot reuse the saved device choice.
let pending: 'voice' | 'video' | null = null;

export function rememberCallStart(mode: typeof pending): void {
  pending = mode;
}

export function callFrameUrl(withVideo: boolean): string {
  const url = browser.runtime.getURL('/call.html');
  const mode = pending;
  pending = null;
  if (!mode) return url;
  return url + (withVideo && mode === 'video' ? '#video' : '#voice');
}

/** Only a same-origin parent can start a call with live devices. */
export function readCallStart(frame: Window) {
  const choice = frame.frameElement ? frame.location.hash : '';
  return { withVideo: choice === '#video', startMuted: choice !== '#voice' && choice !== '#video' };
}

/** Consume the choice before requesting devices so a reload cannot replay it. */
export function takeCallStart(frame: Window) {
  const choice = readCallStart(frame);
  if (frame.location.hash) frame.history.replaceState(null, '', frame.location.pathname);
  return choice;
}

/** Reads a message from the given call frame, ignoring everything else on the page. */
export function readCallFrameMessage(
  event: MessageEvent,
  frame: HTMLIFrameElement | null,
): CallFrameMessage | null {
  if (!frame || event.source !== frame.contentWindow) return null;
  const data: unknown = event.data;
  if (
    typeof data !== 'object' ||
    data === null ||
    (data as { source?: unknown }).source !== 'watchsesh-call'
  ) {
    return null;
  }
  const payload = data as Partial<CallFrameMessage>;
  if (payload.type === 'ended') return payload as CallFrameMessage;
  if (
    payload.type === 'size' &&
    typeof payload.height === 'number' &&
    Number.isFinite(payload.height) &&
    payload.height >= 0
  )
    return payload as CallFrameMessage;
  if (
    payload.type === 'profile' &&
    typeof payload.memberId === 'string' &&
    payload.memberId.length > 0 &&
    payload.memberId.length <= 128
  )
    return payload as CallFrameMessage;
  if (payload.type === 'media' && typeof payload.cameraOn === 'boolean')
    return payload as CallFrameMessage;
  return null;
}

/** Only the same-origin extension sidebar may control the call frame. */
export function readSidebarCommand(
  event: MessageEvent,
  parent: MessageEventSource,
  origin: string,
): 'camera' | null {
  if (event.source !== parent || event.origin !== origin) return null;
  const data: unknown = event.data;
  return data !== null &&
    typeof data === 'object' &&
    (data as { source?: unknown }).source === 'watchsesh-sidebar' &&
    (data as { type?: unknown }).type === 'camera'
    ? 'camera'
    : null;
}
