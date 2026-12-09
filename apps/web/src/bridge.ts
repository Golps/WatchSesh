import {
  BRIDGE_MARK,
  BRIDGE_SOURCES,
  WatchSeshError,
  type SiteAnswer,
  type SiteCommand,
} from '@watchsesh/shared';

/** Sends a command to the extension through its content script on this page. */
export function extensionCommand(command: SiteCommand, timeout = 10_000): Promise<SiteAnswer> {
  const id = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      window.removeEventListener('message', receive);
      reject(new WatchSeshError('E05'));
    }, timeout);
    function receive(event: MessageEvent): void {
      if (event.source !== window || event.origin !== window.origin) return;
      if (event.data?.source !== BRIDGE_SOURCES.extension || event.data.id !== id) return;
      clearTimeout(timer);
      window.removeEventListener('message', receive);
      resolve(event.data.answer as SiteAnswer);
    }
    window.addEventListener('message', receive);
    window.postMessage({ source: BRIDGE_SOURCES.site, id, command }, window.origin);
  });
}

/**
 * Whether the extension's bridge has finished checking its paired origin here.
 */
export function extensionPresent(): boolean {
  return document.documentElement.hasAttribute(BRIDGE_MARK);
}

/** A paired bridge can start after the website while browser storage is opening. */
export function onBridgeReady(callback: () => void): void {
  if (extensionPresent()) return;
  const observer = new MutationObserver(() => {
    if (!extensionPresent()) return;
    observer.disconnect();
    callback();
  });
  observer.observe(document.documentElement, { attributes: true, attributeFilter: [BRIDGE_MARK] });
}
