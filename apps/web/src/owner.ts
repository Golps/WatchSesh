import { readBeforeJoin, readSeshCode, servicePolicySchema } from '@watchsesh/shared';

export type IssueRoom = () => Promise<{ code: string; proof: string }>;

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

/** Credentials live only in this page, and requests cannot follow a redirect. */
export function initOwner(start: (issueRoom: IssueRoom) => void, startOnUnlock: boolean): void {
  const keyInput = byId<HTMLInputElement>('owner-key');
  const auth = byId<HTMLFormElement>('owner-auth');
  const create = byId<HTMLButtonElement>('owner-create');
  const status = byId('owner-status');
  const controls = byId('owner-tools');
  const callToggle = byId<HTMLButtonElement>('owner-calls-toggle');
  const callHelp = byId('owner-calls-help');
  let canChangeCalls = false;
  let callsEnabled = false;
  let key = '';
  let generation = 0;
  let busy = false;

  function lock() {
    generation++;
    key = keyInput.value = '';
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
      const epoch = generation;
      response = !body
        ? await readBeforeJoin(location.origin, { ownerKey: key }, () => epoch === generation)
        : await fetch('/api/admin/access', {
            method: 'POST',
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
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(body),
          });
    } catch {
      throw new Error('Couldn’t reach this server. Check your connection and try again.');
    }
    if (response.status === 401)
      throw new Error(
        __RAILWAY__
          ? 'Check SERVICE_ADMIN_KEY in your WatchSesh service’s Variables on Railway.'
          : 'Check your owner key. To reset it, edit the SERVICE_ADMIN_KEY secret in your Worker’s settings and deploy.',
      );
    if (response.status === 409)
      throw new Error('Settings changed while saving. Check the current setting.');
    if (!response.ok) throw new Error('Couldn’t complete that request. Try again.');
    return response.json();
  }
  function displayCalls(info: { policy?: unknown; callProviderReady?: boolean }) {
    const policy = servicePolicySchema.safeParse(info.policy);
    const ready = !__RAILWAY__ && info.callProviderReady === true;
    callsEnabled = policy.success && policy.data.callsEnabled;
    canChangeCalls = ready && policy.success && policy.data.mode === 'private';
    callToggle.disabled = !canChangeCalls;
    callToggle.hidden = !ready;
    callToggle.textContent = callsEnabled ? 'Disable calls' : 'Enable calls';
    callHelp.textContent = __RAILWAY__
      ? 'Voice and video calls are unavailable on this Railway site. Playback and text chat work on their own.'
      : policy.success && policy.data.mode === 'maintenance'
        ? 'Calling settings are paused while this server is in maintenance.'
        : !ready
          ? 'To add calls, configure Cloudflare Realtime, TURN, and usage reporting in your Worker. Playback and text chat work on their own.'
          : callsEnabled
            ? 'Members can start voice and video calls in their rooms.'
            : 'Calling is off. Enable it to let members start a call using your Cloudflare allowance.';
  }
  async function refresh(current: () => boolean) {
    const info = await request();
    if (!current()) return;
    displayCalls(info);
    const policy = servicePolicySchema.safeParse(info.policy);
    create.disabled = !policy.success || policy.data.mode === 'maintenance';
    byId('owner-rooms-help').textContent = create.disabled
      ? 'New rooms are paused while this server is in maintenance.'
      : 'Choose a video and get a fresh room invite.';
  }
  async function issueRoom() {
    const epoch = generation;
    const result = await request({ do: 'createRoom' });
    const code = typeof result?.code === 'string' ? readSeshCode(result.code) : null;
    if (epoch !== generation || !code || typeof result.proof !== 'string' || !result.proof)
      throw new Error('Reopen the host dashboard and try creating the room again.');
    return { code, proof: result.proof as string };
  }
  create.addEventListener('click', () => start(issueRoom));
  auth.addEventListener('submit', (event) => {
    event.preventDefault();
    run(auth, async (current) => {
      key = keyInput.value.trim();
      keyInput.value = '';
      try {
        if (key.length < 32 || key.length > 256)
          throw new Error(
            __RAILWAY__
              ? 'Use SERVICE_ADMIN_KEY from your WatchSesh service’s Variables on Railway.'
              : 'Use the 32–256 character password you saved for SERVICE_ADMIN_KEY in Cloudflare.',
          );
        await refresh(current);
      } catch (error) {
        key = '';
        throw error;
      }
      if (!current()) return;
      auth.hidden = true;
      controls.hidden = false;
      if (startOnUnlock && !create.disabled) start(issueRoom);
      else create.focus();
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
  byId('lock-owner').addEventListener('click', () => {
    lock();
    keyInput.focus();
  });
  window.addEventListener('pagehide', lock);
  // Enable the server-rendered form only after its native submit is intercepted.
  keyInput.disabled = false;
  auth.querySelector('button')!.disabled = false;
}
