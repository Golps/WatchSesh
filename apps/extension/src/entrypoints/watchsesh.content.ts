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

const BRIDGE_RETRY_MS = 250;

/** Retry a transient startup failure while the same document is still paired. */
async function openOnceMore<T>(
  ctx: ContentScriptContext,
  read: () => Promise<T | undefined>,
): Promise<T | undefined> {
  const first = await read().catch(() => undefined);
  if (first !== undefined || ctx.isInvalid) return first;
  await new Promise<void>((resolve) => setTimeout(resolve, BRIDGE_RETRY_MS));
  return ctx.isInvalid ? undefined : read().catch(() => undefined);
}

// The background registers this bridge only for an explicitly paired host. Match patterns can span ports, so compare origins too.
export default defineContentScript({
  registration: 'runtime',
  matches: [],
  runAt: 'document_start',
  async main(ctx) {
    const host = await openOnceMore(ctx, loadHost);
    const origin = host?.origin;
    if (!origin || ctx.isInvalid || window !== window.top || window.location.origin !== origin)
      return;
    ctx.onInvalidated(
      pairingItem.watch((next) => {
        if (next?.origin !== origin) ctx.abort();
      }),
    );
    const ready = await openOnceMore(ctx, async () => {
      const status = await sendMessage('site:command', { do: 'status' });
      return !status.ok && status.code === 'S01' ? undefined : status;
    });
    if (!ready?.ok || ctx.isInvalid) return;
    recoverInvite(ctx);
    watchRailwayDashboard(ctx);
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
