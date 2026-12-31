import { readBeforeJoin, readSeshCode, servicePolicySchema } from '@watchsesh/shared';

export type IssueRoom = () => Promise<{ code: string; proof: string }>;

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

/** Only this server's update endpoint may receive the dashboard key. */
export async function ownerUpdateAvailable(key: string): Promise<boolean> {
  const response = await fetch('/api/admin/update', {
    mode: 'same-origin',
    redirect: 'error',
    credentials: 'omit',
    cache: 'no-store',
    signal: AbortSignal.timeout(15000),
    headers: { Authorization: 'Bearer ' + key },
  });
  return response.ok && (await response.json())?.available === true;
}

/** Credentials live only in this page, and requests cannot follow a redirect. */
export function initOwner(
  start: (issueRoom: IssueRoom) => void,
  startOnUnlock: boolean,
): () => void {
  const keyInput = byId<HTMLInputElement>('owner-key');
  const auth = byId<HTMLFormElement>('owner-auth');
  const create = byId<HTMLButtonElement>('owner-create');
  const status = byId('owner-status');
  const controls = byId('owner-tools');
  let key = '';
  let generation = 0;
  let busy = false;

  function lock() {
    generation++;
    key = keyInput.value = '';
    status.textContent = '';
    controls.hidden = true;
    auth.hidden = false;
  }
  function runUnlock(work: (isCurrent: () => boolean) => Promise<void>) {
    if (busy) return;
    const epoch = generation;
    const current = () => epoch === generation;
    const button = auth.querySelector('button')!;
    busy = button.disabled = true;
    status.textContent = '';
    void work(current)
      .catch((error: unknown) => {
        if (current())
          status.textContent = error instanceof Error ? error.message : 'Please try again.';
      })
      .finally(() => {
        busy = false;
        button.disabled = false;
      });
  }
  async function request(body?: { do: 'createRoom' }) {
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
    if (!response.ok) throw new Error('Couldn’t complete that request. Try again.');
    return response.json();
  }
  async function refresh(current: () => boolean) {
    const info = await request();
    if (!current()) return;
    const policy = servicePolicySchema.safeParse(info.policy);
    create.disabled = !policy.success || policy.data.mode === 'maintenance';
    byId('owner-rooms-help').textContent = create.disabled
      ? 'New rooms are paused while this server is in maintenance.'
      : 'Choose a video and get a fresh room invite.';
  }
  /** A Railway site can fall behind WatchSesh.com. A failed check stays silent. */
  async function checkUpdate(current: () => boolean) {
    if (!(await ownerUpdateAvailable(key)) || !current() || byId('owner-update')) return;
    const notice = document.createElement('section');
    notice.id = 'owner-update';
    notice.className = 'card';
    const title = document.createElement('h2');
    title.textContent = 'Update available';
    const help = document.createElement('p');
    help.className = 'help';
    const link = document.createElement('a');
    link.href = 'https://github.com/Golps/WatchSesh/blob/main/docs/railway.md#update-your-site';
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = 'How to update';
    help.append(
      'A newer WatchSesh is out. With automatic updates on, Railway installs it for you. ',
      link,
    );
    notice.append(title, help);
    byId('lock-owner').before(notice);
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
    runUnlock(async (current) => {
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
      if (__RAILWAY__) void checkUpdate(current).catch(() => {});
      if (startOnUnlock && !create.disabled) start(issueRoom);
      else (create.disabled ? byId('lock-owner') : create).focus();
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
  return lock;
}
