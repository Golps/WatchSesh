import { defineContentScript } from 'wxt/utils/define-content-script';
import {
  gatewayUnavailable,
  isSeshCode,
  railwayHost,
  WAKE_DELAYS,
  BRIDGE_MARK,
  BRIDGE_SOURCES,
  siteCommandSchema,
  type SiteAnswer,
} from '@watchsesh/shared';
import type { ContentScriptContext } from 'wxt/utils/content-script-context';
import { loadHost, pairingItem } from '../storage/host';
import { sendMessage } from '../messaging';
import { watchRailwayDashboard } from '../utils/railway-dashboard';

// Hosted editions have a static bridge. Community editions register it only
// for an explicitly paired host. Match patterns can span ports, so compare origins too.
export default defineContentScript({
  registration: __SITE_ORIGIN__ ? 'manifest' : 'runtime',
  matches: __SITE_ORIGIN__ ? [`${__SITE_ORIGIN__}/*`] : [],
  runAt: 'document_start',
  async main(ctx) {
    const origin = __SITE_ORIGIN__ || (await loadHost())?.origin;
    if (!origin || window !== window.top || window.location.origin !== origin) return;
    if (!__SITE_ORIGIN__) {
      ctx.onInvalidated(
        pairingItem.watch((next) => {
          if (next?.origin !== origin) ctx.abort();
        }),
      );
      const ready = await sendMessage('site:command', { do: 'status' }).catch(() => null);
      if (!ready?.ok || ctx.isInvalid) return;
      recoverInvite(ctx);
      watchRailwayDashboard(ctx);
    }
    ctx.addEventListener(window, 'message', async (event: MessageEvent) => {
      if (event.source !== window || event.origin !== origin) return;
      const { source, id, command } = (event.data ?? {}) as Record<string, unknown>;
      if (source !== BRIDGE_SOURCES.site || typeof id !== 'string') return;
      const parsed = siteCommandSchema.safeParse(command);
      if (!parsed.success) return;
      let answer: SiteAnswer;
      try {
        answer = await sendMessage('site:command', parsed.data);
      } catch {
        answer = { ok: false, code: 'E04' };
      }
      window.postMessage({ source: BRIDGE_SOURCES.extension, id, answer }, window.origin);
    });
    markPage(ctx);
  },
});

/** Tells the site's scripts the extension is here, as soon as the page has a root. */
function markPage(ctx: ContentScriptContext): void {
  const mark = (): boolean => {
    const root = document.documentElement;
    if (!root) return false;
    root.setAttribute(BRIDGE_MARK, '');
    ctx.onInvalidated(() => root.removeAttribute(BRIDGE_MARK));
    return true;
  };
  if (mark()) return;
  const watch = new MutationObserver(() => {
    if (mark()) watch.disconnect();
  });
  watch.observe(document, { childList: true });
  ctx.onInvalidated(() => watch.disconnect());
}

/** A gateway can return an error instead of the site, before the page can retry.
 * Only an already-paired host can run this script. Save a count, never an invite. */
function recoverInvite(ctx: ContentScriptContext): void {
  if (
    !railwayHost(location.host) ||
    !/^\/join\/?$/.test(location.pathname) ||
    !isSeshCode(new URLSearchParams(location.hash.slice(1)).get('room') ?? '')
  )
    return;
  const nav = performance.getEntriesByType('navigation')[0] as
    | PerformanceNavigationTiming
    | undefined;
  const key = 'watchsesh:opening-retries';
  try {
    if (!nav || !gatewayUnavailable(nav.responseStatus)) {
      sessionStorage.removeItem(key);
      return;
    }
    const attempt = nav.type === 'reload' ? Number(sessionStorage.getItem(key) ?? 0) : 0;
    const delay = WAKE_DELAYS[attempt];
    if (delay === undefined) return;
    const original = location.href;
    let left = false;
    ctx.addEventListener(window, 'pagehide', () => {
      left = true;
    });
    ctx.setTimeout(() => {
      if (left || ctx.isInvalid || location.href !== original) return;
      try {
        sessionStorage.setItem(key, String(attempt + 1));
        location.reload();
      } catch {
        /* No storage means we cannot safely bound more reloads. */
      }
    }, delay);
  } catch {
    /* A denied sessionStorage should not interrupt ordinary pairing. */
  }
}
