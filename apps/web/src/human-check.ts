// Cloudflare Turnstile gate for room creation. The widget stays hidden unless
// Cloudflare needs the visitor to interact, and each token is single-use, so
// every room creation asks for a fresh one.

import { WatchSeshError } from '@watchsesh/shared';

const SCRIPT_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

let ready: Promise<string> | null = null;
let widgetId: string | null | undefined;

/** Loads the Turnstile script and this deployment's sitekey once. */
function load(): Promise<string> {
  ready ??= Promise.all([
    new Promise<void>((resolve, reject) => {
      const script = document.createElement('script');
      script.src = SCRIPT_URL;
      script.async = true;
      script.addEventListener('load', () => resolve(), { once: true });
      script.addEventListener('error', () => reject(new WatchSeshError('J07')), { once: true });
      document.head.append(script);
    }),
    fetch('/api/config')
      .then((response) => response.json() as Promise<{ turnstileSiteKey: string }>)
      .then((config) => config.turnstileSiteKey),
  ]).then(([, siteKey]) => siteKey);
  ready.catch(() => {
    ready = null;
  });
  return ready;
}

/** Starts loading early so the check is quick when the visitor submits. */
export function preloadHumanCheck(): void {
  if (__COMMUNITY__) return;
  void load().catch(() => undefined);
}

/**
 * Resolves with a fresh Turnstile token, showing a checkbox only if needed;
 * `onInteractive` runs just before it shows one.
 */
export async function humanCheckToken(
  container: HTMLElement,
  onInteractive?: () => void,
): Promise<string> {
  if (__COMMUNITY__) {
    // Only the server can authorize a member. The marker selects the corresponding
    // creation flow and carries no authority on its own.
    const response = await fetch('/api/instance', {
      credentials: 'omit',
      redirect: 'error',
      mode: 'same-origin',
      cache: 'no-store',
      signal: AbortSignal.timeout(8000),
    });
    const instance = response.ok ? await response.json() : null;
    if (
      instance?.app !== 'WatchSesh' ||
      instance.protocol !== 1 ||
      instance.edition !== 'community' ||
      instance.admission !== 'invite-only'
    )
      throw new WatchSeshError('S02');
    return 'instance-member';
  }
  const sitekey = await load();
  if (widgetId) turnstile.remove(widgetId);
  return new Promise((resolve, reject) => {
    widgetId = turnstile.render(container, {
      sitekey,
      action: 'create-room',
      theme:
        document.documentElement.dataset['theme'] === 'dark'
          ? 'dark'
          : document.documentElement.dataset['theme'] === 'light'
            ? 'light'
            : 'auto',
      appearance: 'interaction-only',
      'before-interactive-callback': () => onInteractive?.(),
      callback: resolve,
      'error-callback': () => {
        reject(new WatchSeshError('J05'));
        return true;
      },
      'expired-callback': () => reject(new WatchSeshError('J06')),
    });
  });
}
