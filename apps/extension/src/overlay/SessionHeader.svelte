<script lang="ts">
  import { tick, onDestroy } from 'svelte';
  import { Check, Copy, Ellipsis, Link2, LogOut, Minus, Moon, Sun, X } from '@lucide/svelte';
  import copyToClipboard from 'copy-to-clipboard';
  import { toUserError, type RoomView, type UserError } from '@watchsesh/shared';
  import ProfileAvatar from '../components/ProfileAvatar.svelte';
  import HostSettings from '../components/HostSettings.svelte';
  import Switch from '../components/Switch.svelte';
  import VolumeSlider from '../components/VolumeSlider.svelte';
  import LeaveDialog from '../components/LeaveDialog.svelte';
  import { hostOrigin } from '../storage/host';
  import { fullRoomNotice } from '../utils/session-notices';
  import { sendMessage } from '../messaging';
  import { noticeSounds } from '../storage/settings';
  import { theme, toggleTheme } from '../styles/theme.svelte';
  import { onBackdrop, openModal } from '../utils/dialog';
  import { pop, rise } from '../utils/motion';
  import { adContinuation, playbackStatus } from './playback-status';

  const {
    room, me, code, reconnecting, chatPing, movieVolume, onvolume, onpeople, onprofile, onhide, oncontinued,
  }: {
    room: RoomView | null;
    me: string;
    code: string;
    reconnecting: boolean;
    chatPing: boolean;
    movieVolume: number;
    onvolume: (level: number) => void;
    onpeople: () => void;
    onprofile: (id: string) => void;
    onhide: (event: MouseEvent) => void;
    /** The continue button is about to go away. */
    oncontinued: () => void;
  } = $props();

  const members = $derived(room?.members ?? []);
  const playerLimit = $derived(room?.playerLimit ?? 4);
  const ordered = $derived([...members.filter(m => m.id === me), ...members.filter(m => m.id !== me)]);
  let width = $state(0);
  // Reserve a slot for the whole roster without squeezing the playback status.
  const slots = $derived(width <= 300 ? 2 : width < 324 ? 3 : width < 350 ? 4 : 5);
  const visible = $derived(ordered.slice(0, ordered.length > slots ? slots - 1 : slots));
  const more = $derived(members.length - visible.length);
  const status = $derived(playbackStatus(room, me, reconnecting));

  const continuation = $derived(reconnecting ? null : adContinuation(room, me));
  let continuing = $state(false);
  let refused = $state(false);
  $effect(() => { if (!continuation) refused = false; });
  async function continuePastAds(): Promise<void> {
    if (continuing || !room) return;
    continuing = true;
    try {
      await sendMessage('sesh:continue', room.timeline.seq);
      refused = false;
      oncontinued();
    } catch {
      refused = true;
    } finally {
      continuing = false;
    }
  }

  let menu = $state<'invite' | 'settings' | null>(null);
  let dialog = $state<HTMLDialogElement | null>(null);
  let inviteButton = $state<HTMLButtonElement | null>(null);
  let settingsButton = $state<HTMLButtonElement | null>(null);
  let confirmingLeave = $state(false);
  let copied = $state(false);
  let error = $state<UserError | null>(null);
  let reset: ReturnType<typeof setTimeout> | undefined;
  onDestroy(() => clearTimeout(reset));
  $effect(() => { if (menu) openModal(dialog); });

  function closeMenu(): void {
    const trigger = menu === 'invite' ? inviteButton : settingsButton;
    dialog?.close();
    menu = null;
    copied = false;
    error = null;
    clearTimeout(reset);
    void tick().then(() => { if (!confirmingLeave) trigger?.focus({ preventScroll: true }); });
  }

  async function copyInvite(): Promise<void> {
    const current = dialog;
    let ok = false;
    try {
      ok = await copyToClipboard(`${hostOrigin()}/join#room=${code}`);
    } catch {
      // The selectable code remains available if clipboard access is disabled.
    }
    if (!current?.open || current !== dialog) return;
    error = ok ? null : toUserError('E03', 'E03');
    copied = ok;
    clearTimeout(reset);
    reset = setTimeout(() => { copied = false; }, 1_500);
  }
</script>

<header bind:clientWidth={width}>
  <div class="top">
    <img class="wordmark" src="/images/logo-wordmark.svg" alt="WatchSesh" />
    <button type="button" class="raised marigold invite" bind:this={inviteButton}
      aria-haspopup="dialog" aria-expanded={menu === 'invite'} onclick={() => menu = 'invite'}>
      <Link2 size={16} aria-hidden="true" />Invite
    </button>
    <button type="button" class="icon quiet settings" bind:this={settingsButton}
      aria-label="Session settings" aria-haspopup="dialog" aria-expanded={menu === 'settings'}
      onclick={() => menu = 'settings'}>
      <Ellipsis size={19} aria-hidden="true" />
    </button>
    <button type="button" class="icon quiet" aria-label="Hide chat" onclick={onhide}>
      <Minus size={18} aria-hidden="true" />
    </button>
  </div>

  <div class="people">
    <div class="avatars" aria-label={members.map(member => member.name).join(', ')}>
      {#each visible as member (member.id)}
        <span class="avatar-slot" in:pop={{ from: 0.85, duration: 200 }}>
          <ProfileAvatar name={member.name} avatar={member.avatar} color={member.avatarColor}
            host={member.id === room?.hostId} dropped={member.dropped}
            disabled={member.id === me && reconnecting}
            label={member.id === me ? 'Edit your profile' : `View ${member.name}’s profile`}
            onclick={() => onprofile(member.id)} />
        </span>
      {/each}
      {#if more > 0}
        <button type="button" class="avatar more" data-action="people"
          aria-label={`Show everyone in this sesh, ${members.length} people`} aria-haspopup="dialog"
          onclick={onpeople}>+{more}</button>
      {/if}
    </div>
    <div class="summary">
      <div role="status" aria-atomic="true">
        {#key status.title}
          <strong in:rise={{ y: 3, duration: 180 }} title={status.title}>{status.title}</strong>
        {/key}
        {#if !continuation}<span title={status.detail}>{status.detail}</span>{/if}
      </div>
      {#if continuation}
        <!-- Takes the place of the second line, so the chat below stays put. -->
        <button type="button" class="continue" title={continuation.hint} onclick={continuePastAds}>
          {refused ? 'Couldn’t continue. Try again' : continuation.label}
        </button>
      {/if}
    </div>
  </div>
</header>

{#if menu}
  <dialog in:rise={{ y: -5, duration: 200 }} class="preferences" class:sharing={menu === 'invite'}
    tabindex="-1" bind:this={dialog} aria-labelledby="menu-title"
    oncancel={(event) => { event.preventDefault(); closeMenu(); }} onclick={onBackdrop(closeMenu)}>
    <div class="preferences-heading">
      <h2 id="menu-title">{menu === 'invite' ? 'Invite friends' : 'Session settings'}</h2>
      <button type="button" class="icon quiet" aria-label="Close" onclick={closeMenu}>
        <X size={16} aria-hidden="true" />
      </button>
    </div>
    {#if menu === 'invite'}
      <div class="room-code">Room code <strong>{code}</strong></div>
      {#if room && !reconnecting}
        <p class="capacity" role="status">
          {#if members.length >= playerLimit}
            {fullRoomNotice(hostOrigin(), playerLimit)}
          {:else}
            {members.length} of {playerLimit} viewing spots taken
          {/if}
        </p>
      {/if}
      <button type="button" class="raised marigold copy" onclick={copyInvite}>
        {#if copied}<Check size={16} aria-hidden="true" />{:else}<Copy size={16} aria-hidden="true" />{/if}
        <span aria-live="polite">{copied ? 'Link copied' : 'Copy invite link'}</span>
      </button>
      {#if error}<p role="alert">{error.message}</p>{/if}
    {:else}
      <div class="settings-body">
        <fieldset class="appearance">
          <legend>Theme</legend>
          <div class="theme-options">
            <label>
              <input type="radio" name="theme" value="light" checked={!theme.dark} onchange={() => { if (theme.dark) toggleTheme(); }} />
              <span><Sun size={16} aria-hidden="true" />Light</span>
            </label>
            <label>
              <input type="radio" name="theme" value="dark" checked={theme.dark} onchange={() => { if (!theme.dark) toggleTheme(); }} />
              <span><Moon size={16} aria-hidden="true" />Dark</span>
            </label>
          </div>
        </fieldset>
        <section class="preferences-group" aria-labelledby="sound-settings">
          <h3 id="sound-settings">Sound</h3>
          <div class="preferences-volume"><span>Video</span><VolumeSlider name="Video" value={movieVolume} onchange={onvolume} /></div>
          <div class="setting">
            <label for="chat-ping-switch"><span>Chat ping</span><small>Plays when a message arrives while you’re in another tab</small></label>
            <Switch id="chat-ping-switch" checked={chatPing} onchange={(next) => void noticeSounds.setValue({ chat: next })} />
          </div>
        </section>
        {#if room && room.hostId === me}
          <HostSettings control={room.control} passwordProtected={room.passwordProtected} disabled={reconnecting} />
        {/if}
        <button type="button" class="option quiet leave" onclick={() => { confirmingLeave = true; closeMenu(); }}>
          <LogOut size={16} aria-hidden="true" />Leave sesh
        </button>
      </div>
    {/if}
  </dialog>
{/if}
{#if confirmingLeave}
  <LeaveDialog onclose={() => {
    confirmingLeave = false;
    void tick().then(() => settingsButton?.focus({ preventScroll: true }));
  }} />
{/if}

<style>
  * { box-sizing: border-box; margin: 0; }
  button { padding: 0; font: inherit; color: inherit; -webkit-tap-highlight-color: transparent; }
  header { flex: none; display: grid; grid-template-columns: minmax(0, 1fr); gap: 14px; padding: 12px 14px 13px 16px; border-bottom: 1px solid var(--line); }
  .top, .people { display: flex; align-items: center; min-width: 0; }
  .top { gap: 6px; }
  .people { gap: 12px; min-height: 38px; }
  .wordmark { width: 112px; min-width: 0; height: 30px; object-position: left; object-fit: contain; margin-right: auto; }
  .invite, .copy, .option {
    display: flex;
    align-items: center;
    gap: 7px;
    min-height: 32px;
    border-radius: 11px;
    padding: 4px 11px;
    font-size: 13px;
    font-weight: 700;
    --raise-x: 2px;
    --raise-y: 3px;
  }
  .invite { flex: none; margin-right: 6px; }
  .icon {
    display: inline-grid;
    place-items: center;
    flex: none;
    width: var(--icon-control-size);
    height: var(--icon-control-size);
    border-radius: 11px;
  }
  .settings { background: var(--sunk); }
  .summary { min-width: 0; flex: 1; }
  .summary strong, .summary span {
    display: block;
    line-height: 19px;
    height: 19px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .summary strong { font-weight: 750; font-size: 14px; }
  .summary span { color: var(--muted); font-size: 12.5px; }
  .continue {
    display: block;
    max-width: 100%;
    height: 19px;
    border: 0;
    background: none;
    font-size: 12.5px;
    font-weight: 700;
    line-height: 19px;
    text-align: left;
    text-decoration: underline;
    text-underline-offset: 2px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    cursor: pointer;
  }
  .continue:hover { text-decoration-thickness: 2px; }
  /* Keep the avatar stack and the roster button on a single line. */
  .avatars {
    display: flex;
    flex: none;
    padding-left: 6px;
    margin-right: auto;
  }
  .avatar-slot {
    display: inline-flex;
    margin-left: -6px;
    border-radius: 50%;
    box-shadow: 0 0 0 2px var(--card);
  }
  .avatar {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: var(--icon-control-size);
    height: var(--icon-control-size);
    margin-left: -6px;
    border-radius: 50%;
    background: var(--sunk-2);
    color: var(--text);
    font-size: 11px;
    font-weight: 700;
    box-shadow: 0 0 0 2px var(--card);
  }
  /* Matches ProfileAvatar's hover and press, since it sits in the same stack. */
  .avatar.more {
    box-sizing: border-box;
    padding: 0;
    border: var(--avatar-edge) solid var(--edge);
    font-family: var(--font-body);
    font-variant-numeric: tabular-nums;
    cursor: pointer;
    transition: scale var(--release) var(--ease-spring);
  }
  .avatar.more:hover { outline: 2px solid var(--marigold); outline-offset: 1px; }
  .avatar.more:active { scale: 0.92; transition-duration: var(--press-in); }
  @media (prefers-reduced-motion: reduce) { .avatar.more:active { scale: 1; } }
  .avatar-slot:focus-within { z-index: 1; }
  .avatar-slot :global(.host-badge) {
    top: -8px;
    left: -4px;
    bottom: auto;
    right: auto;
    rotate: -16deg;
    border: none;
    background: none;
  }
  .avatar-slot :global(.host-badge svg) {
    width: 16px;
    height: 16px;
    stroke: var(--ink);
    fill: var(--marigold);
  }
  @container (max-width: 310px) {
    header { padding-inline: 12px 8px; }
    .top { gap: 3px; }
    .invite { padding-inline: 8px; gap: 4px; }
    .people { gap: 9px; }
    .summary strong { font-size: 13px; }
    .summary span { font-size: 12px; }
  }
  /* Preferences: a card that hangs from just under the header and grows
     downward, so opening the password field never moves its top edge. */
  .preferences {
    position: fixed;
    inset: 0;
    display: flex;
    flex-direction: column;
    gap: 20px;
    width: min(340px, calc(100% - 32px));
    height: fit-content;
    max-height: calc(100% - 88px);
    margin: 64px auto auto;
    padding: 18px;
    overflow: auto;
    overscroll-behavior: contain;
    border: 2px solid var(--edge);
    border-radius: 18px;
    background: var(--card);
    color: var(--text);
    box-shadow: 5px 6px 0 var(--edge);
    font-size: 13px;
  }
  .preferences::backdrop {
    background: var(--scrim);
  }
  .preferences-heading {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: -6px;
  }
  .preferences-heading h2 {
    font-size: 17px;
    font-weight: 800;
  }
  .preferences:not(.sharing) {
    --tray-top: clamp(14px, calc(100dvh - 510px), 64px);
    --gutter: clamp(12px, 5vw, 18px);
    margin-top: var(--tray-top);
    max-height: calc(100dvh - var(--tray-top) - 16px);
    padding: 0;
    gap: 0;
    overflow: hidden;
  }
  .preferences:not(.sharing) .preferences-heading {
    flex: none;
    padding: 12px var(--gutter) 10px;
    margin: 0;
  }
  .settings-body {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    grid-auto-rows: max-content;
    min-height: 0;
    gap: 14px;
    padding: 2px var(--gutter) 14px;
    overflow-y: auto;
    overscroll-behavior: contain;
    scrollbar-width: thin;
    scrollbar-color: var(--muted) transparent;
    scroll-padding-block: 12px;
  }
  .appearance { min-width: 0; border: 0; padding: 0; }
  .appearance legend, .preferences-group h3 {
    padding: 0;
    font-size: 12px;
    font-weight: 700;
    color: var(--muted);
  }
  .theme-options {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 4px;
    margin-top: 8px;
    padding: 4px;
    border-radius: 14px;
    background: var(--sunk);
  }
  .theme-options label { position: relative; }
  .theme-options input {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    opacity: 0;
    cursor: pointer;
  }
  .theme-options span {
    display: flex;
    justify-content: center;
    align-items: center;
    gap: 7px;
    min-height: 34px;
    border: 1.5px solid transparent;
    border-radius: 10px;
    color: var(--muted);
    font-weight: 700;
    transition: background-color var(--hover) var(--ease-out), color var(--hover) var(--ease-out);
  }
  .theme-options input:not(:checked):hover + span { background: var(--hover-fill); color: var(--hover-text); }
  .theme-options input:checked + span {
    border-color: var(--ink);
    background: var(--marigold);
    color: var(--ink);
    box-shadow: 1px 2px 0 var(--ink);
  }
  .theme-options input:focus-visible + span { outline: 2px solid var(--text); outline-offset: 2px; }
  .preferences-group, .settings-body :global(.host) {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding-top: 12px;
    border-top: 1px solid var(--line);
  }
  .preferences-volume {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    align-items: center;
    gap: 12px;
    font-weight: 600;
  }
  .leave {
    justify-content: center;
    min-height: 38px;
    border: 1px solid var(--line);
    color: var(--danger);
  }
  .leave:not(:disabled):hover { color: var(--on-tomato); background: var(--tomato-deep); }
  .sharing { gap: 16px; padding: 12px 14px 16px; }
  .room-code { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 18px; color: var(--muted); }
  .room-code strong { font: 700 15px var(--font-mono); letter-spacing: 0.05em; color: var(--text); user-select: all; }
  .capacity { margin-top: -8px; color: var(--muted); }
  .copy { justify-content: center; min-height: 36px; }
  [role="alert"] { color: var(--danger); }
</style>
