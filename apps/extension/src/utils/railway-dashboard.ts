import { gatewayUnavailable, railwayHost } from '@watchsesh/shared';
import type { ContentScriptContext } from 'wxt/utils/content-script-context';

// A stopped Railway service cannot serve its own dashboard. The extension can still
// help on an HTTP error page. A gateway error is never evidence of a billing limit.
export function watchRailwayDashboard(ctx: ContentScriptContext): void {
  if (!onDashboard()) return;
  function ready() {
    if (ctx.isInvalid || !onDashboard() || !document.body) return;
    const navigation = performance.getEntriesByType('navigation')[0] as
      | PerformanceNavigationTiming
      | undefined;
    if (unavailable(navigation?.responseStatus)) {
      const notice = document.createElement('aside');
      notice.setAttribute('role', 'status');
      notice.style.cssText =
        'box-sizing:border-box;max-width:32rem;margin:16px auto;padding:18px;border-radius:16px;background:#191b29;color:#fff4de;font:16px/1.45 system-ui;text-align:left';
      const title = document.createElement('strong');
      title.textContent = 'WatchSesh couldn’t open your dashboard.';
      notice.append(
        title,
        document.createElement('br'),
        'Your site may be waking up. Try reloading in a moment.',
        usageHelp(),
      );
      document.body.prepend(notice);
      ctx.onInvalidated(() => notice.remove());
      return;
    }

    // The released 1.5.0 dashboard reports several failures with the same text.
    // Watch only the two host forms. Never inspect fields or replay a request.
    for (const [form, status] of [
      ['owner-auth', 'owner-status'],
      ['room-form', 'form-error'],
    ] as const) {
      const target = document.getElementById(form);
      const error = document.getElementById(status);
      if (target && error) bindHelp(ctx, target, error);
    }
  }
  if (document.readyState === 'loading')
    ctx.addEventListener(document, 'DOMContentLoaded', ready, { once: true });
  else ready();
}

function unavailable(status: number | undefined): boolean {
  return status === 402 || status === 404 || (status !== undefined && gatewayUnavailable(status));
}

function bindHelp(ctx: ContentScriptContext, form: HTMLElement, error: HTMLElement): void {
  const endpoint = location.origin + '/api/admin/access';
  const help = usageHelp();
  let submitted = Infinity;
  let responses: PerformanceObserver | undefined;
  const reset = () => {
    responses?.disconnect();
    responses = undefined;
    help.remove();
  };
  ctx.addEventListener(
    form,
    'submit',
    () => {
      reset();
      submitted = performance.now();
    },
    { capture: true },
  );

  const update = () => {
    reset();
    if (!onDashboard() || !Number.isFinite(submitted)) return;
    if (error.textContent === 'Couldn’t reach this server. Check your connection and try again.') {
      error.after(help);
      return;
    }
    if (error.textContent !== 'Couldn’t complete that request. Try again.') return;

    // Fetch can return headers before the browser finishes reading the body.
    // Include buffered entries for the opposite order. Never retry a room POST.
    responses = new PerformanceObserver((list, observer) => {
      if (observer !== responses) return;
      const last = list.getEntriesByName(endpoint).at(-1) as PerformanceResourceTiming | undefined;
      if (last && last.startTime >= submitted) {
        observer.disconnect();
        if (onDashboard() && unavailable(last.responseStatus)) error.after(help);
      }
    });
    responses.observe({ type: 'resource', buffered: true });
  };
  const observer = new MutationObserver(update);
  observer.observe(error, { childList: true });
  ctx.onInvalidated(() => {
    observer.disconnect();
    reset();
  });
}

function onDashboard(): boolean {
  return (
    location.protocol === 'https:' &&
    railwayHost(location.host) &&
    /^\/owner\/?$/.test(location.pathname)
  );
}

function usageHelp(): HTMLElement {
  const help = document.createElement('p');
  help.className = 'help';
  const link = document.createElement('a');
  link.href = 'https://railway.com/workspace/usage';
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.style.cssText =
    'color:inherit;text-decoration:underline;text-underline-offset:3px;font-weight:700';
  link.textContent = 'Check Railway usage';
  help.append(
    'Still offline? ',
    link,
    ' for your workspace. On Free, sites pause at the limit until the next cycle.',
  );
  return help;
}
