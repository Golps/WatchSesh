import { browser } from 'wxt/browser';

/** The call frame owns its device controls. The sidebar handles layout and profiles. */
type Payload =
  | { type: 'size'; height: number }
  | { type: 'ended' }
  | { type: 'profile'; memberId: string };

export type CallFrameMessage = Payload & { source: 'watchsesh-call' };

export function postToSidebar(message: Payload): void {
  window.parent.postMessage({ source: 'watchsesh-call', ...message }, '*');
}

/** A saved membership never carries the one-use device choice from a join click. */
export function callFrameUrl(mode?: 'voice' | 'video'): string {
  const url = browser.runtime.getURL('/call.html');
  return mode ? `${url}#${mode}` : url;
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
  return null;
}
