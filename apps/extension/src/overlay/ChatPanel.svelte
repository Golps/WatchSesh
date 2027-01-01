<script lang="ts">
  import { onDestroy, onMount, tick } from 'svelte';
  import {
    toUserError,
    type ErrorCode,
    type UserError,
  } from '@watchsesh/shared';
  import {
    ArrowUp,
    LoaderCircle,
    MessageCircle,
    Minus,
    Moon,
    Sun,
    Play,
    X,
  } from '@lucide/svelte';
  import ProfileAvatar from '../components/ProfileAvatar.svelte';
  import SessionHeader from './SessionHeader.svelte';
  import ProfileCard from '../components/ProfileCard.svelte';
  import PeopleList from '../components/PeopleList.svelte';
  import ProfileEditor from '../components/ProfileEditor.svelte';
  import { hasHost, hostOrigin } from '../storage/host';
  import { initTheme, theme, toggleTheme } from '../styles/theme.svelte';
  import { sendMessage } from '../messaging';
  import { chatOpenItem } from '../storage/overlay';
  import { sessionNotice, type SessionPeople } from '../utils/session-notices';
  import { NotificationSounds } from '../utils/notification-sounds';
  import {
    useChatLog,
    useChatOpen,
    useSesh,
    useNoticeSounds,
  } from '../storage/extension-state.svelte';
  import {
    FRAME_PADDING,
    postLayout,
    postGesture,
    readPageMessage,
  } from './frame-messages';
  import { EXIT_MS, pop, prefersReducedMotion, rise, sink, slide } from '../utils/motion';
  import { showTitle } from '../utils/media-title';

  initTheme();

  let drag: { pointer: number; x: number; y: number; startX: number; startY: number; moved: boolean } | null = null;
  function beginDrag(event: PointerEvent): void {
    if (event.button !== 0) return;
    postGesture({ kind: 'resize', dx: event.clientX, dy: event.clientY, pointer: true, start: true, done: false });
    drag = { pointer: event.pointerId, x: event.clientX, y: event.clientY, startX: event.screenX, startY: event.screenY, moved: false };
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    event.preventDefault();
  }
  function moveDrag(event: PointerEvent): void {
    if (!drag || drag.pointer !== event.pointerId) return;
    if (!drag.moved && Math.hypot(event.screenX - drag.startX, event.screenY - drag.startY) < 5) return;
    drag.moved = true;
    postGesture({ kind: 'resize', dx: event.clientX, dy: event.clientY, pointer: true, done: false });
    drag.x = event.clientX;
    drag.y = event.clientY;
  }
  function endDrag(event: PointerEvent): void {
    if (!drag || drag.pointer !== event.pointerId) return;
    // Even a click without movement must release the page's drag lock.
    postGesture({ kind: 'resize', ...(drag.moved && event.type === 'pointerup' ? { dx: event.clientX, dy: event.clientY, pointer: true } : { dx: 0, dy: 0 }), done: true });
    drag = null;
  }

  const MAX_MESSAGE_LENGTH = 500;

  // Set by the watch page: whether this tab is the sesh's, whether the chat
  // sits docked beside the player, and whether the mouse has rested there
  // (Netflix hides its controls then).
  let controlled = $state(false);
  let docked = $state(false);
  let watchPage = $state(false);
  // The browser won't start the video until the viewer clicks it.
  let playRefused = $state(false);
  let reloadHint = $state(false);

  const background = useSesh();
  const chatLog = useChatLog();
  const chatOpen = useChatOpen();
  const soundPreferences = useNoticeSounds();
  const sounds = new NotificationSounds();
  let movieVolume = $state(100);
  onMount(() => {
    const unlock = () => { try { sounds.unlock(); } catch { /* Audio may be unavailable. */ } };
    document.addEventListener('pointerdown', unlock, { capture: true });
    document.addEventListener('keydown', unlock, { capture: true });
    return () => { document.removeEventListener('pointerdown', unlock, true); document.removeEventListener('keydown', unlock, true); sounds.close(); };
  });

  const bg = $derived(background.current);
  const session = $derived(bg.membership && controlled ? bg.membership : null);
  const room = $derived(session ? bg.room : null);
  const reconnecting = $derived(session !== null && bg.link !== 'live');
  const open = $derived(chatOpen.current);
  const entries = $derived(
    session && chatLog.current.code === session.code ? chatLog.current.entries : [],
  );
  let replyingTo = $state<{ id: string; mine: boolean; name: string; text: string } | null>(null);
  function replyToMessage(message: { id: string; from: string | null; name: string; text: string }): void {
    replyingTo = { id: message.id, mine: mine(message.from), name: message.name, text: message.text };
    void tick().then(() => input?.focus());
  }
  // A member's name stays theirs everywhere else; in their own panel it reads "You".
  function mine(from: string | null | undefined): boolean {
    return !!session && from === session.memberId;
  }
  // Rooms before the quote carried its sender: find the quoted line locally.
  function quotedMine(quote: { id: string; from?: string | null | undefined }): boolean {
    if (quote.from !== undefined) return mine(quote.from);
    const line = entries.find((entry) => entry.id === quote.id);
    return line?.kind === 'message' && mine(line.from);
  }
  const members = $derived(room?.members ?? []);
  const me = $derived(members.find((member) => member.id === session?.memberId));
  let peopleOpen = $state(false);
  let editingProfile = $state(false);
  let viewingProfile = $state<{ id: string | null; name: string } | null>(null);
  const viewedMember = $derived(members.find(member => member.id === viewingProfile?.id));
  function openProfile(id: string | null, name = 'Former member'): void {
    if (id === session?.memberId) editingProfile = true;
    else viewingProfile = { id, name };
  }

  // Off the watch page (Netflix's profile picker or sign-in, or browsing for
  // something else) the sesh tab gets a way back to the show. The short wait
  // skips the moment between pages while the tab is being steered.
  const AWAY_AFTER_MS = 1_500;
  let away = $state(false);
  $effect(() => {
    if (!session || watchPage) {
      away = false;
      return;
    }
    const timer = setTimeout(() => (away = true), AWAY_AFTER_MS);
    return () => clearTimeout(timer);
  });
  const showName = $derived(
    room ? showTitle(room.timeline.title, 'the show', room.service) : 'the show',
  );
  let returning = $state(false);
  async function backToShow(): Promise<void> {
    if (returning) return;
    returning = true;
    // Steering never fails loudly; the tab simply moves when it can.
    await sendMessage('sesh:back-to-show', undefined).catch(() => undefined);
    returning = false;
  }

  let previousPeople: SessionPeople | null = null;
  $effect(() => {
    const next = session ? {
      code: session.code,
      members: members.filter(member => !member.dropped).map(member => member.id),
    } : null;
    if (sessionNotice(previousPeople, next) === 'ping') sounds.ping();
    previousPeople = next;
  });

  function changeMovieVolume(value: number): void {
    movieVolume = value;
    window.parent.postMessage({ source: 'watchsesh-media-ui', volume: value / 100 }, '*');
  }

  let compact: HTMLElement | null = $state(null);
  let compactWidth = $state(0);
  let compactHeight = $state(0);

  onMount(() => {
    const onMessage = (event: MessageEvent): void => {
      const page = readPageMessage(event);
      if (!page) return;
      controlled = page.controlled;
      docked = page.docked;
      watchPage = page.watchPage;
      if (page.movieVolume !== undefined) movieVolume = Math.round(page.movieVolume * 100);
      playRefused = page.playRefused;
      reloadHint = page.reloadHint === true;
      if (page.revealChat && page.controlled) setOpen(true);
      if (page.revealStart && showStart && startPhase === 'idle') { focusComposer = true; startError = null; startPhase = 'choose'; }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  });

  // The toast, hint and way back are measured so the frame on the watch page
  // covers only them and never blocks clicks meant for the player.
  $effect(() => {
    const element = compact;
    if (!element) return;
    return measure(element, (width, height) => {
      compactWidth = width + FRAME_PADDING * 2;
      compactHeight = height + FRAME_PADDING * 2;
    });
  });

  /**
   * Reports an element's size now and whenever it changes. The first size is
   * read at once: Safari skips rendering updates, and so resize observations,
   * for a frame that has no size yet, which would leave the frame at zero.
   */
  function measure(element: HTMLElement, report: (width: number, height: number) => void) {
    report(element.offsetWidth, element.offsetHeight);
    const observer = new ResizeObserver(() => report(element.offsetWidth, element.offsetHeight));
    observer.observe(element);
    return () => observer.disconnect();
  }

  const showStart = $derived(background.loaded && hasHost() && !bg.membership && watchPage);
  let startPhase = $state<'idle' | 'choose' | 'opening'>('idle');
  let startError: UserError | null = $state(null);

  async function hostVideo(): Promise<void> {
    if (startPhase === 'opening') return;
    startPhase = 'opening';
    startError = null;
    try {
      await sendMessage('sesh:host-video', { tabId: null });
      startPhase = 'idle';
    } catch (error) {
      startError = toUserError(error, 'S01');
      startPhase = 'choose';
    }
  }

  // The panel stays on screen while it closes, so the watch page can fade
  // the frame out before the chat button in the player takes over.
  let panelShown = $state(false);
  // Return keyboard focus once, when the launcher replaces the closing panel.
  let keyboardClose = false;
  function closePanel(event: MouseEvent): void {
    keyboardClose = event.detail === 0;
    if (session) setOpen(false);
    else {
      focusComposer = false;
      startPhase = 'idle';
      startError = null;
    }
  }
  // Likewise the toast stays measured until it has faded away.
  let toastShown = $state(false);
  $effect(() => {
    if (!session) panelShown = false;
    else if (open) panelShown = true;
    else if (panelShown) {
      later(
        () => {
          if (!chatOpen.current) panelShown = false;
        },
        prefersReducedMotion() ? 100 : EXIT_MS,
      );
    }
  });

  $effect(() => {
    if (session && panelShown) return postLayout({ kind: 'panel', closing: !open });
    const restoreFocus = keyboardClose;
    keyboardClose = false;
    if (session && away)
      postLayout({ kind: 'away', unread, width: compactWidth, height: compactHeight });
    else if (session && playRefused)
      postLayout({ kind: 'hint', width: compactWidth, height: compactHeight, restoreFocus });
    else if (session) postLayout({ kind: 'launcher', unread, restoreFocus });
    else if (toastShown) postLayout({ kind: 'toast', width: compactWidth, height: compactHeight });
    else if (showStart) {
      if (startPhase !== 'idle') postLayout({ kind: 'panel', closing: false, minWidth: 332 });
      else postLayout({ kind: 'start', restoreFocus });
    } else postLayout({ kind: 'hidden' });
  });

  let draft = $state('');
  let sending = $state(false);
  let sendError: UserError | null = $state(null);
  // Drafts survive a reconnect, but never follow someone to another room.
  let composer: { code: string; memberId: string } | null = null;
  $effect(() => {
    if (!background.loaded) return;
    const seat = bg.membership;
    if (composer?.code === seat?.code && composer?.memberId === seat?.memberId) return;
    composer = seat && { code: seat.code, memberId: seat.memberId };
    editingProfile = false;
    viewingProfile = null;
    peopleOpen = false;
    draft = '';
    replyingTo = null;
    sendError = null;
    sending = false;
  });
  let unread = $state(0);
  let endedMessage: ErrorCode | null = $state(null);
  const ended = $derived(endedMessage ? toUserError(endedMessage, 'J08') : null);

  let list: HTMLOListElement | null = $state(null);
  let input: HTMLInputElement | null = $state(null);
  let focusComposer = $state(false);
  $effect(() => {
    if (focusComposer && open && panelShown && input && !reconnecting) {
      focusComposer = false;
      input.focus({ preventScroll: true });
    }
  });
  let stickToBottom = true;
  let previousChat: { code: string; memberId: string; ids: Set<string> } | null = null;
  let wasInSession = false;
  const timers = new Set<ReturnType<typeof setTimeout>>();

  onDestroy(() => {
    for (const timer of timers) clearTimeout(timer);
  });

  function later(callback: () => void, delayMs: number): void {
    const timer = setTimeout(() => {
      timers.delete(timer);
      callback();
    }, delayMs);
    timers.add(timer);
  }

  // Count messages that arrive while the panel is closed; the chat button in
  // the player shows the count.
  $effect(() => {
    const isOpen = open;
    if (!chatLog.loaded) return;
    // Placement, membership and history arrive independently. Only start
    // counting once this tab has the right room's saved history.
    if (!session || chatLog.current.code !== session.code) {
      previousChat = null;
      unread = 0;
      return;
    }
    const { code, memberId } = session;
    const previous = previousChat;
    // Reconnects can insert a missed line before a newer activity entry.
    // Remember only the peer messages still in the bounded chat log.
    const ids = new Set<string>();
    let incoming = 0;
    for (const entry of entries) {
      if (entry.kind !== 'message' || entry.from === memberId) continue;
      ids.add(entry.id);
      if (previous && !previous.ids.has(entry.id)) incoming++;
    }
    previousChat = { code, memberId, ids };
    if (previous?.code !== code || previous.memberId !== memberId) {
      unread = 0;
      return;
    }
    if (incoming && soundPreferences.current.chat && document.visibilityState === 'hidden') sounds.message();
    if (isOpen) { unread = 0; return; }
    if (incoming) unread += incoming;
  });

  // When the sesh ends while this tab was in it, say so instead of vanishing.
  $effect(() => {
    if (session) {
      wasInSession = true;
      endedMessage = null;
      return;
    }
    if (wasInSession && background.loaded) {
      wasInSession = false;
      const message = bg.ended;
      if (message) {
        endedMessage = message;
        later(() => {
          if (endedMessage === message) endedMessage = null;
        }, 8_000);
      }
    }
  });

  $effect.pre(() => {
    void entries.length;
    if (list) stickToBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 96;
  });

  // New messages glide into view; opening the panel lands at the bottom at once.
  let scrolledWhileOpen = false;
  $effect(() => {
    void entries.length;
    if (!list || !open) {
      scrolledWhileOpen = false;
      return;
    }
    if (stickToBottom) {
      const smooth = scrolledWhileOpen && !prefersReducedMotion();
      list.scrollTo({ top: list.scrollHeight, behavior: smooth ? 'smooth' : 'instant' });
    }
    scrolledWhileOpen = true;
  });

  // Keep the newest messages in view when the chat resizes.
  $effect(() => {
    const element = list;
    if (!element) return;
    const observer = new ResizeObserver(() => {
      if (stickToBottom) element.scrollTo({ top: element.scrollHeight, behavior: 'instant' });
    });
    observer.observe(element);
    return () => observer.disconnect();
  });

  function setOpen(next: boolean): void {
    focusComposer = next;
    stickToBottom = true;
    void chatOpenItem.setValue(next);
  }

  function composerKey(event: KeyboardEvent): void {
    // Keep chat keystrokes and Enter's implicit button activation inside the composer.
    event.stopPropagation();
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.type === 'keydown' && !event.repeat)
      (event.currentTarget as HTMLInputElement).form?.requestSubmit();
  }

  async function send(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    const submitted = draft;
    const text = submitted.trim();
    const quote = replyingTo;
    const seat = composer;
    if (!seat || !session || !text || sending || reconnecting) return;
    sending = true;
    sendError = null;
    stickToBottom = true;
    try {
      await sendMessage('sesh:chat', { ...seat, text, ...(quote ? { replyTo: quote.id } : {}) });
      if (composer !== seat) return;
      // Only remove text this request delivered. Edits made while it was in
      // flight belong to the next draft, including when delivery fails.
      if (draft.startsWith(submitted)) draft = draft.slice(submitted.length);
      if (replyingTo === quote) replyingTo = null;
    } catch (error) {
      if (composer === seat) sendError = toUserError(error, 'S01');
    } finally {
      if (composer === seat) {
        sending = false;
        if (document.hasFocus() && document.activeElement?.closest('form') === input?.form)
          input?.focus({ preventScroll: true });
      }
    }
  }

  const messageTime = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

  function startsGroup(index: number): boolean {
    const entry = entries[index]!;
    const previous = entries[index - 1];
    return (
      entry.kind !== 'message' ||
      previous?.kind !== 'message' ||
      // Two people can share a name; lobby viewers (no member id) differ by name.
      previous.from !== entry.from ||
      previous.name !== entry.name ||
      entry.at - previous.at > 120_000
    );
  }
</script>

{#if session}
  {#if panelShown}
    <section class="panel" class:docked aria-label="WatchSesh chat">
      <button type="button" class="resize-handle" aria-label="Resize chat"
        onpointerdown={beginDrag} onpointermove={moveDrag} onpointerup={endDrag} onpointercancel={endDrag}
        onkeydown={(event) => { if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); postGesture({ kind: 'resize', dx: event.key === 'ArrowLeft' ? -20 : 20, dy: 0, done: true }); } }}></button>
      <SessionHeader {room} me={session.memberId} code={session.code} {reconnecting}
        chatPing={soundPreferences.current.chat} {movieVolume} onvolume={changeMovieVolume}
        onpeople={() => peopleOpen = true} onprofile={openProfile} onhide={closePanel}
        oncontinued={() => input?.focus({ preventScroll: true })} />

      {#if viewingProfile}<ProfileCard onremove={!reconnecting && viewedMember && room?.hostId === session?.memberId && viewedMember.id !== session?.memberId ? () => sendMessage('sesh:remove', { memberId: viewedMember!.id }) : undefined} name={viewedMember?.name ?? viewingProfile.name} avatar={viewedMember?.avatar ?? null} color={viewedMember?.avatarColor ?? null} status={!viewedMember ? viewingProfile.id === null ? 'Profile unavailable' : 'Left the sesh' : viewedMember.dropped ? 'Away from the sesh' : 'Watching with you'} host={!!viewedMember && viewedMember.id === room?.hostId} onclose={() => viewingProfile = null} />{/if}
      {#if peopleOpen}<PeopleList {members} playerLimit={room?.playerLimit} me={session?.memberId} hostId={room?.hostId} onclose={() => peopleOpen = false} onopen={(id, name) => { peopleOpen = false; openProfile(id, name); }} />{/if}
      {#if editingProfile && me}<ProfileEditor {reconnecting} name={me.name} avatar={me.avatar ?? null} color={me.avatarColor ?? null} onclose={() => editingProfile = false} />{/if}

      {#if controlled && reloadHint}
        <p class="banner" role="status" transition:slide>YouTube hasn’t confirmed the video yet. If the ad has finished, reload this tab to sync again.</p>
      {/if}

      {#if playRefused}
        <p class="banner" role="status" transition:slide>Click the video to start watching with everyone.</p>
      {/if}

      {#if away}
        <p class="banner away-banner" role="status" transition:slide>
          <span>You're away from {showName}.</span>
          <button type="button" class="away-link raised" disabled={returning} onclick={backToShow}>Go back</button>
        </p>
      {/if}

      <ol class="messages" bind:this={list} aria-live="polite">
        {#each entries as entry, index (entry.id)}
          <!-- The item is the each block's own child, so only new arrivals rise in. -->
          <li
            class={entry.kind === 'activity'
              ? 'activity'
              : ['message', entry.from === session.memberId && 'mine', startsGroup(index) && 'group-start']}
            in:rise
          >
            {#if entry.kind === 'activity'}
              {entry.text}
            {:else}
              {@const author = members.find(member => member.id === entry.from)}
              <span class="message-avatar"><ProfileAvatar name={author?.name ?? entry.name} avatar={author?.avatar} color={author?.avatarColor} host={!!author && author.id === room?.hostId} size={26} label={entry.from === session.memberId ? 'Edit your profile' : `View ${entry.name}’s profile`} onclick={() => openProfile(entry.from, entry.name)} /></span>
              {#if startsGroup(index)}
                <div class="meta">
                  <strong>{entry.from === session.memberId ? 'You' : entry.name}</strong>{#if room?.hostId && entry.from === room.hostId}<span class="host">Host</span>{/if}
                  <time datetime={new Date(entry.at).toISOString()}>{messageTime.format(entry.at)}</time>
                </div>
              {/if}
              <p>
                {#if entry.replyTo}<span class="quoted-message"><strong>{quotedMine(entry.replyTo) ? 'You' : entry.replyTo.name}</strong><span>{entry.replyTo.text}</span></span>{/if}
                <button type="button" class="message-text" aria-label={mine(entry.from) ? `Reply to your message: ${entry.text}` : `Reply to ${entry.name}: ${entry.text}`} onclick={() => replyToMessage(entry)}>{entry.text}</button>
              </p>
            {/if}
          </li>
        {/each}
      </ol>

      <form onsubmit={send}>
        {#if replyingTo}
          <div class="reply-preview" transition:slide><div><strong>{replyingTo.mine ? 'Replying to yourself' : `Replying to ${replyingTo.name}`}</strong><span>{replyingTo.text}</span></div><button type="button" class="icon quiet" aria-label="Cancel reply" onclick={() => replyingTo = null}><X size={14} aria-hidden="true" /></button></div>
        {/if}
        {#if sendError}
          <p class="error" role="alert" transition:slide>
            {sendError.message}
          </p>
        {/if}
        <div class="composer">
          <input
            bind:this={input}
            bind:value={draft}
            type="text"
            maxlength={MAX_MESSAGE_LENGTH}
            autocomplete="off"
            placeholder={reconnecting ? 'Reconnecting…' : 'Message the sesh'}
            onkeydown={composerKey}
            onkeyup={composerKey}
            aria-label="Message"
          />
          <button
            class="send"
            type="submit"
            aria-label="Send"
            disabled={!draft.trim() || sending || reconnecting}
          >
            <ArrowUp size={16} strokeWidth={2.25} aria-hidden="true" />
          </button>
        </div>
      </form>
    </section>
  {/if}
  {#if !panelShown && away}
    <div bind:this={compact} class="away" in:rise={{ y: 8 }}>
      <button type="button" class="away-chat quiet" aria-label={unread ? `Show chat, ${unread} new` : 'Show chat'} onclick={() => setOpen(true)}>
        <MessageCircle size={18} strokeWidth={1.75} aria-hidden="true" />
        {#if unread}
          {#key unread}
            <span class="badge" aria-hidden="true" in:pop={{ from: 0.7 }}>{unread > 9 ? '9+' : unread}</span>
          {/key}
        {/if}
      </button>
      <button type="button" class="away-back" disabled={returning} onclick={backToShow}>
        {#if returning}<LoaderCircle class="spin" size={16} strokeWidth={2} aria-hidden="true" />{/if}
        <span>Back to {showName}</span>
      </button>
    </div>
  {:else if !panelShown && playRefused}
    <!-- Clicks pass through the hint to the video, which is what lets it start. -->
    <p bind:this={compact} class="hint" role="status" in:pop={{ from: 0.9 }}>
      <span class="hint-icon" aria-hidden="true"><Play size={16} fill="currentColor" strokeWidth={0} /></span>
      Click to start watching
    </p>
  {/if}
{:else if endedMessage}
  <div
    bind:this={compact}
    class="toast"
    role="status"
    in:rise={{ y: -8 }}
    out:sink={{ y: -4 }}
    {@attach () => {
      toastShown = true;
      return () => (toastShown = false);
    }}
  >
    <span>{ended?.message}</span>
    <button type="button" class="icon quiet" aria-label="Dismiss" onclick={() => (endedMessage = null)}>
      <Minus size={14} strokeWidth={2} aria-hidden="true" />
    </button>
  </div>
{:else if showStart && startPhase !== 'idle'}
    <section class={['panel', 'setup-panel', docked && 'docked']} aria-label="Watch together">
      <header>
        <div class="title"><img class="wordmark" src="/images/logo-wordmark.svg" alt="WatchSesh" /></div>
        <div class="header-controls">
          <button class="icon quiet theme-toggle" type="button" aria-label={theme.dark ? 'Switch to light mode' : 'Switch to dark mode'} aria-pressed={theme.dark} onclick={toggleTheme}>
            {#if theme.dark}<Moon size={16} fill="currentColor" aria-hidden="true" />{:else}<Sun size={16} aria-hidden="true" />{/if}
          </button>
          <button class="icon quiet" type="button" aria-label="Close setup" disabled={startPhase === 'opening'} onclick={closePanel}><X size={16} aria-hidden="true" /></button>
        </div>
      </header>
      <div class="setup-content">
        <h2 class="retro-heading" data-lettering="Watch together">Watch together</h2>
        <p>Join a friend with their room code, or open your host controls to invite people to this video.</p>
        <a class="button setup-action raised tomato" href={new URL('/join', hostOrigin()).href} target="_blank" rel="noreferrer" onclick={() => { startPhase = 'idle'; }}>Join a sesh</a>
        <button type="button" class="setup-action raised" disabled={startPhase === 'opening'} onclick={hostVideo}>{startPhase === 'opening' ? 'Opening…' : 'Host this video'}</button>
        {#if startError}<p role="alert">{startError.message}</p>{/if}
      </div>
    </section>
{/if}

<style>
  /* The page is a frame on the watch page: transparent, so only the panel,
     way back, hint and toast show. Raised controls (brand.css) are the ones you
     press; everything else sits flat on the paper. */
  /* Transparent in either theme; the scheme itself is pinned in theme.css. */
  :global(html:root),
  :global(body) {
    margin: 0;
    overflow: hidden;
    background: transparent;
  }

  * {
    box-sizing: border-box;
    margin: 0;
  }

  button,
  input {
    font: inherit;
    color: inherit;
  }

  button {
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
  }

  .panel,
  .toast,
  .away,
  .hint {
    font-family: var(--font-body);
    font-size: 14px;
    font-weight: var(--weight-reading);
    line-height: 1.4;
    color: var(--text);
    -webkit-font-smoothing: antialiased;
  }

  /* The watch page sizes and places the frame (see overlay/mount.ts) and
     blurs the video behind it; the panel fills it. */
  .panel {
    position: fixed;
    inset: 0;
    display: flex;
    flex-direction: column;
    border: 2px solid var(--edge);
    border-radius: 20px;
    background: var(--card);
    overflow: hidden;
    container-type: inline-size;
  }

  /* Docked: a full-height sidebar beside the narrowed player. */
  .panel.docked {
    border-width: 0 0 0 2px;
    border-radius: 0;
  }

  .resize-handle {
    position: absolute;
    z-index: 2;
    left: 0;
    top: 0;
    bottom: 0;
    width: 8px;
    padding: 0;
    border: 0;
    background: transparent;
    cursor: ew-resize;
    touch-action: none;
  }
  .resize-handle::after {
    content: '';
    position: absolute;
    left: 2px;
    top: 50%;
    width: 3px;
    height: 36px;
    border-radius: 4px;
    background: var(--muted);
    opacity: 0.5;
    translate: 0 -50%;
    transition: opacity var(--hover) var(--ease-out), height var(--hover) var(--ease-out);
  }
  .resize-handle:is(:hover, :focus-visible, :active)::after {
    opacity: 1;
    height: 52px;
  }
  .resize-handle:focus-visible {
    outline-offset: -2px;
  }

  /* The out-of-session setup keeps its small two-button header. */
  header {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 14px 10px 10px 16px;
  }
  .title {
    display: flex;
    flex: 1;
    align-items: center;
    min-width: 124px;
  }
  .wordmark {
    display: block;
    width: 112px;
    max-width: 100%;
    height: auto;
    object-fit: contain;
    object-position: left;
  }
  .header-controls {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .icon {
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    width: var(--icon-control-size);
    height: var(--icon-control-size);
    padding: 0;
    border-radius: 50%;
  }
  .theme-toggle {
    color: var(--marigold);
  }
  .banner {
    padding: 10px 16px;
    border-top: 1px solid var(--line);
    font-size: 13px;
    line-height: 1.5;
    color: var(--muted);
  }
  .away-banner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    color: var(--text);
  }
  .away-link {
    flex: none;
    padding: 4px 12px;
    border-radius: 10px;
    font-weight: 700;
    --raise-x: 2px;
    --raise-y: 2px;
  }

  /* Messages: flat bubbles, yours colored and everyone else's plain. */
  .messages {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    list-style: none;
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 8px 16px 12px;
    overscroll-behavior: contain;
    /* A long name wraps instead of running off the panel. */
    overflow-wrap: anywhere;
    scrollbar-width: thin;
    scrollbar-color: var(--sunk-2) transparent;
  }
  .activity {
    align-self: center;
    margin: 8px 0;
    font-size: 12px;
    color: var(--muted);
    text-align: center;
  }
  .message {
    display: grid;
    grid-template-columns: 26px minmax(0, 1fr);
    column-gap: 8px;
  }
  .message.group-start {
    margin-top: 10px;
  }
  .message-avatar {
    grid-column: 1;
    grid-row: 1 / span 2;
    display: inline-flex;
    width: 26px;
    height: 26px;
  }
  .meta,
  .message p {
    grid-column: 2;
    min-width: 0;
  }
  .meta {
    display: flex;
    align-items: baseline;
    gap: 6px;
    font-size: 12px;
    color: var(--muted);
  }
  .meta strong {
    font-weight: 700;
    color: var(--text);
  }
  .meta .host {
    flex: none;
    font-weight: 600;
  }
  .meta time {
    flex: none;
  }
  .message p {
    justify-self: start;
    width: fit-content;
    max-width: 100%;
    margin-top: 3px;
    padding: 7px 12px;
    border-radius: 4px 16px 16px 16px;
    background: var(--bubble);
    color: var(--text);
    font-size: 14px;
    line-height: 1.45;
  }
  .message.mine p {
    --muted: var(--bubble-mine-muted);
    background: var(--bubble-mine);
  }
  .message-text {
    display: block;
    max-width: 100%;
    padding: 0;
    border: 0;
    background: none;
    font: inherit;
    text-align: left;
    white-space: pre-wrap;
  }
  .quoted-message {
    display: grid;
    gap: 2px;
    margin: 0 0 6px;
    padding: 2px 8px;
    border-left: 2px solid currentColor;
    font-size: 12px;
    color: var(--muted);
  }
  .quoted-message span,
  .reply-preview span {
    overflow: hidden;
  }
  .quoted-message span {
    display: -webkit-box;
    -webkit-line-clamp: 3;
    line-clamp: 3;
    -webkit-box-orient: vertical;
  }

  /* Composer */
  form {
    padding: 10px 12px 12px;
    border-top: 1px solid var(--line);
  }
  .error {
    margin-bottom: 8px;
    font-size: 13px;
    color: var(--danger);
  }
  .reply-preview {
    display: flex;
    align-items: start;
    gap: 8px;
    margin-bottom: 10px;
    padding: 8px 10px;
    border-left: 3px solid var(--tomato);
    border-radius: 0 10px 10px 0;
    background: var(--sunk);
    font-size: 12px;
    color: var(--muted);
  }
  .reply-preview div {
    display: grid;
    flex: 1;
    gap: 3px;
    min-width: 0;
  }
  .reply-preview span {
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .reply-preview .icon {
    width: 24px;
    height: 24px;
  }
  .composer {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 4px 4px 4px 14px;
    border-radius: 999px;
    background: var(--paper);
    transition: box-shadow var(--hover) var(--ease-out);
  }
  .composer:focus-within {
    box-shadow: 0 0 0 2px var(--tomato), 0 0 0 5px var(--tomato-glow);
  }
  .composer input {
    flex: 1;
    min-width: 0;
    height: 32px;
    border: 0;
    background: none;
    font-size: 14px;
  }
  .composer input:focus-visible {
    outline: none;
  }
  .composer input::placeholder {
    color: var(--muted);
  }
  .send {
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    width: 32px;
    height: 32px;
    border: 0;
    border-radius: 50%;
    background: var(--tomato);
    color: var(--on-tomato);
    transition:
      scale var(--release) var(--ease-spring),
      background-color var(--hover) var(--ease-out);
  }
  .send:not(:disabled):hover {
    background: var(--tomato-hover);
  }
  .send:not(:disabled):active {
    scale: 0.88;
    transition-duration: var(--press-in);
  }
  /* Rests small and quiet until there is something to send. */
  .send:disabled {
    background: var(--sunk-2);
    color: var(--muted);
    cursor: default;
    scale: 0.88;
  }

  /* On the watch page: the way back, hints and toasts. */
  .toast,
  .away,
  .hint {
    position: fixed;
    top: var(--frame-padding);
    width: max-content;
  }
  .badge {
    position: absolute;
    top: -4px;
    right: -4px;
    min-width: 18px;
    height: 18px;
    padding: 0 5px;
    border-radius: 999px;
    background: var(--tomato);
    color: var(--on-tomato);
    font-size: 11px;
    font-weight: 700;
    line-height: 18px;
    text-align: center;
  }

  /* Off the watch page: chat on the left, the way back on the right, as one pill. */
  .away {
    left: var(--frame-padding);
    display: flex;
    align-items: center;
    gap: 4px;
    max-width: min(420px, calc(100vw - var(--frame-padding) * 2));
    padding: 4px;
    border: 2px solid var(--edge);
    border-radius: 999px;
    background: var(--card);
    box-shadow: var(--raise-x) var(--raise-y) 0 var(--edge);
  }
  .away-chat {
    position: relative;
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    width: 40px;
    height: 40px;
    border-radius: 50%;
  }
  .away-back {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    height: 40px;
    padding: 0 16px;
    border: 0;
    border-radius: 999px;
    background: var(--tomato);
    color: var(--on-tomato);
    font-weight: 700;
    transition: background-color var(--hover) var(--ease-out), scale var(--release) var(--ease-spring);
  }
  .away-back:not(:disabled):hover {
    background: var(--tomato-hover);
  }
  .away-back:not(:disabled):active {
    scale: 0.96;
    transition-duration: var(--press-in);
  }
  .away-back span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .away-back:disabled {
    opacity: 0.7;
    cursor: default;
  }
  .hint {
    left: var(--frame-padding);
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 6px 18px 6px 6px;
    border: 2px solid var(--edge);
    border-radius: 999px;
    background: var(--card);
    box-shadow: var(--raise-x) var(--raise-y) 0 var(--edge);
    font-size: 15px;
    font-weight: 700;
    white-space: nowrap;
  }
  .hint-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 36px;
    height: 36px;
    border-radius: 50%;
    background: var(--tomato);
    color: var(--on-tomato);
  }
  .toast {
    left: var(--frame-padding);
    display: flex;
    align-items: center;
    gap: 12px;
    max-width: 480px;
    padding: 8px 8px 8px 18px;
    border: 2px solid var(--edge);
    border-radius: 999px;
    background: var(--card);
    box-shadow: var(--raise-x) var(--raise-y) 0 var(--edge);
  }

  /* Starting a sesh from the player: name, check, connect. */
  .setup-content {
    display: flex;
    flex-direction: column;
    gap: 20px;
    min-height: 0;
    padding: 24px 16px;
    overflow: auto;
  }
  .setup-content p {
    font-size: 14px;
    font-weight: 600;
    line-height: 1.5;
  }
  .setup-content h2 {
    font-size: 30px;
    line-height: 1.2;
  }
  .setup-action {
    padding: 12px 16px;
    border-radius: 14px;
    font-weight: 700;
  }
  :global(.spin) {
    animation: spin 0.9s linear infinite;
  }
  @keyframes spin {
    to {
      rotate: 1turn;
    }
  }

  /* Svelte transitions check this themselves (utils/motion.ts). */
  @media (prefers-reduced-motion: reduce) {
    :global(.spin) {
      animation: none;
    }
    .send,
    .away-back {
      transition: none;
    }
  }
</style>
