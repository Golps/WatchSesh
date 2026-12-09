import { servicePolicySchema, testerPassSchema } from '@watchsesh/shared';

type Member = { id: string; label: string; until: number };

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

/** Credentials live only in this page, and requests cannot follow a redirect. */
export function initOwner(): void {
  const keyInput = byId<HTMLInputElement>('owner-key');
  const auth = byId<HTMLFormElement>('owner-auth');
  const issue = byId<HTMLFormElement>('issue-pass');
  const label = byId<HTMLInputElement>('pass-label');
  const pass = byId<HTMLInputElement>('issued-pass');
  const issued = byId('issued');
  const status = byId('owner-status');
  const members = byId('owner-members');
  const controls = byId('owner-tools');
  const callToggle = byId<HTMLButtonElement>('owner-calls-toggle');
  const callHelp = byId('owner-calls-help');
  let canChangeCalls = false;
  let callsEnabled = false;
  let key = '';
  let generation = 0;
  let busy = false;

  function dismiss() {
    pass.value = '';
    issued.hidden = true;
  }
  function lock() {
    generation++;
    key = keyInput.value = label.value = '';
    members.replaceChildren();
    dismiss();
    status.textContent = '';
    canChangeCalls = callsEnabled = false;
    callToggle.disabled = true;
    controls.hidden = true;
    auth.hidden = false;
  }
  function run(form: HTMLElement, work: (isCurrent: () => boolean) => Promise<void>) {
    if (busy) return;
    const epoch = generation;
    const current = () => epoch === generation;
    const button = form instanceof HTMLButtonElement ? form : form.querySelector('button')!;
    busy = button.disabled = true;
    status.textContent = '';
    void work(current)
      .catch((error: unknown) => {
        if (current())
          status.textContent = error instanceof Error ? error.message : 'Please try again.';
      })
      .finally(() => {
        busy = false;
        button.disabled = button === callToggle && !canChangeCalls;
      });
  }
  async function request(body?: object) {
    let response: Response;
    try {
      response = await fetch('/api/admin/access', {
        method: body ? 'POST' : 'GET',
        mode: 'same-origin',
        credentials: 'omit',
        redirect: 'error',
        // WebKit sends an opaque Origin on same-origin POST with no-referrer.
        // Only the origin is shared with this same-origin endpoint.
        referrerPolicy: 'origin',
        cache: 'no-store',
        signal: AbortSignal.timeout(8000),
        headers: {
          Authorization: 'Bearer ' + key,
          ...(body && { 'Content-Type': 'application/json' }),
        },
        ...(body && { body: JSON.stringify(body) }),
      });
    } catch {
      throw new Error(
        'Couldn’t reach this server. Reopen the member list before retrying a change.',
      );
    }
    if (response.status === 401) throw new Error('Check your owner key and try again.');
    if (response.status === 409)
      throw new Error('Settings changed while saving. Check the current setting.');
    if (!response.ok) throw new Error('Couldn’t complete that request. Try again.');
    return response.json();
  }
  function displayCalls(info: { policy?: unknown; callProviderReady?: boolean }) {
    const policy = servicePolicySchema.safeParse(info.policy);
    const ready = info.callProviderReady === true;
    callsEnabled = policy.success && policy.data.callsEnabled;
    canChangeCalls = ready && policy.success && policy.data.mode === 'private';
    callToggle.disabled = !canChangeCalls;
    callToggle.hidden = !ready;
    callToggle.textContent = callsEnabled ? 'Disable calls' : 'Enable calls';
    callHelp.textContent =
      policy.success && policy.data.mode === 'maintenance'
        ? 'Calling settings are paused while this server is in maintenance.'
        : !ready
          ? 'To add calls, configure Cloudflare Realtime, TURN, and usage reporting in your Worker. Playback and text chat work on their own.'
          : callsEnabled
            ? 'Members can start voice and video calls in their rooms.'
            : 'Calling is off. Enable it to let members start a call using your Cloudflare allowance.';
  }
  async function refresh(current: () => boolean) {
    const info = await request();
    const { testers } = info;
    if (!current()) return;
    displayCalls(info);
    const items = (testers as Member[])
      .filter((entry) => entry.until > Date.now())
      .map((entry) => {
        const row = document.createElement('li');
        const name = document.createElement('span');
        name.textContent = entry.label;
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'text-link';
        remove.textContent = 'Revoke';
        remove.setAttribute('aria-label', 'Revoke access for ' + entry.label);
        remove.addEventListener('click', () => {
          if (!confirm('Revoke access for ' + entry.label + '?')) return;
          run(remove, async (active) => {
            await request({ do: 'revoke', id: entry.id });
            if (!active()) return;
            dismiss();
            await refresh(active);
          });
        });
        row.append(name, remove);
        return row;
      });
    members.replaceChildren(...items);
    if (!items.length) {
      const empty = document.createElement('li');
      empty.textContent = 'No active passes yet.';
      members.append(empty);
    }
  }
  auth.addEventListener('submit', (event) => {
    event.preventDefault();
    run(auth, async (current) => {
      key = keyInput.value.trim();
      keyInput.value = '';
      try {
        await refresh(current);
      } catch (error) {
        key = '';
        throw error;
      }
      if (!current()) return;
      auth.hidden = true;
      controls.hidden = false;
      label.focus();
    });
  });
  issue.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!label.value.trim()) return label.focus();
    run(issue, async (current) => {
      dismiss();
      const result = await request({ do: 'issue', label: label.value.trim(), days: 30 });
      if (!current()) return;
      const value = testerPassSchema.safeParse(result?.pass);
      if (!value.success)
        throw new Error('Reopen member access and check whether this pass was created.');
      pass.value = value.data;
      label.value = '';
      issued.hidden = false;
      pass.focus();
      pass.select();
      await refresh(current);
    });
  });
  callToggle.addEventListener('click', () => {
    if (!canChangeCalls) return;
    const next = !callsEnabled;
    run(callToggle, async (current) => {
      const latest = await request();
      if (!current()) return;
      displayCalls(latest);
      if (!canChangeCalls || next === callsEnabled) return;
      callToggle.disabled = true;
      try {
        await request({ do: 'setCalls', enabled: next });
      } finally {
        if (current()) await refresh(current);
      }
    });
  });
  byId('dismiss-pass').addEventListener('click', dismiss);
  byId('lock-owner').addEventListener('click', () => {
    lock();
    keyInput.focus();
  });
  window.addEventListener('pagehide', lock);
}
