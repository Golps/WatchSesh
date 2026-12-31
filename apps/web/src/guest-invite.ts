import { readSeshCode, toUserError, WatchSeshError, type ExtensionStatus } from '@watchsesh/shared';
import { addReveal, concealPassword } from './reveal';

// Only the official Worker uses this guest interface. An independent deployment
// running the very same community build keeps its website lobby.
export const extensionGuests = !__STATIC_SITE__ && location.origin === 'https://watchsesh.com';

export function hasRoom(url: Pick<Location, 'hash' | 'search'> = location): boolean {
  return (
    new URLSearchParams(url.hash.slice(1)).has('room') ||
    new URLSearchParams(url.search).has('room')
  );
}

// Never carry unrelated parameters, a foreign URL, or a password into setup.
// Preserve an existing fragment verbatim, including on older root invitations.
export function invitation() {
  const hash = new URLSearchParams(location.hash.slice(1));
  const codes = [...hash.getAll('room'), ...new URLSearchParams(location.search).getAll('room')];
  const raw = codes[0];
  if (codes.length !== 1 || !raw || !/^[a-z0-9 -]+$/i.test(raw)) return null;
  const code = readSeshCode(raw);
  if (!code) return null;
  const fragment = hash.size === 1 && hash.has('room') ? location.hash : '#room=' + code;
  return { code, fragment, path: location.pathname + fragment };
}

export function guestSetupPath(): string {
  return '/install' + (invitation()?.fragment ?? '');
}

export function guestCopyPath(): string {
  return invitation()?.path ?? '/install';
}

type Guide = {
  mobile: boolean;
  check: () => Promise<ExtensionStatus | null>;
  join: (code: string, password?: string) => Promise<void>;
  panel: (step: 'install-browser' | 'install-connect' | 'install-join') => void;
};

const get = (id: string) => document.getElementById(id)!;

/** The page keeps the invitation. Only the paired extension can take a seat. */
export function guestGuide({ mobile, check, join, panel }: Guide) {
  const guide = get('install-guide');
  const steps = guide.querySelector<HTMLElement>('.setup-steps')!;
  const next = get('install-next-step');
  const intro = get('install-intro');
  const message = get('invite-message');
  const retry = get('invite-retry');
  const submit = retry.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  const password = get('invite-password') as HTMLInputElement;
  addReveal(password);
  let current = '';
  let state: 'waiting' | 'prompt' | 'joined' = 'waiting';
  let busy = false;

  function clearPassword() {
    password.value = '';
    concealPassword(password);
  }

  function hidePassword() {
    clearPassword();
    password.required = false;
    get('invite-password-field').hidden = true;
  }

  function showMessage() {
    guide.hidden = intro.hidden = true;
    get('install-resume').hidden = true;
    message.hidden = false;
    (password.required ? password : get('invite-heading')).focus({ preventScroll: true });
  }

  function explain(title: string, detail: string, action?: string) {
    get('invite-heading').textContent = title;
    get('invite-detail').textContent = detail;
    retry.hidden = !action;
    submit.textContent = action ?? '';
    hidePassword();
    showMessage();
  }

  function refresh() {
    current = location.href;
    state = 'waiting';
    const invite = invitation();
    hidePassword();
    delete get('install').dataset['found'];
    message.hidden = true;
    get('show-desktop').hidden = true;
    get('install-chat').hidden = true;
    get('install-resume').hidden = !mobile;
    get('install-resume').classList.add('guest-resume');
    get('copy-setup-link').className = 'button button-accent';
    get('copy-setup-link').textContent = invite ? 'Copy invite link' : 'Copy setup link';
    get('manual-setup-link').setAttribute('aria-label', invite ? 'Invite link' : 'Setup link');
    get('resume-description').textContent = invite
      ? 'Send this link to yourself and open it on your computer.'
      : 'Send the setup link to your computer. Then open the invite from your friend.';
    const heading = get('install-title');
    heading.firstChild!.textContent = invite ? 'You’re ' : 'Get ready to ';
    heading.querySelector('span')!.textContent = invite ? 'invited.' : 'watch.';
    document.title = invite ? 'You’re invited to a WatchSesh' : 'Get the extension — WatchSesh';
    guide.hidden = mobile;
    intro.hidden = false;
    intro.textContent = mobile
      ? 'Join and chat with the WatchSesh extension on a computer.'
      : invite
        ? 'Keep this tab open while you install WatchSesh. Already have it? Choose Connect.'
        : 'Install WatchSesh on your computer, then open the full invite link your friend sent you. No account needed.';
    steps.hidden = next.hidden = !invite;
    get('pair-action').textContent =
      'Open WatchSesh in your browser toolbar. If the address is blank, use Copy link on this page and paste the full invite into WatchSesh.';
    get('install-join-link').hidden = !invite;
    get('install-join-link').setAttribute('href', '/join' + (invite?.fragment ?? ''));
    get('install-join-link').textContent = 'Open my invite';
    get('install-join-hint').textContent = invite
      ? 'Continue to your room with the extension.'
      : 'Open the full invite link your friend sent you.';
    if (!invite && hasRoom()) {
      get('install-resume').hidden = true;
      explain('This invite looks incomplete', 'Ask your host to send the full invite link again.');
      return;
    }
    if (mobile) return;
    panel('install-browser');
    void check();
  }

  function update(extension: ExtensionStatus | null) {
    if (mobile || current !== location.href || busy) return;
    const invite = invitation();
    if (!invite && hasRoom()) return;
    const install = get('install');
    const connected = Boolean(extension);
    const changed = install.dataset['found'] !== String(connected);
    install.dataset['found'] = String(connected);
    const finish = steps.querySelector<HTMLButtonElement>('[aria-controls="install-join"]')!;
    finish.disabled = !connected;
    if (!extension) {
      if (changed && !invite)
        intro.textContent =
          'Install WatchSesh on your computer, then open the full invite link your friend sent you. No account needed.';
      if (!message.hidden || install.dataset['panel'] === 'install-join') {
        // A missed status check must not rearm automatic joining after Leave.
        // Keep the current prompt for recovery, but discard any typed password.
        clearPassword();
        message.hidden = true;
        intro.hidden = guide.hidden = false;
        intro.textContent =
          'WatchSesh isn’t connected. Open it in your toolbar and check the host address.';
        panel(invite ? 'install-connect' : 'install-browser');
      }
      return;
    }
    if (!invite) {
      // Keep browser tabs and update instructions reachable on a paired computer.
      intro.textContent =
        'WatchSesh is connected. Open your friend’s full invite link to join, or update the extension below.';
      return;
    }
    if (/^\/install\/?$/.test(location.pathname)) {
      intro.textContent = 'Your extension is ready.';
      if (changed) panel('install-join');
      return;
    }
    if (state === 'waiting') void enter(extension);
    else if (state === 'joined' && extension.code !== invite.code) leftRoom();
    else if (message.hidden) showMessage();
  }

  function leftRoom() {
    state = 'prompt';
    explain('You left this room', 'Use this invite to join again when you’re ready.', 'Join again');
  }

  async function enter(connected?: ExtensionStatus) {
    const invite = invitation();
    if (busy || mobile || !invite || location.href !== current) return;
    const requested = current;
    const secret = password.value;
    const returning = state === 'joined';
    busy = submit.disabled = true;
    clearPassword();
    let extension = connected;
    try {
      extension ??= (await check()) ?? undefined;
      if (requested !== location.href || !extension) return;
      state = 'prompt';
      explain('Opening your room…', 'WatchSesh is connecting to your host.');
      if (returning && !extension.code) return leftRoom();
      if (extension.code && extension.code !== invite.code) throw new WatchSeshError('J03');
      await join(invite.code, secret || undefined);
      if (requested === location.href) {
        state = 'joined';
        explain(
          'You’re in this room',
          'WatchSesh opened the video in your connected tab.',
          'Return to video',
        );
      }
    } catch (error) {
      if (requested !== location.href) return;
      const { code, message: detail } = toUserError(error, 'S01');
      switch (code) {
        case 'J15':
          explain(
            'Room password',
            secret
              ? 'That password didn’t work. Check with your host and try again.'
              : 'Enter the password your host shared with you.',
            'Join room',
          );
          get('invite-password-field').hidden = false;
          password.required = true;
          password.focus();
          break;
        case 'J01':
        case 'J08':
          explain(
            code === 'J08' ? 'This room has ended' : 'We couldn’t find this room',
            'The invite may have expired. Ask your host for a fresh link.',
          );
          break;
        case 'J02':
          explain(
            'This room is full',
            'All viewing spots are taken. Try again when someone leaves.',
            'Try again',
          );
          break;
        case 'J03':
          explain(
            'You’re in another room',
            'Leave your current room in WatchSesh, then return to this tab.',
            'Try again',
          );
          break;
        default:
          explain('Couldn’t join the room', detail, 'Try again');
      }
    } finally {
      busy = submit.disabled = false;
      if (requested !== location.href) {
        if (current === location.href) void check();
      } else if (!extension) update(null);
    }
  }
  retry.addEventListener('submit', (event) => {
    event.preventDefault();
    void enter();
  });
  return { refresh, update };
}
