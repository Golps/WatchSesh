import type { IssueRoom } from './owner';
import { addReveal, concealPassword } from './reveal';

import {
  ERROR_AREAS,
  ERRORS,
  PLAYER_LIMIT,
  SERVICES,
  positionAt,
  readSeshCode,
  trimPasted,
  servicePage,
  toneFor as toneIndex,
  toUserError,
  userError,
  WatchSeshError,
  type ChatLine,
  type ErrorCode,
  type ExtensionStatus,
  type RoomView,
  type ServiceId,
} from '@watchsesh/shared';
import { extensionCommand, extensionPresent, onBridgeReady } from './bridge';
import { countOnce } from './hosted-analytics';
import { fadeOut, placeTabIndicator, pop, shake, watchTabIndicator } from './motion';
import { RoomClient, type NewSesh } from './room-client';
import { initThemeToggle } from './theme';
import { initFaq } from './faq';
import { initHome } from './home';
import { enableHosting } from './railway-setup';
import {
  extensionGuests,
  guestCopyPath,
  guestGuide,
  guestSetupPath,
  hasRoom,
  invitation,
} from './guest-invite';

initFaq(document.getElementById('faq'));
document.querySelector('.skip-link')?.addEventListener('click', (event) => {
  const main = document.getElementById('main');
  if (!main) return;
  event.preventDefault();
  main.focus({ preventScroll: true });
  window.scrollTo({ top: 0, behavior: 'instant' });
});
initHome();

// Never load the animated robots behind another page or for reduced motion.
const botsStage = document.querySelector<HTMLElement>('.bots');
if (botsStage) {
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  let onscreen = false;
  let loading = false;
  const start = async () => {
    if (loading || !onscreen || document.hidden || calm.matches) return;
    loading = true;
    try {
      const { startBots } = await import('./bots');
      if (!onscreen || document.hidden || calm.matches) {
        loading = false;
        return;
      }
      visible.disconnect();
      calm.removeEventListener('change', start);
      document.removeEventListener('visibilitychange', start);
      startBots(botsStage);
    } catch {
      // The static illustration remains usable if the optional scene cannot load.
    }
  };
  const visible = new IntersectionObserver(([entry]) => {
    onscreen = !!entry?.isIntersecting;
    void start();
  });
  calm.addEventListener('change', start);
  document.addEventListener('visibilitychange', start);
  visible.observe(botsStage);
}

// Load the movie and the extension’s chat frame as the demo nears the screen.
const demo = document.querySelector<HTMLElement>('.demo');
if (demo) {
  const near = new IntersectionObserver(
    ([entry]) => {
      if (!entry?.isIntersecting) return;
      near.disconnect();
      void import('./demo/showcase')
        .then(({ startShowcase }) => startShowcase(demo))
        .catch(() => {
          const status = demo.querySelector<HTMLElement>('.demo-status')!;
          status.hidden = false;
          status.textContent = 'The demo couldn’t load. Refresh to try again.';
        });
    },
    { rootMargin: '100px 0px' },
  );
  near.observe(demo);
}

type View =
  | 'home'
  | 'setup'
  | 'loading'
  | 'room'
  | 'ended'
  | 'install'
  | 'errors'
  | 'privacy'
  | 'owner'
  | 'host';
type Mode = 'create' | 'join';

const HOME_TITLE = 'WatchSesh — Movie night. From anywhere.';

function element<T extends HTMLElement = HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`Missing interface element: ${id}`);
  return found as T;
}
const input = (id: string) => element<HTMLInputElement>(id);

let view: View = 'home';
let mode: Mode = 'create';
let issueRoom: IssueRoom | undefined;
let lockOwner: (() => void) | undefined;
let selectedVideo: { url: string; pos: number; playing: boolean } | undefined;
// A narrow desktop window can still install the extension.
const mobile =
  /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
let client: RoomClient | null = null;
let sendingChat: RoomClient | null = null;
let snapshot: RoomView | null = null;
let extension: ExtensionStatus | null = null;
// A failed status probe disables controls, but does not release a video seat.
let videoRoomToLeave: string | null = null;
let videoRevision = 0;
let extensionChecked = false;
let guest: ReturnType<typeof guestGuide> | undefined;
let bridgeChecking: Promise<void> | null = null;
let connectingVideo: {
  code: string;
  roomControls: boolean;
  answer: ReturnType<typeof extensionCommand>;
} | null = null;
let leavingRoom = false;
let unread = 0;
let noticeTimer: ReturnType<typeof setTimeout>;

/* ---------- Helpers ---------- */

/** Keep the specific support entry one click away. */
function showError(target: HTMLElement, error: unknown, fallback: ErrorCode): void {
  const { code, message } = toUserError(error, fallback);
  const tag = document.createElement('a');
  tag.className = 'error-help';
  tag.href = '/errors#' + code;
  tag.target = '_blank';
  tag.rel = 'noopener';
  tag.textContent = 'Get help';
  tag.setAttribute('aria-label', 'Get help with this error');
  target.dataset['supportCode'] = code;
  const next =
    target.id === 'form-error' && (code === 'J01' || code === 'J08')
      ? ' Ask your host for a fresh invite.'
      : '';
  target.replaceChildren(`${message}${next} `, tag);
}
function notifyError(error: unknown, fallback: ErrorCode): void {
  notify('');
  showError(element('notice'), error, fallback);
}
function notify(message: string): void {
  const notice = element('notice');
  for (const fade of notice.getAnimations()) fade.cancel();
  notice.textContent = message;
  notice.hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => void fadeOut(notice), 6500);
}
function toneFor(name: string): string {
  return `tone-${toneIndex(name)}`;
}
function avatar(name: string, size = ''): HTMLSpanElement {
  const span = document.createElement('span');
  span.className = `avatar ${size} ${toneFor(name)}`.replace(/\s+/g, ' ').trim();
  span.setAttribute('aria-hidden', 'true');
  span.textContent = [...name.trim()][0]?.toUpperCase() ?? '?';
  return span;
}
function formatTime(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(seconds / 3600);
  const minutes = String(Math.floor(seconds / 60) % 60).padStart(2, '0');
  return `${hours ? `${hours}:` : ''}${minutes}:${String(seconds % 60).padStart(2, '0')}`;
}
function inviteUrl(code: string, origin = location.origin): string {
  return `${origin}/join#room=${code}`;
}

/* ---------- Views ---------- */

const viewFocus: Record<View, string> = {
  home: 'main',
  setup: 'setup-title',
  loading: 'loading-title',
  room: 'room-title',
  ended: 'ended-title',
  install: 'install-title',
  errors: 'errors-title',
  privacy: 'privacy-title',
  owner: 'owner-title',
  host: 'host-title',
};
function show(next: View, focus = true): void {
  // In-page navigation away from the dashboard doesn't trigger pagehide.
  if (lockOwner && (next === 'room' || next === 'home' || (next === 'setup' && mode === 'join'))) {
    lockOwner();
    lockOwner = undefined;
    issueRoom = undefined;
    selectedVideo = undefined;
    input('video-url').value = '';
  }
  if (next === 'room' || next === 'home') {
    input('sesh-password').value = '';
    concealPassword(input('sesh-password'));
    input('invite-code').value = '';
    if (!extensionGuests) input('hero-join-code').value = '';
    chatOffer = null;
  }
  if (view === 'room' && next !== 'room') {
    element<HTMLDialogElement>('manual-invite').close();
    input('manual-invite-link').value = '';
    input('invite-link').value = '';
    input('chat-input').value = '';
    element('watch-link').removeAttribute('href');
    for (const id of ['room-code', 'room-title', 'playback-status', 'members', 'messages'])
      element(id).replaceChildren();
  }
  view = next;
  for (const id of [
    'home',
    'setup',
    'loading',
    'room',
    'ended',
    'install',
    'errors',
    'privacy',
    'owner',
    'host',
  ] as const)
    element(id).hidden = id !== next;
  document.body.dataset['view'] = next;
  refreshSetupLinks();
  window.scrollTo({ top: 0, behavior: 'instant' });
  if (focus) element(viewFocus[next]).focus({ preventScroll: true });
}
function goHome(): void {
  history.replaceState(null, '', '/');
  document.title = HOME_TITLE;
  show('home');
}

/* ---------- Start / join ---------- */

// Only a full extension join offers chat. The website still has its own admission checks.
const otherJoin = document.createElement('button');
otherJoin.type = 'submit';
otherJoin.className = 'button button-light button-block';
let chatOffer: { code: string; url: string; chat: boolean } | null = null;
function updateJoinButtons(): void {
  const submit = element('submit-room');
  if (!chatOffer) {
    otherJoin.remove();
    submit.textContent = __STATIC_SITE__
      ? 'Check invite'
      : mode === 'create'
        ? 'Create room'
        : 'Join room';
    return;
  }
  if (!otherJoin.isConnected) submit.after(otherJoin);
  // Keep Enter on the user's choice when a name or password is still needed.
  submit.textContent = chatOffer.chat ? 'Join chat only' : 'Retry video';
  otherJoin.textContent = chatOffer.chat ? 'Retry video' : 'Join chat only';
}
input('hero-join-code').addEventListener('input', refreshSetupLinks);
input('invite-code').addEventListener('input', () => {
  refreshSetupLinks();
  if (mode !== 'join') return;
  chatOffer = null;
  updateJoinButtons();
  input('sesh-password').value = '';
  concealPassword(input('sesh-password'));
  element('password-field').hidden = true;
  setFormError('');
});

function openSetup(next: Mode, code = ''): void {
  mode = next;
  document.body.dataset['setupMode'] = next;
  const create = next === 'create';
  // Hosts may lock a new sesh; guests only see this once a sesh asks for it.
  input('sesh-password').value = '';
  concealPassword(input('sesh-password'));
  input('sesh-password').autocomplete = create ? 'new-password' : 'current-password';
  element('password-field').hidden = !create;
  element('password-label').textContent = create ? 'Password' : 'Sesh password';
  element('password-optional').hidden = !create;
  element('password-help').textContent = create
    ? 'Leave it blank and the link is all friends need. Add one and they’ll need both.'
    : 'Ask the host for the password.';
  const title = element('setup-title');
  title.textContent = create ? 'Start a sesh' : 'Join a sesh';
  // The outlined lettering draws its shadow layer from data-lettering, so it must match the text.
  title.dataset['lettering'] = title.textContent;
  element('setup-lede').textContent = create
    ? 'Name yourself, paste what you’re watching, and you’ll get a link to share.'
    : extension
      ? 'What should everyone call you? You’ll only be asked once, then invites open straight into your video.'
      : mobile
        ? 'Pick a name to chat here. For synced playback, open the invite on a computer with the WatchSesh extension.'
        : code
          ? 'Pick a name to chat here. To watch in sync, connect the extension. No WatchSesh account needed.'
          : 'Paste the full invite link your host sent you. No WatchSesh account needed.';
  element('setup-help').hidden = !create;
  chatOffer = null;
  updateJoinButtons();
  element('create-fields').hidden = !create;
  element('control-field').hidden = !create;
  element('join-fields').hidden = create;
  input('video-url').required = create;
  input('invite-code').required = !create;

  if (__STATIC_SITE__) {
    element('setup-lede').textContent = mobile
      ? 'Open your friend’s link to chat here. For synchronized video, use the extension on a computer.'
      : 'Paste your friend’s full link to check the address. No WatchSesh account needed.';
    input('member-name').required = false;
    input('member-name').closest<HTMLElement>('.field')!.hidden = true;
    element('submit-room').textContent = 'Check invite';
    element('invite-help').textContent = 'Use the full link your host shared with you.';
    element('room-form').querySelector<HTMLElement>(':scope > p.help')!.hidden = true;
  }
  input('invite-code').value = code;
  setFormError('');
  if (__STATIC_SITE__) {
    show('setup');
    return;
  }
  try {
    input('member-name').value = localStorage.getItem('watchsesh:name') ?? '';
  } catch {
    /* Private browsing can restrict storage. */
  }
  if (create) history.replaceState(null, '', '/owner');
  show('setup');
}
function setFormError(message: string, field?: HTMLInputElement): void {
  element('form-error').textContent = message;
  for (const id of ['member-name', 'video-url', 'invite-code', 'sesh-password'])
    input(id).removeAttribute('aria-invalid');
  if (field) {
    field.setAttribute('aria-invalid', 'true');
    field.focus();
    shake(field.closest('.input-icon') ?? field);
  }
}
function plainRoomCode(raw: string): string | null {
  return /^[a-z0-9 -]+$/i.test(raw) ? readSeshCode(raw) : null;
}
function roomCode(raw: string): string {
  const code = plainRoomCode(raw);
  if (!code) throw new Error('Enter the full WatchSesh invite link your host sent you.');
  return code;
}
function parseInvite(raw: string): { origin: string; code: string } {
  const candidate = trimPasted(raw);
  if (!URL.canParse(candidate)) return { origin: location.origin, code: roomCode(candidate) };
  const url = new URL(candidate);
  // Check the raw form too: URL normalizes backslashes, dot segments and empty credentials.
  if (
    !/^https?:\/\/[^/?#@%\\\s]+(?:\/(?:join\/?)?)?[?#]room=[^?#&]+$/i.test(candidate) ||
    !['/', '/join', '/join/'].includes(url.pathname) ||
    url.username ||
    url.password ||
    (url.origin !== location.origin && url.protocol !== 'https:')
  )
    throw new Error('Use the full HTTPS invite link your host sent you.');
  const params = url.hash ? new URLSearchParams(url.hash.slice(1)) : url.searchParams;
  const code = roomCode(params.get('room') ?? '');
  return { origin: url.origin, code };
}
/** Only typed/pasted links may offer to leave this origin. Never join a foreign code here. */
function localInviteCode(raw: string): string | null {
  const { origin, code } = parseInvite(raw);
  if (origin === location.origin) {
    if (__STATIC_SITE__)
      throw new Error(
        URL.canParse(trimPasted(raw))
          ? expiredInvite
          : 'Paste the full invite link to your friend’s site here.',
      );
    return code;
  }
  element('invite-host').textContent = new URL(origin).host;
  element<HTMLAnchorElement>('open-host-invite').href = inviteUrl(code, origin);
  element<HTMLDialogElement>('review-invite').showModal();
  return null;
}
function mediaFromInput(raw: string): { serviceId: ServiceId; mediaId: string } {
  if (!URL.canParse(raw.trim())) throw new Error('Paste a link to a movie, episode or video.');
  const page = raw.trim().startsWith('https:') ? servicePage(raw.trim()) : null;
  if (!page) throw new Error('Use a link from a supported streaming service.');
  if (!page.mediaId || !page.service.validMedia(page.mediaId))
    throw new Error('Open the movie, episode or video first, then copy its link.');
  return { serviceId: page.service.id, mediaId: page.mediaId };
}

/* ---------- Room rendering ---------- */

function memberName(id: string | null, from: RoomView): string | null {
  return from.members.find((member) => member.id === id)?.name ?? null;
}
function holdingPlayers(room: RoomView): RoomView['members'] {
  if (!room.timeline.hold) return [];
  const here = room.members.filter((member) => !member.dropped);
  // A dropped player holds only a lone viewer. A seek can also hold with no waiters.
  if (here.length === 1) return room.members.filter((member) => member.dropped);
  return here.filter((member) => member.wait !== null);
}
function describeWait(member: RoomView['members'][number]): string {
  if (member.dropped) return `${member.name} to reconnect`;
  if (member.wait === 'ad') return `${member.name}’s ad to end`;
  return `${member.name} to catch up`;
}
function addEvent(text: string, kind: 'play' | 'pause' | 'join' | 'leave'): void {
  const item = document.createElement('li');
  item.className = 'event';
  const pill = document.createElement('span');
  pill.className = 'event-pill';
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 18 18');
  svg.setAttribute('aria-hidden', 'true');
  const paths: Record<typeof kind, string> = {
    play: '<circle cx="9" cy="9" r="9" class="pill-bg"/><path d="M7 5.5v7l5.5-3.5z" class="pill-fg"/>',
    pause:
      '<circle cx="9" cy="9" r="9" class="pill-bg"/><rect x="6" y="5.5" width="2.2" height="7" rx="0.8" class="pill-fg"/><rect x="9.8" y="5.5" width="2.2" height="7" rx="0.8" class="pill-fg"/>',
    join: '<circle cx="9" cy="9" r="9" class="pill-bg"/><path d="M9 5.5v7M5.5 9h7" class="pill-fg-line"/>',
    leave: '<circle cx="9" cy="9" r="9" class="pill-bg"/><path d="M5.5 9h7" class="pill-fg-line"/>',
  };
  svg.innerHTML = paths[kind]; // Static markup only; user text is set with textContent below.
  const label = document.createElement('span');
  label.textContent = text;
  pill.append(svg, label);
  item.append(pill);
  appendMessage(item);
}
function describeChanges(previous: RoomView, next: RoomView): void {
  const before = new Set(previous.members.map((member) => member.id));
  const after = new Set(next.members.map((member) => member.id));
  for (const member of next.members)
    if (!before.has(member.id))
      addEvent(`${member.name} connected ${SERVICES[next.service].name}`, 'join');
  for (const member of previous.members)
    if (!after.has(member.id))
      addEvent(`${member.name} left ${SERVICES[previous.service].name}`, 'leave');
  const was = previous.timeline;
  const now = next.timeline;
  if (was.rate !== now.rate || was.hold !== now.hold) {
    if (now.hold) {
      const holding = holdingPlayers(next);
      if (holding.length) {
        const group =
          holding.length > 2
            ? `${holding.length} people`
            : holding.map((m) => m.name).join(' and ');
        addEvent(`Waiting for ${group}`, 'pause');
      }
      return;
    }
    // A restart keeps the original hold's author. Nobody pressed play.
    if (was.hold && now.rate === 1) {
      if (holdingPlayers(previous).length) addEvent('Playback resumed', 'play');
      return;
    }
    const who = memberName(now.by, next);
    const playing = now.rate === 1;
    if (who) addEvent(`${who} ${playing ? 'pressed play' : 'paused'}`, playing ? 'play' : 'pause');
  }
}

// A held room will start automatically. Keep the status at Waiting and offer
// Pause so a viewer with control can cancel that restart.
function togglePress(room: RoomView): 'play' | 'pause' {
  return room.members.length > 0 && (room.timeline.rate === 1 || room.timeline.hold)
    ? 'pause'
    : 'play';
}

function renderRoom(next: RoomView): void {
  if (snapshot && snapshot.code === next.code) describeChanges(snapshot, next);
  snapshot = next;

  const title = next.timeline.title || `${SERVICES[next.service].name} sesh`;
  element('room-title').textContent = title;
  document.title = `${title} — WatchSesh`;
  element('room-code').textContent = next.code;
  input('invite-link').value = inviteUrl(next.code);
  element('invite-guidance').textContent = next.members.length
    ? 'Share this link with your friends. To watch in sync, they need the desktop extension and access to the video.'
    : 'Connect your video first to become the host. Then share this link with your friends.';
  element('invite-password-note').hidden = !next.passwordProtected;
  element('manual-invite-password').hidden = !next.passwordProtected;
  element<HTMLAnchorElement>('watch-link').href = SERVICES[next.service].watchUrl(
    next.timeline.mediaId,
  );

  element('watching-service').textContent = `Watching on ${SERVICES[next.service].name}`;
  const chatOnly = mobile && !extension;
  element('empty-members').textContent = chatOnly
    ? 'Anyone who connects their video on a computer will appear here.'
    : `Nobody has connected ${SERVICES[next.service].name} yet. Open it with the extension.`;
  element('member-count').textContent =
    `${next.members.length} / ${next.playerLimit ?? PLAYER_LIMIT}`;
  element('empty-members').hidden = next.members.length !== 0;
  const members = element('members');
  members.replaceChildren();
  for (const member of next.members) {
    const item = document.createElement('li');
    item.className = 'member';
    const name = document.createElement('span');
    name.textContent = member.name;
    item.append(avatar(member.name), name);
    members.append(item);
  }

  const waiting = next.members.length === 0 || next.timeline.hold;
  const playing = !waiting && next.timeline.rate === 1;
  const dial = element('playback-dial');
  dial.className = `dial ${waiting ? 'is-waiting' : playing ? 'is-playing' : 'is-paused'}`;
  element('playback-label').textContent = waiting ? 'Waiting' : playing ? 'Playing' : 'Paused';
  const toggle = document.querySelector<HTMLButtonElement>('[data-control="toggle"]')!;
  const canPause = togglePress(next) === 'pause';
  toggle.classList.toggle('is-playing', canPause);
  toggle.setAttribute('aria-label', canPause ? 'Pause for everyone' : 'Play for everyone');

  updateExtensionUI();
  updateClock();
}
function appendMessage(item: HTMLLIElement): void {
  const messages = element('messages');
  const nearBottom = messages.scrollHeight - messages.scrollTop - messages.clientHeight < 80;
  messages.append(item);
  element('messages-empty').hidden = true;
  while (messages.children.length > 100) messages.firstElementChild?.remove();
  if (nearBottom) messages.scrollTop = messages.scrollHeight;
  if (element('room').dataset['panel'] === 'room' && narrow.matches) {
    unread += 1;
    const badge = element('chat-unread');
    badge.textContent = String(unread);
    badge.hidden = false;
  }
}
function addChat(message: ChatLine): void {
  const item = document.createElement('li');
  item.className = `message ${toneFor(message.name)}`;
  const body = document.createElement('div');
  const meta = document.createElement('div');
  meta.className = 'message-meta';
  const name = document.createElement('strong');
  name.textContent = message.name;
  const time = document.createElement('time');
  time.dateTime = new Date(message.at).toISOString();
  time.textContent = new Date(message.at).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  });
  const text = document.createElement('p');
  text.textContent = message.text;
  meta.append(name, time);
  body.append(meta);
  if (message.replyTo) {
    const quote = document.createElement('blockquote');
    quote.className = 'message-quote';
    const author = document.createElement('strong');
    author.textContent = message.replyTo.name;
    const excerpt = document.createElement('span');
    excerpt.textContent = message.replyTo.text;
    quote.append(author, excerpt);
    body.append(quote);
  }
  body.append(text);
  item.append(avatar(message.name), body);
  appendMessage(item);
}
function updateClock(): void {
  if (!snapshot) return;
  // Close enough for a lobby clock; players sync against the room's own clock.
  element('playback-time').textContent = formatTime(positionAt(snapshot.timeline, Date.now()));
}
function setConnection(status: 'connecting' | 'live' | 'reconnecting'): void {
  const reconnecting = status === 'reconnecting';
  element('connection-text').textContent = reconnecting
    ? 'Reconnecting'
    : status === 'live'
      ? 'Connected'
      : 'Connecting';
  element('connection').dataset['state'] = status === 'connecting' ? '' : status;
  element('reconnect-banner').hidden = !reconnecting;
  updateComposer();
}
function updateComposer(): void {
  const offline = !element('reconnect-banner').hidden;
  input('chat-input').disabled = offline;
  element('chat-form').querySelector('button')!.disabled = offline || !!sendingChat;
}
function playbackDetail(room: RoomView, connected: boolean): string {
  const service = SERVICES[room.service].name;
  if (!room.members.length)
    return mobile && !extension
      ? 'The movie hasn’t started yet.'
      : `Nobody is watching on ${service} yet. Connect your video to start.`;
  const holding = holdingPlayers(room);
  if (holding.length > 2) return `Waiting for ${holding.length} people to catch up.`;
  if (holding.length) return `Waiting for ${holding.map(describeWait).join(' and ')}.`;
  if (room.timeline.hold) return 'Syncing playback…';
  // A running snapshot alone cannot distinguish a press from an automatic restart.
  const who = room.timeline.rate === 1 ? null : memberName(room.timeline.by, room);
  if (!connected) return who ? `Paused by ${who}.` : service;
  return who ? `Paused by ${who}. Watch in your video tab.` : 'Watch in your video tab.';
}
function updateExtensionUI(): void {
  const service = snapshot ? SERVICES[snapshot.service].name : 'video';
  const sameRoom = !!snapshot && extension?.code === snapshot.code;
  const otherRoom = !!snapshot && !!extension?.code && !sameRoom;
  const connected = sameRoom && extension?.link === 'live';
  const reconnecting = sameRoom && extension?.link === 'reconnecting';
  if (snapshot) {
    const status = element('playback-status');
    const text = playbackDetail(snapshot, connected);
    // Polling the extension must not repeatedly announce an unchanged status.
    if (status.textContent !== text) status.textContent = text;
  }
  const panel = element('connect-panel');
  panel.dataset['state'] = connected ? 'connected' : extension ? 'found' : 'missing';
  const heading = element('extension-heading');
  const detail = element('extension-detail');
  const connect = element('connect-video');
  connect.hidden = otherRoom;
  const hostOnly = snapshot?.control === 'host';
  const hint = element('controls-hint');
  if (connected) {
    heading.textContent = `Your ${service} tab is connected`;
    if (extension?.notice) showError(detail, extension.notice, 'S01');
    else
      detail.textContent =
        'If playback doesn’t start, press play once in your video tab. Room control settings apply to everyone.';
    connect.textContent = `Return to ${service} ↗`;
  } else if (extension) {
    if (reconnecting) {
      heading.textContent = `Reconnecting your ${service} tab…`;
      detail.textContent = 'Your player is reconnecting. Controls return when it’s connected.';
    } else if (otherRoom) {
      heading.textContent = 'Your extension is in another room';
      detail.textContent =
        'You can chat here. To watch here too, leave the other room in the extension first.';
    } else {
      heading.textContent = `Extension found — connect ${service}`;
      detail.textContent = `Open ${service} from here to connect this browser to the room.`;
    }
    connect.textContent = `Open ${service} & connect ↗`;
  } else if (mobile) {
    heading.textContent = 'You’re in the chat';
    detail.textContent = 'To watch in sync, open this invite on a computer with WatchSesh.';
    connect.textContent = 'Desktop setup ↗';
  } else {
    heading.textContent = extensionChecked ? 'You’re in the lobby' : 'Checking for the extension…';
    detail.textContent =
      'Chat works here. To sync your video, open WatchSesh in your desktop browser toolbar and connect to this server. If you need the extension, get it below.';
    connect.textContent = 'Get the extension ↗';
  }
  if (mobile && !extension) {
    hint.textContent = 'Playback controls are available on a connected computer.';
  } else if (!connected) hint.textContent = 'Controls work once your video tab is connected.';
  else if (!extension?.roomControls)
    hint.textContent =
      'Use the video tab for playback and the extension to leave. Update to use controls here.';
  else if (hostOnly && !extension.isHost)
    hint.textContent = 'Only the host can play, pause or skip.';
  else hint.textContent = 'Controls apply to everyone watching in the sesh.';
  // Older extensions know the room code but do not report their role.
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-control]'))
    button.disabled =
      !connected || !extension?.roomControls || (hostOnly && extension.isHost === false);
}
function rememberExtension(status: ExtensionStatus): void {
  videoRevision++;
  extension = status;
  videoRoomToLeave = status.roomControls ? status.code : null;
}
function checkExtension(): Promise<void> {
  if (__STATIC_SITE__) return Promise.resolve();
  bridgeChecking ??= (async () => {
    // A status sampled before a video join must not undo its result.
    const revision = videoRevision;
    try {
      // A marked page has the extension; its background can take a moment to
      // wake. An unmarked one gets a short grace in case the mark came late.
      const marked = extensionPresent();
      let result = await extensionCommand({ do: 'status' }, marked ? 5000 : 300).catch(() => null);
      // The first message can predate the listener. Keep the retry in this same
      // promise so a join awaiting status can't fall through to the lobby.
      if (!result?.ok && !marked && extensionPresent())
        result = await extensionCommand({ do: 'status' }, 5000);
      if (revision !== videoRevision) return;
      if (result?.ok) rememberExtension(result.status);
      else extension = null;
    } catch {
      if (revision === videoRevision) extension = null;
    } finally {
      extensionChecked = true;
      updateExtensionUI();
      updateInstallStatus();
      refreshSetupLinks();
    }
  })().finally(() => {
    bridgeChecking = null;
  });
  return bridgeChecking;
}

/* ---------- Ended ---------- */

function showEnded(code: ErrorCode): void {
  const kind = code === 'J08' ? 'expired' : code === 'J02' ? 'full' : 'error';
  for (const art of document.querySelectorAll<SVGElement>('[data-art]'))
    art.toggleAttribute('hidden', art.dataset['art'] !== kind);
  element('ended-title').textContent =
    kind === 'expired'
      ? 'This sesh has wrapped'
      : kind === 'full'
        ? 'This room is full'
        : 'The room connection closed';
  element('ended-detail').textContent =
    kind === 'expired'
      ? 'Rooms close when they’ve been idle for a while, so this invite no longer works. Start a new room and send a fresh link.'
      : kind === 'full'
        ? 'This room has reached its limit. Try again when someone leaves.'
        : `${userError(code).message} Reopen your invite link or ask your host for a new one.`;
  const help = element<HTMLAnchorElement>('ended-code');
  help.href = '/errors#' + code;
  help.textContent = 'Get help with this room';
  history.replaceState(null, '', '/');
  document.title = HOME_TITLE;
  show('ended');
}

/* ---------- Enter / leave ---------- */

async function enterRoom(
  code: string,
  name: string,
  create?: NewSesh,
  password?: string,
): Promise<void> {
  // Admission callbacks can run before start() resolves. Never paint an old
  // invite's title, members or chat into a tab that has already moved on.
  let requested = create ? null : location.href;
  const superseded = () => requested !== null && requested !== location.href;
  client?.close();
  snapshot = null;
  videoRoomToLeave = null;
  sendingChat = null;
  unread = 0;
  input('chat-input').value = '';
  element('chat-unread').hidden = true;
  element('messages').replaceChildren();
  element('messages-empty').hidden = false;
  setConnection('connecting');
  const candidate = new RoomClient(code, name, {
    room: (room) => {
      if (!superseded()) renderRoom(room);
    },
    chat: (line) => {
      if (!superseded()) addChat(line);
    },
    status: setConnection,
    ended: (reason) => {
      client = null;
      snapshot = null;
      showEnded(reason);
    },
  });
  client = candidate;
  try {
    await candidate.start(create, password);
  } catch (error) {
    candidate.close();
    if (client === candidate) client = null;
    throw error;
  }
  if (superseded()) {
    candidate.close();
    client = null;
    snapshot = null;
    followCurrentInvite();
    return;
  }
  requested = null;
  history.replaceState(null, '', `/join#room=${code}`);
  element('invite-panel').hidden = !create;
  show('room');
  selectRoomPanel(!create && narrow.matches ? 'chat' : 'room', false);
  void checkExtension();
}

/* ---------- Tabs ---------- */

function wireTabs(tablist: HTMLElement, onSelect: (tab: HTMLButtonElement) => void): void {
  watchTabIndicator(tablist);
  const tabs = [...tablist.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
  for (const tab of tabs) {
    tab.addEventListener('click', () => onSelect(tab));
    tab.addEventListener('keydown', (event) => {
      const index = tabs.indexOf(tab);
      const target =
        event.key === 'ArrowRight'
          ? tabs[(index + 1) % tabs.length]
          : event.key === 'ArrowLeft'
            ? tabs[(index - 1 + tabs.length) % tabs.length]
            : event.key === 'Home'
              ? tabs[0]
              : event.key === 'End'
                ? tabs.at(-1)
                : undefined;
      if (!target) return;
      event.preventDefault();
      onSelect(target);
      target.focus();
    });
  }
}
function markSelected(tablist: HTMLElement, selected: HTMLButtonElement): void {
  for (const tab of tablist.querySelectorAll<HTMLButtonElement>('[role="tab"]')) {
    const on = tab === selected;
    tab.setAttribute('aria-selected', String(on));
    tab.tabIndex = on ? 0 : -1;
  }
  placeTabIndicator(tablist);
}
function selectRoomPanel(panel: 'room' | 'chat', focusTab = true): void {
  const tab = element<HTMLButtonElement>(panel === 'room' ? 'tab-room' : 'tab-chat');
  markSelected(tab.parentElement!, tab);
  element('room').dataset['panel'] = panel;
  if (panel === 'chat') {
    unread = 0;
    element('chat-unread').hidden = true;
    const messages = element('messages');
    messages.scrollTop = messages.scrollHeight;
  }
  if (focusTab) tab.focus();
}
function selectBrowser(name: string): void {
  const tab = document.querySelector<HTMLButtonElement>(`[data-browser="${name}"]`);
  if (!tab) return;
  markSelected(tab.parentElement!, tab);
  for (const panel of document.querySelectorAll<HTMLElement>('.browser-panel'))
    panel.hidden = panel.id !== `panel-${name}`;
  element('setup-preview').textContent =
    tab.id === 'tab-chrome' ? 'Chrome / Edge' : tab.textContent.trim();
}

// Setup may carry a validated same-site invitation or a host intent, never a password,
// other query data, a foreign origin or an arbitrary return URL.
function setupPath(): string {
  if (__STATIC_SITE__) return '/install';
  if (view === 'install') {
    if (hostSetup()) return '/install#host';
    if (extensionGuests) return guestSetupPath();
    const room = invitation()?.code;
    return room ? '/install#room=' + room : '/install';
  }
  if (view === 'owner' || (view === 'setup' && mode === 'create')) return '/install#host';
  if (!extensionGuests && (view === 'setup' || view === 'home')) {
    const raw = input(view === 'setup' ? 'invite-code' : 'hero-join-code').value;
    if (raw.trim()) {
      try {
        const invite = parseInvite(raw);
        if (invite.origin === location.origin) return '/install#room=' + invite.code;
      } catch {
        // The form validates incomplete input on submission.
      }
    }
  }
  return '/install';
}

// Opening a pasted cross-site invite before installation lets a paired
// browser skip the download. Always ask before leaving the current site.
for (const link of document.querySelectorAll<HTMLAnchorElement>('a[href="/install"]')) {
  link.addEventListener('click', (event) => {
    if (extensionGuests || (view !== 'home' && (view !== 'setup' || mode !== 'join'))) return;
    const field = input(view === 'home' ? 'hero-join-code' : 'invite-code');
    if (!field.value.trim()) return;
    try {
      if (!localInviteCode(field.value)) event.preventDefault();
    } catch {
      // The form handles partial input. Never carry it across pages.
    }
  });
}

function refreshSetupLinks(): void {
  const href = setupPath();
  for (const link of document.querySelectorAll<HTMLAnchorElement>(
    'a[href="/install"],a[href^="/install#room="],a[href="/install#host"]',
  )) {
    if (link.closest('#first-room-help') || link.id === 'continue-host') continue;
    link.setAttribute('href', href);
  }
  element('get-video-setup').hidden = mode !== 'join' || !!extension || mobile;
}

function hostSetup(): boolean {
  return (
    !__STATIC_SITE__ &&
    (!extensionGuests || /^\/install\/?$/.test(location.pathname)) &&
    location.hash === '#host' &&
    !new URLSearchParams(location.search).has('room')
  );
}

function copyUrl(): string {
  return location.origin + (guest ? guestCopyPath() : setupPath());
}

function copySetupLink(kind: 'pair' | 'setup'): void {
  const manual = input('manual-' + kind + '-link');
  const status = element(kind === 'pair' ? 'install-status' : 'setup-copy-result');
  element('copy-' + kind + '-link').addEventListener('click', async () => {
    const url = copyUrl();
    try {
      await navigator.clipboard.writeText(url);
      if (url !== copyUrl()) return;
      manual.hidden = true;
      status.textContent =
        kind === 'pair'
          ? 'Link copied. Paste it into WatchSesh.'
          : guest && hasRoom()
            ? 'Invite copied.'
            : 'Setup link copied.';
    } catch {
      if (url !== copyUrl()) return;
      manual.value = url;
      manual.hidden = false;
      status.textContent = 'Copy the selected link.';
      manual.select();
    }
  });
}

type InstallPanel = 'install-browser' | 'install-connect' | 'install-join';

function showInstallPanel(next: InstallPanel, focus = false): void {
  const install = element('install');
  install.dataset['panel'] = next;
  for (const button of install.querySelectorAll<HTMLButtonElement>('.setup-steps button')) {
    const id = button.getAttribute('aria-controls')!;
    element(id).hidden = id !== next;
    if (id === next) button.setAttribute('aria-current', 'step');
    else button.removeAttribute('aria-current');
  }
  element('install-chat').hidden = extensionGuests || hostSetup() || next === 'install-join';
  const preview = element('setup-preview');
  if (next === 'install-browser') {
    element('setup-caption').textContent = 'Desktop browser';
    element('setup-command').textContent = 'Add extension';
    const selected = install.querySelector<HTMLElement>('[data-browser][aria-selected="true"]')!;
    selectBrowser(selected.dataset['browser'] ?? 'chrome');
  } else {
    const connecting = next === 'install-connect';
    element('setup-caption').textContent = connecting ? 'Host address' : 'Connected to';
    preview.textContent = location.host;
    element('setup-command').textContent = connecting
      ? 'Connect to host'
      : element('install-join-link').textContent;
  }
  if (focus) element(next).querySelector('h2')!.focus();
}

function updateInstallStatus(): void {
  if (view !== 'install') return;
  if (guest) return guest.update(extension);
  // An unpaired community extension cannot answer the site. A download or
  // a click through the guide is never proof that the host is connected.
  const install = element('install');
  const occupied = hostSetup() && !!extension?.code;
  const ready = !!extension && !occupied;
  if (
    !occupied &&
    install.dataset['found'] === String(ready) &&
    !install.hasAttribute('data-occupied')
  )
    return;
  const wasOccupied = install.hasAttribute('data-occupied');
  install.toggleAttribute('data-occupied', occupied);
  const wasReady = install.dataset['found'] === 'true';
  install.dataset['found'] = String(ready);
  install.querySelector<HTMLButtonElement>('[aria-controls="install-join"]')!.disabled = !ready;
  element('install-status').textContent = '';
  const next = element('install-next-step');
  if (occupied) {
    element('install-status').textContent =
      'Leave your current room in WatchSesh, then check the connection again. Your site is ready.';
    element('install-intro').textContent = 'Your extension is connected and still in a room.';
    element('install-guide').hidden = false;
    element('show-desktop').hidden = true;
    next.textContent = 'Check connection';
    showInstallPanel('install-connect', install.contains(document.activeElement));
  } else if (ready) {
    next.textContent = hostSetup() ? 'Continue to dashboard' : 'Continue to room';
    element('install-guide').hidden = false;
    element('show-desktop').hidden = true;
    element('install-intro').textContent = hostSetup()
      ? 'Your extension is connected. Open your dashboard to create your first room.'
      : 'Your desktop extension is ready to sync video with friends.';
    showInstallPanel('install-join', install.contains(document.activeElement));
  } else if (wasReady || wasOccupied) {
    next.textContent = 'Installed? Connect to host';
    element('install-intro').textContent =
      'WatchSesh is no longer connected. Open the extension to reconnect or install it again.';
    if (install.dataset['panel'] === 'install-join')
      showInstallPanel('install-connect', install.contains(document.activeElement));
  }
}

function initInstallGuide(): void {
  const install = element('install');
  for (const host of install.querySelectorAll('[data-setup-host]'))
    host.textContent = location.host;
  const back = element<HTMLAnchorElement>('return-invite');
  const join = element<HTMLAnchorElement>('install-join-link');
  const hint = element('install-join-hint');
  const defaultLabel = join.textContent;
  const defaultHint = hint.textContent;
  const intro = element('install-intro');
  const guestIntro = intro.textContent;
  const title = element('install-title');
  const titleStart = title.firstChild!;
  const guestTitle = titleStart.textContent;
  copySetupLink('setup');
  copySetupLink('pair');
  if (extensionGuests && !hostSetup()) {
    guest = guestGuide({
      mobile,
      panel: (step) => showInstallPanel(step, install.contains(document.activeElement)),
      check: async () => {
        await checkExtension();
        return extension;
      },
      join: (code, password) => joinInThisTab(code, undefined, password),
    });
  }
  function refreshInvite(): void {
    if (__STATIC_SITE__) {
      element('install-chat').hidden = false;
      if (openInviteFromHash()) return;
      intro.textContent =
        location.hash === '#host'
          ? 'To finish setting up, open the personal link from your computer. This site has no host dashboard.'
          : mobile
            ? 'Open your friend’s invitation to chat. To watch in sync, open it on a computer.'
            : 'Get the extension, then open your friend’s invite to connect. Already installed? Open the invite now. No WatchSesh account needed.';
      return;
    }
    const host = hostSetup();
    // A host keeps the existing dashboard setup. Don't reuse guest state or a
    // pending password when an in-page link switches between these contexts.
    if (extensionGuests && (guest ? host : !host)) {
      location.reload();
      return;
    }
    refreshSetupLinks();
    for (const field of ['manual-pair-link', 'manual-setup-link']) {
      input(field).value = '';
      input(field).hidden = true;
    }
    element('install-status').textContent = '';
    element('setup-copy-result').textContent = '';
    if (guest) return guest.refresh();
    const room = invitation()?.code;
    titleStart.textContent = host ? 'Set up your first ' : guestTitle;
    title.querySelector('span')!.textContent = host ? 'room.' : 'watch.';
    document.title = host
      ? 'Set up your first room — WatchSesh'
      : 'Set up the extension — WatchSesh';
    back.hidden = !room;
    if (room) back.href = '/join#room=' + room;
    else back.removeAttribute('href');
    element('join-chat').hidden = host || !!room;
    element('install-chat').hidden = host || install.dataset['panel'] === 'install-join';
    element('install-resume').hidden = !host && !(mobile && room);
    element('resume-description').textContent = host
      ? 'Your site is ready. Keep this link to finish later.'
      : 'Continue setup with this invitation on a computer.';
    element('install-final-step').textContent = host ? 'Host' : 'Join';
    element('pair-heading').textContent = host ? 'Connect to your site' : 'Connect to your host';
    element('pair-action').textContent = host
      ? 'Open WatchSesh in your browser toolbar. If the address is blank, copy this link and paste it into the extension.'
      : 'Open WatchSesh in your browser toolbar. If the address is blank, paste your invite or copy this link.';
    element('pair-instructions').textContent = host
      ? 'Check that the address matches your new site. Choose Connect to host and allow access to this site.'
      : room
        ? 'Check the address against your invitation. Choose Connect to host and allow access to this site.'
        : 'If your friend sent a different site, open their invitation first. Otherwise choose Connect to host and allow access to this site.';
    join.href = host ? '/owner#first-room' : room ? back.href : '/join';
    join.textContent = host ? 'Open Host dashboard' : room ? back.textContent : defaultLabel;
    hint.textContent = host
      ? 'Use the dashboard password you saved during setup. You’ll choose a video and get an invite link.'
      : room
        ? 'Return to your invite to join the room.'
        : defaultHint;
    if (install.dataset['panel'] === 'install-join')
      element('setup-command').textContent = join.textContent;
    intro.textContent = host
      ? mobile
        ? 'Your site is ready. Open this setup link in Chrome, Edge, Firefox or Safari on a computer to connect your video.'
        : 'Already have WatchSesh on this computer? Choose Connect.'
      : mobile
        ? 'Join the chat on this device. To watch in sync, open your invite on a computer. No WatchSesh account needed.'
        : guestIntro;
    if (extension) {
      delete install.dataset['found'];
      updateInstallStatus();
    }
  }
  refreshInvite();
  window.addEventListener('hashchange', refreshInvite);
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) void checkExtension();
  });
  join.addEventListener('click', async (event) => {
    if (!hostSetup() || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    // A temporary add-on can disappear while the page is open.
    await checkExtension();
    if (extension && !extension.code && hostSetup()) location.assign(join.href);
  });
  if (mobile && !guest) {
    element('install-guide').hidden = true;
    const reveal = element('show-desktop');
    reveal.hidden = false;
    reveal.addEventListener('click', () => {
      reveal.hidden = true;
      element('install-guide').hidden = false;
      showInstallPanel('install-browser', true);
    });
  }
  const next = element('install-next-step');
  if (__STATIC_SITE__) {
    install.querySelector<HTMLElement>('.setup-steps')!.hidden = true;
    next.textContent = 'Installed? Open your invite';
    next.addEventListener('click', () => location.assign('/join'));
    return;
  }
  const steps = install.querySelectorAll<HTMLButtonElement>('.setup-steps button');
  for (const button of steps) {
    const panel = button.getAttribute('aria-controls') as InstallPanel;
    button.addEventListener('click', () => showInstallPanel(panel, true));
  }
  next.addEventListener('click', () =>
    showInstallPanel(
      install.dataset['found'] === 'true' ? 'install-join' : 'install-connect',
      true,
    ),
  );
  const check = element<HTMLButtonElement>('check-host');
  check.addEventListener('click', async () => {
    if (check.disabled) return;
    check.disabled = true;
    element('install-status').textContent = 'Checking connection…';
    await checkExtension();
    check.disabled = false;
    if (
      install.dataset['found'] === 'true' &&
      (!guest || /^\/install\/?$/.test(location.pathname))
    ) {
      element('install-status').textContent = '';
      showInstallPanel('install-join', true);
    } else if (!extension)
      element('install-status').textContent =
        'No response yet. Check the address in WatchSesh and allow access to this host. If you just connected, reload this page.';
  });
}

/* ---------- Events ---------- */

initThemeToggle(element<HTMLButtonElement>('theme-toggle'));
addReveal(input('sesh-password'));
// Retire any old per-person credential without sending it to the extension or server.
try {
  localStorage.removeItem('watchsesh:tester-pass');
} catch {
  /* Storage may be unavailable in private browsing. */
}

if (!__STATIC_SITE__)
  onBridgeReady(() => {
    void checkExtension();
  });
for (const button of document.querySelectorAll<HTMLElement>('[data-action="home"]'))
  button.addEventListener('click', goHome);
const reviewInvite = element<HTMLDialogElement>('review-invite');
reviewInvite.addEventListener('close', () => {
  // A queued close from Escape can arrive after a second invitation opens.
  if (!reviewInvite.open) element('open-host-invite').removeAttribute('href');
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && view === 'setup' && !reviewInvite.open) goHome();
});

element<HTMLFormElement>('hero-join').addEventListener('submit', (event) => {
  event.preventDefault();
  if (extensionGuests || view !== 'home' || reviewInvite.open) return;
  const field = input('hero-join-code');
  try {
    const code = localInviteCode(field.value);
    field.removeAttribute('aria-invalid');
    element('hero-join-error').textContent = '';
    if (code) void openInvite(code);
  } catch (error) {
    field.setAttribute('aria-invalid', 'true');
    element('hero-join-error').textContent =
      error instanceof Error ? error.message : 'Invalid invite.';
    field.focus();
    shake(field.closest('.join-row') ?? field);
  }
});

element<HTMLFormElement>('room-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const submit = element<HTMLButtonElement>('submit-room');
  if (view !== 'setup' || submit.disabled || reviewInvite.open) return;
  if (extensionGuests && mode === 'join') return;
  const name = input('member-name').value.trim();
  setFormError('');
  let code = '';
  if (mode === 'join') {
    try {
      const local = localInviteCode(input('invite-code').value);
      if (!local) return;
      code = local;
    } catch (error) {
      return setFormError(
        error instanceof Error ? error.message : 'Invalid invite.',
        input('invite-code'),
      );
    }
  }
  if (chatOffer && (chatOffer.code !== code || chatOffer.url !== location.href))
    return followCurrentInvite();
  if (event.submitter === otherJoin) {
    if (!chatOffer) return;
    chatOffer.chat = !chatOffer.chat;
    updateJoinButtons();
  }
  if (!name) return setFormError('Choose a display name.', input('member-name'));
  const password = input('sesh-password').value;
  if (password && password.length < 4)
    return setFormError('Passwords need at least 4 characters.', input('sesh-password'));
  let media: { serviceId: ServiceId; mediaId: string } | undefined;
  try {
    if (mode === 'create') media = mediaFromInput(input('video-url').value);
  } catch (error) {
    return setFormError(
      error instanceof Error ? error.message : 'Check the link.',
      input('video-url'),
    );
  }
  try {
    localStorage.setItem('watchsesh:name', name);
  } catch {
    /* Nonessential preference. */
  }
  submit.disabled = true;
  try {
    if (media) {
      submit.textContent = 'Creating your room…';
      if (!issueRoom) return location.assign('/owner');
      const hostOnly = input('host-only').checked;
      let grant: Awaited<ReturnType<IssueRoom>>;
      try {
        grant = await issueRoom();
      } catch (error) {
        if (view !== 'setup' || mode !== 'create') return;
        setFormError(
          error instanceof Error ? error.message : 'Couldn’t create the room. Try again.',
        );
        return;
      }
      // The host can still choose Back while the grant is pending.
      if (view !== 'setup' || mode !== 'create') return;
      const selected =
        selectedVideo?.url === SERVICES[media.serviceId].watchUrl(media.mediaId)
          ? selectedVideo
          : undefined;
      show('loading');
      await enterRoom(grant.code, name, {
        service: media.serviceId,
        mediaId: media.mediaId,
        title: '',
        pos: selected?.pos ?? 0,
        playing: selected?.playing ?? false,
        control: hostOnly ? 'host' : 'everyone',
        proof: grant.proof,
        ...(password ? { password } : {}),
      });
    } else await joinRoom(code, name, password, chatOffer?.chat);
  } catch (error) {
    show('setup', false);
    // A code that didn't work has to be editable again.
    element('join-fields').hidden = mode === 'create';
    setFormError('');
    const reason = toUserError(error, 'S01').code;
    if (reason === 'J15') {
      element('password-field').hidden = false;
      input('sesh-password').value = '';
      concealPassword(input('sesh-password'));
      input('sesh-password').focus();
    } else if (mode === 'join' && (reason === 'J01' || reason === 'J08')) {
      input('invite-code').focus();
    } else {
      submit.disabled = false;
      submit.focus();
    }
    showError(element('form-error'), error, 'S01');
  } finally {
    submit.disabled = false;
    updateJoinButtons();
  }
});

async function copyInvite(event: MouseEvent): Promise<void> {
  if (!snapshot) return;
  const button = event.currentTarget as HTMLElement;
  const { code } = snapshot;
  const link = inviteUrl(code);
  try {
    await navigator.clipboard.writeText(link);
  } catch {
    if (view !== 'room' || snapshot?.code !== code) return;
    // Guests and mobile chat users cannot see the host's invite ticket.
    const field = input('manual-invite-link');
    field.value = link;
    element<HTMLDialogElement>('manual-invite').showModal();
    field.focus();
    field.select();
    return;
  }
  if (view !== 'room' || snapshot?.code !== code) return;
  notify(
    snapshot.passwordProtected
      ? 'Invite copied. Send the room password separately.'
      : 'Invite copied.',
  );
  pop(button);
}
element('copy-invite').addEventListener('click', copyInvite);
element('copy-invite-ticket').addEventListener('click', copyInvite);
element('dismiss-invite').addEventListener('click', () => {
  element('copy-invite').focus();
  void fadeOut(element('invite-panel'));
});

/** Asks the extension to join from the room view, in a new video tab. */
async function connectVideo(): Promise<void> {
  const joining = client;
  if (!joining || !snapshot || connectingVideo || leavingRoom) return;
  const button = element<HTMLButtonElement>('connect-video');
  button.disabled = true;
  try {
    const code = snapshot.code;
    const alreadyJoined = extension?.code === code;
    const answer = extensionCommand(joining.videoJoin(), 15000);
    connectingVideo = { code, roomControls: extension?.roomControls === true, answer };
    const result = await answer;
    if (!result.ok) throw new WatchSeshError(result.code);
    if (!alreadyJoined) countOnce('room-joined');
    if (client === joining) {
      rememberExtension(result.status);
      updateExtensionUI();
    }
  } catch (error) {
    if (client !== joining) return;
    // Losing the reply doesn't tell us whether the extension took a seat.
    const { code } = toUserError(error, 'S01');
    if (
      connectingVideo?.roomControls &&
      (!extension || extension.roomControls) &&
      (code === 'E04' || code === 'E05')
    ) {
      videoRevision++;
      videoRoomToLeave = connectingVideo.code;
    }
    if (!leavingRoom) notifyError(error, 'S01');
  } finally {
    connectingVideo = null;
    button.disabled = leavingRoom;
  }
}
element('connect-video').addEventListener('click', () => {
  if (!extension) {
    window.open('/install' + (snapshot ? '#room=' + snapshot.code : ''), '_blank', 'noopener');
    return;
  }
  void connectVideo();
});
for (const button of document.querySelectorAll<HTMLButtonElement>('[data-control]')) {
  button.addEventListener('click', async () => {
    if (!snapshot || !extension?.roomControls) return;
    try {
      const control = button.dataset['control'];
      const press = control === 'toggle' ? togglePress(snapshot) : (control as 'back' | 'forward');
      const result = await extensionCommand({ do: 'remote', code: snapshot.code, press });
      if (!result.ok) {
        if (result.code === 'J12') void checkExtension();
        throw new WatchSeshError(result.code);
      }
    } catch (error) {
      notifyError(error, 'S01');
    }
  });
}
element<HTMLFormElement>('chat-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const field = input('chat-input');
  const draft = field.value;
  const text = draft.trim();
  if (!text || !client || sendingChat || field.disabled) return;
  const sending = client;
  sendingChat = sending;
  // The next keystroke belongs to a new draft, even before the server replies.
  field.value = '';
  updateComposer();
  try {
    await sending.chat(text);
  } catch (error) {
    if (client === sending && view === 'room') {
      if (!field.value) field.value = draft;
      notifyError(error, 'S01');
    }
  } finally {
    if (sendingChat === sending) {
      sendingChat = null;
      updateComposer();
    }
  }
});
const leaveRoomButton = element<HTMLButtonElement>('leave');
leaveRoomButton.addEventListener('click', async () => {
  const leaving = client;
  if (!leaving || !snapshot || leavingRoom) return;
  const code = snapshot.code;
  const connectButton = element<HTMLButtonElement>('connect-video');
  const pending = connectingVideo?.code === code ? connectingVideo : null;
  const supportsRoomControls = extension?.roomControls || pending?.roomControls;
  leavingRoom = true;
  leaveRoomButton.disabled = connectButton.disabled = true;
  leaveRoomButton.textContent = 'Leaving…';
  try {
    // The extension may still be taking a seat, even if its reply times out.
    // Leave that room only after the join has had a chance to take effect.
    const joined = await pending?.answer.catch(() => null);
    // A replacement lobby for the same room now owns any decision to leave.
    if (leaving !== client && client?.code === code) return;
    const status = joined?.ok ? joined.status : extension;
    if (
      (status?.roomControls && status.code === code) ||
      (supportsRoomControls && joined === null) ||
      (!joined?.ok && videoRoomToLeave === code && extensionPresent())
    ) {
      const result = await extensionCommand({ do: 'leave', code });
      if (!result.ok) throw new WatchSeshError(result.code);
      if (leaving === client) rememberExtension(result.status);
    }
    if (leaving !== client) return;
    leaving.close();
    client = null;
    snapshot = null;
    goHome();
  } catch (error) {
    if (leaving === client) notifyError(error, 'S01');
  } finally {
    leavingRoom = false;
    leaveRoomButton.disabled = connectButton.disabled = false;
    leaveRoomButton.textContent = 'Leave';
  }
});

wireTabs(element('room').querySelector('.room-tabs')!, (tab) =>
  selectRoomPanel(tab.id === 'tab-chat' ? 'chat' : 'room', false),
);
wireTabs(element('install').querySelector('.browser-tabs')!, (tab) =>
  selectBrowser(tab.dataset['browser'] ?? 'chrome'),
);

// The room and chat are tabs only on narrow screens; on wide screens they sit side by side.
const narrow = window.matchMedia('(max-width: 900px)');
function syncRoomTabRoles(): void {
  for (const [id, tab] of [
    ['room-main', 'tab-room'],
    ['chat-panel', 'tab-chat'],
  ] as const) {
    const panel = element(id);
    if (narrow.matches) {
      panel.setAttribute('role', 'tabpanel');
      panel.setAttribute('aria-labelledby', tab);
    } else {
      panel.removeAttribute('role');
      panel.removeAttribute('aria-labelledby');
    }
  }
  element('chat-panel').setAttribute('aria-label', 'Room chat');
}
narrow.addEventListener('change', syncRoomTabRoles);
syncRoomTabRoles();

setInterval(() => {
  if (snapshot && !document.hidden) void checkExtension();
}, 5000);
setInterval(updateClock, 1000);
// Locking a phone or changing networks can end the room connection without a word.
setInterval(() => client?.keepAlive(), 30_000);
window.addEventListener('online', () => client?.keepAlive());
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) client?.keepAlive();
  if (!document.hidden && (snapshot || view === 'install' || (view === 'setup' && mode === 'join')))
    void checkExtension();
});

/* ---------- Error codes ---------- */

function renderErrorCodes(): void {
  const groups = Object.entries(ERROR_AREAS).map(([prefix, area]) => {
    const group = document.createElement('section');
    group.className = 'errors-group';
    const heading = document.createElement('h2');
    heading.textContent = area;
    const list = document.createElement('dl');
    for (const [code, entry] of Object.entries(ERRORS)) {
      if (!code.startsWith(prefix)) continue;
      const row = document.createElement('div');
      row.className = 'error-entry';
      row.id = code;
      row.dataset['code'] = code;
      const term = document.createElement('dt');
      term.textContent = code;
      const lines = [entry.message, entry.cause, entry.fix].map((text) => {
        const line = document.createElement('dd');
        line.textContent = text;
        return line;
      });
      row.append(term, ...lines);
      list.append(row);
    }
    group.append(heading, list);
    return group;
  });
  element('errors-list').replaceChildren(...groups);
}
function filterErrorCodes(): void {
  const query = input('errors-filter').value.trim().toUpperCase();
  let shown = 0;
  for (const group of element('errors-list').querySelectorAll<HTMLElement>('.errors-group')) {
    let groupShown = 0;
    for (const row of group.querySelectorAll<HTMLElement>('.error-entry')) {
      row.hidden = !row.dataset['code']!.startsWith(query);
      if (!row.hidden) groupShown += 1;
    }
    group.hidden = groupShown === 0;
    shown += groupShown;
  }
  element('errors-empty').hidden = shown > 0;
}
input('errors-filter').addEventListener('input', filterErrorCodes);
/** `/errors#N02` opens the page showing just that code. */
function filterErrorCodesFromHash(): void {
  const requested = location.hash.slice(1).toUpperCase();
  input('errors-filter').value = /^[A-Z]\d{2}$/.test(requested) ? requested : '';
  filterErrorCodes();
}

/* ---------- Routing ---------- */

const expiredInvite =
  'This site no longer hosts rooms. Ask your friend for a new invite link from their own site.';
function openInviteFromHash(): boolean {
  if (!hasRoom()) return false;
  if (extensionGuests) {
    // An old root invitation pasted into an open home tab needs the same
    // install entry point as a fresh navigation. Reload without losing its hash.
    location.reload();
    return true;
  }
  if (__STATIC_SITE__) {
    history.replaceState(null, '', '/join');
    openSetup('join');
    setFormError(expiredInvite);
    return true;
  }
  const invite = invitation();
  if (invite) void openInvite(invite.code);
  else {
    // A malformed replacement must never submit the previous room or its password.
    openSetup('join');
    setFormError('Ask your host to send the full invite link again.', input('invite-code'));
  }
  return true;
}
function followCurrentInvite(): void {
  show('home', false);
  if (!openInviteFromHash() && /^\/join\/?$/.test(location.pathname)) openSetup('join');
}
/** An invite link may join through the extension before the website needs a name. */
async function openInvite(code: string): Promise<void> {
  try {
    await joinRoom(code);
  } catch (error) {
    openSetup('join', code);
    if (toUserError(error, 'S01').code === 'J15') {
      element('password-field').hidden = false;
      input('sesh-password').focus();
    }
    showError(element('form-error'), error, 'S01');
  }
}
async function joinRoom(
  code: string,
  name?: string,
  password?: string,
  chatOnly = false,
): Promise<void> {
  const requested = location.href;
  show('loading');
  // On a direct /join visit the paired bridge can already be marked before our observer runs.
  if (!chatOnly) await checkExtension();
  if (requested !== location.href) return followCurrentInvite();
  const viaExtension = !chatOnly && !!extension;
  try {
    if (name && chatOffer && !chatOnly && !viaExtension) throw new WatchSeshError('E05');
    if (viaExtension) await joinInThisTab(code, name, password);
    else if (name) await enterRoom(code, name, undefined, password);
    else {
      openSetup('join', code);
      element('join-fields').hidden = true;
    }
  } catch (error) {
    // A replacement invite takes precedence over the first room's password prompt or error.
    if (requested !== location.href) return followCurrentInvite();
    if (viaExtension && toUserError(error, 'S01').code === 'J02') {
      if (name) show('setup', false);
      else openSetup('join', code);
      element('join-fields').hidden = false;
      chatOffer = { code, url: requested, chat: false };
      updateJoinButtons();
      setFormError('Video seats are full. Try chat only, or retry video when someone leaves.');
      if (input('member-name').value.trim()) otherJoin.focus();
      else input('member-name').focus();
      return;
    }
    throw error;
  }
}
/** The extension either navigates this tab or brings its existing watch tab forward. */
async function joinInThisTab(code: string, name?: string, password?: string): Promise<void> {
  const alreadyJoined = extension?.code === code;
  const result = await extensionCommand(
    {
      do: 'join',
      code,
      tab: 'here',
      ...(password ? { password } : {}),
      ...(name ? { name } : {}),
    },
    15000,
  );
  if (!result.ok) throw new WatchSeshError(result.code);
  if (!alreadyJoined) countOnce('room-joined');
  rememberExtension(result.status);
  if (alreadyJoined && !extensionGuests) {
    goHome();
    notify('You’re already in this sesh. It’s playing in your connected video tab.');
  }
}
window.addEventListener('hashchange', (event) => {
  if (view === 'errors') return filterErrorCodesFromHash();
  if (guest && view === 'install' && location.pathname === '/' && !hasRoom()) {
    location.reload();
    return;
  }
  if (view === 'room') {
    // The open chat and its draft still belong to this room, even after an
    // invitation for another room is pasted into the same tab.
    if (snapshot && hasRoom() && location.href !== inviteUrl(snapshot.code)) {
      const same = invitation()?.code === snapshot.code;
      history.replaceState(null, '', inviteUrl(snapshot.code));
      if (!same)
        notify('You’re still in the same chat. Leave this room before opening another invite.');
    }
    return;
  }
  if (view === 'loading' || view === 'install' || view === 'owner') return;
  if (reviewInvite.open) reviewInvite.close();
  if (openInviteFromHash()) return;
  // Removing the invitation entirely must also clear a hidden code and password.
  if (view === 'setup' && mode === 'join' && hasRoom(new URL(event.oldURL, location.href)))
    followCurrentInvite();
  const target = location.hash.slice(1);
  if (!['how', 'together', 'inside', 'faq', 'services'].includes(target)) return;
  if (view !== 'home') show('home', false);
  element(target).scrollIntoView();
});

if (extensionGuests) {
  // Remove the editable guest entry from the tab order and accessibility tree.
  element('hero-join').closest('.hero-cta')!.remove();
  element('official-note').hidden = false;
  const cta = element<HTMLAnchorElement>('hero-secondary');
  cta.href = '/install';
  cta.textContent = 'Get the extension';
  for (const link of document.querySelectorAll<HTMLAnchorElement>(
    '#cta-join, #ended a[href="/join"]',
  )) {
    link.href = '/install';
    link.textContent = 'Get the extension';
  }
  element('guest-description').textContent =
    'Install WatchSesh on a computer, then open your friend’s full invite link. No account needed.';
  element<HTMLAnchorElement>('guest-join').href = '/install';
  element('guest-join').querySelector('.guest-label')!.textContent = 'Get the extension';
  element('invite-step').textContent =
    'Friends open the link on a computer with WatchSesh installed.';
  element('extension-answer').textContent =
    'Yes. It runs in Chrome, Edge, Firefox and Safari on a computer. On a phone, copy your invite and open it there.';
  element('room-size-answer').textContent = 'Ten can watch together, including you.';
  element('lobby-help').hidden = true;
} else {
  element('hero-join').closest<HTMLElement>('.hero-cta')!.hidden = false;
}

if (/^\/host\/?$/.test(location.pathname)) {
  show('host', false);
  document.title = 'Host your own — WatchSesh';
  if (mobile && !extensionGuests) {
    element('guest-description').textContent = __STATIC_SITE__
      ? 'Open your host’s full invite link. Use the extension on a computer for synced video. No account needed.'
      : 'Open your invite to chat here. For synced video, use the extension on a computer. No account needed.';
  }
  const independent =
    !__STATIC_SITE__ && !['watchsesh.com', 'www.watchsesh.com'].includes(location.hostname);
  if (independent) {
    element('continue-host').hidden = false;
    element('host-description').textContent = mobile
      ? 'On a computer, connect the extension to this site. Then open the host dashboard to create a room.'
      : 'This site is ready. Connect your extension, then open the host dashboard to create a room.';
    if (!__RAILWAY__) {
      element('start-host').remove();
      element('direct-guide').remove();
    }
  } else if (!__RAILWAY__) {
    const guide = element<HTMLDialogElement>('direct-preview');
    const start = element<HTMLAnchorElement>('start-host');
    const deploy = extensionGuests ? enableHosting(element('host')) : undefined;
    if (typeof guide.showModal === 'function') {
      guide.append(element('direct-guide'));
      element('direct-actions').hidden = false;
      start.setAttribute('aria-haspopup', 'dialog');
      const openGuide = () => {
        if (guide.open) return;
        guide.showModal();
        guide.scrollTop = 0;
        element('direct-title').focus({ preventScroll: true });
      };
      start.addEventListener('click', (event) => {
        event.preventDefault();
        openGuide();
      });
      // Let the native link open Railway. Keep the handoff here, with no assumed success.
      deploy?.addEventListener('click', openGuide);
    }
  }
} else if (!__STATIC_SITE__ && /^\/owner\/?$/.test(location.pathname)) {
  show('owner', false);
  document.title = 'Host dashboard — WatchSesh';
  element('owner-site').textContent = location.host;
  if (location.hash === '#first-room') {
    element('first-room-help').hidden = false;
    element('owner-create').textContent = 'Create first room';
  }
  const params = new URLSearchParams(location.hash.slice(1));
  if (params.has('video')) {
    try {
      const media = mediaFromInput(params.get('video') ?? '');
      const pos = Number(params.get('pos'));
      selectedVideo = {
        url: SERVICES[media.serviceId].watchUrl(media.mediaId),
        pos: Number.isFinite(pos) && pos > 0 && pos < 604800 ? pos : 0,
        playing: params.get('playing') === '1',
      };
    } catch {
      /* The owner can enter a supported link in the form. */
    }
    history.replaceState(null, '', '/owner');
  }
  void import('./owner').then(
    ({ initOwner }) => {
      lockOwner = initOwner((issue) => {
        issueRoom = issue;
        openSetup('create');
        if (selectedVideo) input('video-url').value = selectedVideo.url;
      }, !!selectedVideo);
    },
    () => {
      element('owner-status').textContent =
        'The dashboard couldn’t load. Check your connection and refresh to try again.';
    },
  );
} else if (location.pathname === '/errors' || location.pathname === '/errors/') {
  renderErrorCodes();
  show('errors', false);
  document.title = 'Error codes — WatchSesh';
  filterErrorCodesFromHash();
} else if (location.pathname === '/privacy' || location.pathname === '/privacy/') {
  show('privacy', false);
  document.title = 'Privacy policy — WatchSesh';
} else if (
  /^\/install\/?$/.test(location.pathname) ||
  (extensionGuests && (/^\/join\/?$/.test(location.pathname) || hasRoom()))
) {
  show('install', false);
  document.title = 'Set up the extension — WatchSesh';
  const requested = location.hash.slice(1);
  const detected = /Firefox\//.test(navigator.userAgent)
    ? 'firefox'
    : /Safari\//.test(navigator.userAgent) && !/(?:Chrome|Chromium|Edg)\//.test(navigator.userAgent)
      ? 'safari'
      : 'chrome';
  selectBrowser(['chrome', 'firefox', 'safari'].includes(requested) ? requested : detected);
  const agent = navigator.userAgent;
  const version = (pattern: RegExp) => Number(pattern.exec(agent)?.[1] ?? 0);
  const compatible =
    detected === 'firefox'
      ? version(/Firefox\/(\d+)/) >= 128
      : detected === 'safari'
        ? /Macintosh/.test(agent) && version(/Version\/(\d+\.\d+)/) >= 18.4
        : version(/(?:Chrome|Chromium|Edg)\/(\d+)/) >= 120;
  if (!mobile && !compatible)
    element('browser-hint').textContent =
      'Use a supported browser on a computer. Choose Chrome or Edge 120+, Firefox 128+, or Safari 18.4+ on Mac.';
  for (const browser of ['chrome', 'firefox', 'safari'] as const) {
    const url = __STORE_LINKS__[browser];
    const panel = element('panel-' + browser);
    const download = panel.querySelector<HTMLAnchorElement>('a.button')!;
    download.addEventListener('click', () => {
      panel.querySelector('details')!.open = true;
    });
    if (!url) continue;
    const listing = document.createElement('a');
    const description = panel.querySelector('.setup-download .muted')!;
    description.textContent = {
      chrome: 'For Chrome on a computer.',
      firefox: 'For Firefox on a computer.',
      safari: 'For Safari on a Mac.',
    }[browser];
    listing.className = 'button button-accent';
    listing.href = url;
    listing.target = '_blank';
    listing.rel = 'noopener noreferrer';
    listing.textContent = {
      chrome: 'Add to Chrome',
      firefox: 'Add to Firefox',
      safari: 'Get it on the App Store',
    }[browser];
    download.before(listing);
    download.className = 'text-link';
  }
  initInstallGuide();
  if (!guest) void checkExtension();
} else if (!openInviteFromHash() && /^\/join\/?$/.test(location.pathname)) openSetup('join');
