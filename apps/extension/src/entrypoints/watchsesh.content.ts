import { defineContentScript } from 'wxt/utils/define-content-script';
import { BRIDGE_MARK, BRIDGE_SOURCES, siteCommandSchema, type SiteAnswer } from '@watchsesh/shared';
import type { ContentScriptContext } from 'wxt/utils/content-script-context';
import { loadHost, pairingItem } from '../storage/host';
import { sendMessage } from '../messaging';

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
