import {
  ACCESS_HEADER,
  accessStatusSchema,
  testerPassSchema,
  WatchSeshError,
} from '@watchsesh/shared';
import { addReveal } from './reveal';

const KEY = 'watchsesh:tester-pass';
let syncExtension: ((pass: string) => Promise<unknown>) | undefined;
let pending: Promise<boolean> | null = null;

export function readTesterPass(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

async function check(pass: string | null, submit = false) {
  let response: Response;
  try {
    response = await fetch('/api/access', {
      method: submit ? 'POST' : 'GET',
      headers: pass
        ? { ...(submit ? { 'Content-Type': 'application/json' } : {}), [ACCESS_HEADER]: pass }
        : {},
      ...(submit ? { body: JSON.stringify({ pass }) } : {}),
      cache: 'no-store',
      mode: 'same-origin',
      redirect: 'error',
      signal: AbortSignal.timeout(8_000),
    });
  } catch {
    throw new WatchSeshError('N01');
  }
  if (response.status === 429) throw new WatchSeshError('N03');
  if (response.status === 401) throw new WatchSeshError('J18');
  if (response.status === 503) throw new WatchSeshError('J19');
  if (!response.ok) throw new WatchSeshError('S02');
  const parsed = accessStatusSchema.safeParse(await response.json().catch(() => null));
  if (!parsed.success) throw new WatchSeshError('S02');
  if (parsed.data.mode === 'maintenance') throw new WatchSeshError('J19');
  return parsed.data;
}

// Admission and returning-member checks reuse a recent answer for the same pass.
const REUSE_FOR = 30_000;
let recent: { pass: string | null; at: number; status: ReturnType<typeof check> } | null = null;

function recentCheck(pass: string | null): ReturnType<typeof check> {
  if (recent && recent.pass === pass && Date.now() - recent.at < REUSE_FOR) return recent.status;
  const status = check(pass);
  const entry = { pass, at: Date.now(), status };
  recent = entry;
  // Failures are never reused: the next action asks the server again.
  status.catch(() => {
    if (recent === entry) recent = null;
  });
  return status;
}

async function askForPass(): Promise<string | null> {
  const dialog = document.createElement('dialog');
  dialog.className = 'access-dialog';
  dialog.setAttribute('aria-labelledby', 'access-title');
  // Static markup only; typed passes are never inserted into HTML or URLs.
  dialog.innerHTML = `<form><h2 id="access-title">Enter your access pass</h2><p>Ask your host for your personal WatchSesh pass. This device will remember it for your next visit.</p><label for="tester-pass">Access pass</label><input id="tester-pass" class="input" type="password" autocomplete="off" spellcheck="false" required aria-describedby="access-help access-error"><p id="access-help">Your host can withdraw access at any time.</p><p id="access-error" class="field-error" role="alert"></p><div class="access-actions"><button type="button" class="button button-paper" data-cancel>Cancel</button><button type="submit" class="button button-accent">Continue</button></div></form>`;
  document.body.append(dialog);
  const input = dialog.querySelector<HTMLInputElement>('input')!;
  addReveal(input);
  const error = dialog.querySelector<HTMLElement>('#access-error')!;
  const submit = dialog.querySelector<HTMLButtonElement>('[type=submit]')!;
  dialog.showModal();
  input.focus();
  return new Promise((resolve) => {
    const finish = (pass: string | null) => {
      dialog.close();
      dialog.remove();
      resolve(pass);
    };
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      finish(null);
    });
    dialog.querySelector('[data-cancel]')!.addEventListener('click', () => finish(null));
    dialog.querySelector('form')!.addEventListener('submit', async (event) => {
      event.preventDefault();
      const pass = input.value.trim();
      if (!testerPassSchema.safeParse(pass).success) {
        error.textContent = 'Check your access pass and try again.';
        return;
      }
      submit.disabled = true;
      error.textContent = '';
      try {
        const status = await check(pass, true);
        if (!dialog.open) return;
        if (!status.allowed) {
          error.textContent = 'This pass is invalid, expired or revoked.';
          return;
        }
        try {
          localStorage.setItem(KEY, pass);
        } catch {
          /* Cookies still authorize this website. */
        }
        finish(pass);
      } catch (failure) {
        error.textContent =
          failure instanceof WatchSeshError && failure.code === 'J19'
            ? 'WatchSesh is paused for maintenance. Try again later.'
            : 'Could not check your pass. Try again.';
      } finally {
        submit.disabled = false;
      }
    });
  });
}

/** Show member actions after admission and invitation guidance for guests. */
function showAccess(open: boolean): void {
  document.documentElement.dataset['access'] = open ? 'open' : 'beta';
}

export async function refreshAccess(): Promise<void> {
  const pass = readTesterPass();
  showAccess(pass !== null);
  // Community instances are invite-only. Public pages can show guest guidance
  // immediately. Protected actions still check admission, including cookie-only access.
  if (__COMMUNITY__ && !pass) return;
  try {
    const status = await recentCheck(pass);
    showAccess(status.allowed || status.mode === 'public');
    // A tester may have approved this site before installing or reinstalling
    // the extension. Restore its credential on an ordinary return visit too.
    if (status.allowed && pass && syncExtension) await syncExtension(pass);
  } catch {
    /* Keep the guess; a real action still checks access. */
  }
}

/** Show the gate only for real service actions; the homepage demo stays local. */
export function ensureServiceAccess(): Promise<boolean> {
  pending ??= (async () => {
    let pass = readTesterPass();
    const status = await recentCheck(pass);
    if (!status.allowed) {
      pass = await askForPass();
      if (!pass) return false;
    }
    showAccess(true);
    if (pass && syncExtension) await syncExtension(pass);
    return true;
  })().finally(() => {
    pending = null;
  });
  return pending;
}

export function initAccessGate(
  sync: (pass: string) => Promise<unknown>,
  onError: (error: unknown) => void,
): void {
  syncExtension = sync;
  document.addEventListener('click', (event) => {
    if (!(event.target instanceof Element)) return;
    const link = event.target.closest<HTMLAnchorElement>('a[href^="/downloads/"]');
    if (!link) return;
    event.preventDefault();
    void ensureServiceAccess()
      .then((allowed) => {
        if (allowed) location.assign(link.href);
      })
      .catch(onError);
  });
  for (const button of document.querySelectorAll<HTMLElement>('[data-action="pass"]'))
    button.addEventListener('click', () => void ensureServiceAccess().catch(onError));
  const params = new URLSearchParams(location.search);
  if (params.has('access') || params.has('beta')) void ensureServiceAccess().catch(onError);
  else void refreshAccess();
}
