<script lang="ts">
  import { Check, Copy, LoaderCircle, MessageCircle, Settings2, X } from '@lucide/svelte';
  import { hostOrigin } from '../storage/host';
  import copyToClipboard from 'copy-to-clipboard';
  import { ERRORS, SERVICES, toUserError, type UserError } from '@watchsesh/shared';
  import ProfileAvatar from '../components/ProfileAvatar.svelte';
  import HostSettings from '../components/HostSettings.svelte';
  import { onBackdrop, openModal } from '../utils/dialog';
  import { rise, sink } from '../utils/motion';
  import ProfileCard from '../components/ProfileCard.svelte';
  import ProfileEditor from '../components/ProfileEditor.svelte';
  import ErrorCode from '../components/ErrorCode.svelte';
  import LeaveDialog from '../components/LeaveDialog.svelte';
  import { sendMessage } from '../messaging';
  import type { SeshState } from '../sesh/state';
  import { showTitle } from '../utils/media-title';

  const { sesh }: { sesh: SeshState } = $props();

  const room = $derived(sesh.link === 'live' ? sesh.room : null);
  const playerLimit = $derived(room?.playerLimit ?? 4);
  const me = $derived(sesh.membership?.memberId ?? null);
  // Someone who dropped out keeps their spot for a while but isn't watching.
  const watching = $derived(room ? room.members.filter((member) => !member.dropped).length : 0);
  let copied = $state(false);
  let editingProfile = $state(false);
  let viewingProfile = $state<string | null>(null);
  const viewedMember = $derived(room?.members.find(person => person.id === viewingProfile));
  const profile = $derived(room?.members.find(person => person.id === me));
  let copyError = $state(false);
  let busy: 'chat' | null = $state(null);
  // Leaving asks first, as it does in the chat.
  let confirmingLeave = $state(false);
  let settingsOpen = $state(false);
  let settingsDialog = $state<HTMLDialogElement | null>(null);
  $effect(() => { if (settingsOpen) openModal(settingsDialog); });
  const isHost = $derived(room !== null && room.hostId === me);
  let failed: UserError | null = $state(null);

  async function copyInvite(): Promise<void> {
    if (!room) return;
    copyError = !(await copyToClipboard(`${hostOrigin()}/join#room=${room.code}`));
    if (copyError) return;
    copied = true;
    setTimeout(() => (copied = false), 1_500);
  }

  async function act(action: 'chat', work: () => Promise<void>): Promise<void> {
    busy = action;
    failed = null;
    try {
      await work();
    } catch (error) {
      failed = toUserError(error, 'S01');
    } finally {
      busy = null;
    }
  }
</script>

<header>
  {#if room}
    {@const service = SERVICES[room.service]}
    {#if room.service === 'netflix' || room.service === 'youtube'}
      <img class="service" src={room.service === 'youtube' ? '/services/youtube.png' : '/services/netflix.ico'} alt={service.name} />
    {:else}
      <span class="service letter" role="img" aria-label={service.name} style:background={service.brand.color} style:color={service.brand.onColor}>{service.brand.letter}</span>
    {/if}
  {:else}
    <img class="service" src="/48.png" alt="" />
  {/if}
  <div class="heading">
    <p class="title">{room ? showTitle(room.timeline.title, 'Picking something to watch', room.service) : 'WatchSesh'}</p>
    <p class="detail">{room ? 'Your sesh' : 'Reconnecting…'}</p>
  </div>
  {#if isHost}
    <button type="button" class="settings quiet" aria-label="Sesh settings" aria-expanded={settingsOpen} onclick={() => (settingsOpen = true)}>
      <Settings2 size={18} absoluteStrokeWidth strokeWidth={1.5} aria-hidden="true" />
    </button>
  {/if}
</header>

<main>
  {#if room}
    <div class="rise body">
      <section class="invite" aria-label="Invite">
        <p class="label">Invite code</p>
        <p class="code">{room.code}</p>
        <button type="button" class="button raised marigold" onclick={copyInvite}>
          {#if copied}
            <Check size={14} strokeWidth={2.25} aria-hidden="true" /> <span aria-live="polite">Invite link copied</span>
          {:else}
            <Copy size={14} strokeWidth={1.75} aria-hidden="true" /> <span aria-live="polite">Copy invite link</span>
          {/if}
        </button>
        {#if room.members.length >= playerLimit}
          <p class="full" role="status">All {playerLimit} spots are taken. The link still opens the website chat.</p>
        {/if}
        {#if copyError}
          <p class="error rise" role="alert">{ERRORS.E03.message} <ErrorCode code="E03" /></p>
        {/if}
      </section>
      <section aria-labelledby="members">
        <p id="members" class="label">
          <span>{room.members.length === 1 ? 'Just you so far' : watching <= 1 ? 'Just you right now' : `${watching} watching`}</span>
          <span>{room.members.length} / {playerLimit} spots</span>
        </p>
        <ul class:crowded={room.members.length > 4}>
          {#each room.members as person (person.id)}
            <li class:dropped={person.dropped}>
              <ProfileAvatar name={person.name} avatar={person.avatar} color={person.avatarColor} size={32} host={person.id === room.hostId} dropped={person.dropped} label={person.id === me ? 'Edit your profile' : `View ${person.name}’s profile`} onclick={() => { if (person.id === me) editingProfile = true; else viewingProfile = person.id; }} />
              <span class="member-name" title={person.name}>{person.name}</span>{#if person.id === me}<span class="you">you</span>{:else if person.dropped}<span class="you">away</span>{/if}
            </li>
          {/each}
        </ul>
      </section>
    </div>
  {:else}
    <div class="rise waiting">
      <LoaderCircle class="spin" size={16} strokeWidth={2} aria-hidden="true" />
      <div>
        <p class="strong">Reconnecting to your sesh</p>
        <p class="detail">This happens by itself once your connection is back, and playback catches up.</p>
      </div>
    </div>
  {/if}
</main>

<footer>
  {#if room}
    <button
      type="button"
      class="button raised tomato"
      disabled={busy !== null}
      onclick={() =>
        act('chat', async () => {
          await sendMessage('sesh:open-chat', undefined);
          window.close();
        })}
    >
      <MessageCircle size={16} strokeWidth={1.75} aria-hidden="true" /> Open chat{room ? ` on ${SERVICES[room.service].name}` : ''}
    </button>
  {/if}
  <button type="button" class="button raised danger" disabled={busy !== null} onclick={() => (confirmingLeave = true)}>
    Leave sesh
  </button>
  {#if confirmingLeave}<LeaveDialog onclose={() => (confirmingLeave = false)} />{/if}
  {#if failed}
    <p class="error rise" role="alert">{failed.message} <ErrorCode code={failed.code} /></p>
  {/if}
</footer>

{#if settingsOpen && room}
  <dialog class="sheet" tabindex="-1" bind:this={settingsDialog} aria-labelledby="sesh-settings-title" in:rise|global={{ y: 8 }} out:sink|global={{ y: 4 }} oncancel={(event) => { event.preventDefault(); settingsOpen = false; }} onclick={onBackdrop(() => (settingsOpen = false))}>
    <div class="sheet-heading">
      <h2 id="sesh-settings-title">Sesh settings</h2>
      <button type="button" class="settings quiet" aria-label="Close settings" onclick={() => (settingsOpen = false)}><X size={16} aria-hidden="true" /></button>
    </div>
    <HostSettings control={room.control} passwordProtected={room.passwordProtected} />
  </dialog>
{/if}
{#if viewedMember}<ProfileCard code={room?.code} memberId={viewedMember.id} onremove={room?.hostId === me && viewedMember.id !== me ? () => sendMessage('sesh:remove', { memberId: viewedMember!.id }) : undefined} name={viewedMember.name} avatar={viewedMember.avatar ?? null} color={viewedMember.avatarColor ?? null} status={viewedMember.dropped ? 'Away from the sesh' : 'Watching with you'} host={viewedMember.id === room?.hostId} inCall={!!viewedMember.call} muted={viewedMember.call?.muted ?? false} video={!!viewedMember.call?.video} onclose={() => viewingProfile = null} />{/if}
{#if editingProfile && profile}<ProfileEditor name={profile.name} avatar={profile.avatar ?? null} color={profile.avatarColor ?? null} onclose={() => editingProfile = false} />{/if}

<style>
  .settings {
    flex: none;
    display: grid;
    place-items: center;
    width: 32px;
    height: 32px;
    padding: 0;
    border-radius: 10px;
  }
  /* Settings open over the popup, so the popup never changes size under them. */
  .sheet {
    width: calc(100% - 32px);
    height: fit-content;
    max-height: calc(100% - 32px);
    margin: 16px auto auto;
    padding: 16px;
    overflow: auto;
    border: 2px solid var(--edge);
    border-radius: 18px;
    background: var(--card);
    color: var(--text);
    box-shadow: 5px 6px 0 var(--edge);
    font-size: 13px;
  }
  .sheet::backdrop {
    background: var(--scrim);
  }
  .sheet-heading {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 14px;
  }
  .sheet-heading h2 {
    margin: 0;
    font-size: 17px;
    font-weight: 800;
  }
  header {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 48px;
    padding: 10px 16px;
    border-bottom: 1px solid var(--line);
  }
  .service {
    display: grid;
    flex: none;
    place-items: center;
    width: 24px;
    height: 24px;
    object-fit: contain;
  }
  .letter {
    width: 20px;
    height: 20px;
    margin: 2px;
    border-radius: 5px;
    font-size: 11px;
    font-weight: 700;
    line-height: 1;
  }
  .heading {
    min-width: 0;
    flex: 1;
    line-height: 1.25;
  }
  .title {
    overflow: hidden;
    font-size: 15px;
    font-weight: 600;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .detail {
    font-size: 13px;
    color: var(--muted);
  }
  main {
    min-height: 0;
    flex: 1;
    overflow-y: auto;
    padding: 16px;
  }
  .body {
    display: flex;
    flex-direction: column;
    gap: 16px;
  }
  .invite {
    display: flex;
    flex-direction: column;
    padding: 16px;
    border-radius: 16px;
    background: var(--card);
    text-align: center;
  }
  .code {
    margin: 4px 0 12px;
    font-family: var(--font-mono);
    font-size: 24px;
    font-weight: 500;
    letter-spacing: 0.12em;
  }
  .full { margin-top: 10px; color: var(--muted); font-size: 13px; }
  .invite .error {
    margin-top: 8px;
  }
  #members { display: flex; justify-content: space-between; font-variant-numeric: tabular-nums; }
  ul {
    display: flex;
    flex-direction: column;
    gap: 12px;
    margin: 12px 0 0;
    padding: 0;
    list-style: none;
  }
  .crowded {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px 14px;
  }
  .crowded li { gap: 8px; }
  .crowded .you { margin-left: 0; font-size: 12px; }
  li {
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 12px;
  }
  .dropped .member-name { color: var(--muted); }
  .member-name {
    min-width: 0;
    font-size: 14px;
    font-weight: 600;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .you { flex: none; font-size: 13px; font-weight: 500; color: var(--muted); margin-left: -4px; }
  .waiting {
    display: flex;
    align-items: flex-start;
    gap: 12px;
  }
  .waiting :global(svg) {
    flex: none;
    margin-top: 2px;
    color: var(--muted);
  }
  .strong {
    font-weight: 600;
  }
  footer {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 16px;
    border-top: 1px solid var(--line);
  }
</style>
