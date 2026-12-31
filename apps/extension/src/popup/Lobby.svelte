<script lang="ts" module>
  import type { ServiceId } from '@watchsesh/shared';

  /** The tab the popup was opened over. */
  export type ActiveTab = {
    id: number;
    title: string;
    service: ServiceId | null;
    watching: boolean;
    /** On a service, but loaded before WatchSesh was installed or updated. */
    stale: boolean;
  };
</script>

<script lang="ts">
  import { onMount, tick, untrack } from 'svelte';
  import { LoaderCircle } from '@lucide/svelte';
  import { browser } from 'wxt/browser';
  import {
    NAME_MAX,
    friendlyName,
    readSeshCode,
    toUserError,
    type UserError,
  } from '@watchsesh/shared';
  import PasswordInput from '../components/PasswordInput.svelte';
  import { hostOrigin } from '../storage/host';
  import { pairingUrl } from '../storage/host-policy';
  import { sendMessage } from '../messaging';
  import type { Rejoin } from '../sesh/state';
  import { showTitle } from '../utils/media-title';

  type Props = { tab: ActiveTab; name: string | null; rejoin: Rejoin | null; onSwitchHost: (link: string) => void };
  const { tab, name: saved, rejoin, onSwitchHost }: Props = $props();
  const origin = hostOrigin();

  let password = $state('');
  let invite = $state('');
  // Nobody is asked for a name before their first sesh: a friendly one is
  // offered, and it can be changed here or from the profile later.
  let name = $state(untrack(() => saved ?? friendlyName()));
  let askName = $state(false);
  // Sent along whenever it isn't the saved one yet.
  const newName = $derived(name.trim() !== saved ? { name: name.trim() } : {});
  let tried = $state(false);
  let busy: 'rejoin' | 'join' | 'start' | null = $state(null);
  let failed = $state<{ action: 'rejoin' | 'join' | 'start'; error: UserError } | null>(null);
  let inviteField: HTMLInputElement | null = $state(null);
  let nameField: HTMLInputElement | null = $state(null);
  let rejoinButton: HTMLButtonElement | null = $state(null);

  // Only a field someone is about to type in is focused on open. With a sesh
  // to go back to, nothing is, so the rejoin button isn't ringed before it is used.
  onMount(() => { if (!rejoinButton) inviteField?.focus(); });

  const parsedLink = $derived(pairingUrl(invite, __PAIR_LOOPBACK__));
  const otherHost = $derived(parsedLink && parsedLink.origin !== origin);
  const code = $derived(otherHost || (/[/:?#]/.test(invite) && !parsedLink) ? null : readSeshCode(invite));
  const problem = $derived(
    !tried || otherHost ? null
      : !code ? 'Paste the invite link or the 10-character code.'
      : !name.trim() ? 'Choose the name everyone will see.'
      : null,
  );
  const canStart = $derived(tab.service !== null && tab.watching);
  const needsPassword = $derived(failed?.action === 'join' && failed.error.code === 'J15');
  // A failed join clears the saved offer before its reply reaches the popup.
  // Only a new offer or an edited invite supersedes the submitted code.
  const offeredCode = $derived(rejoin?.code);
  let inviteRevision = 0;
  $effect(() => {
    if (offeredCode) inviteRevision++;
  });

  async function act(action: 'rejoin' | 'join' | 'start', work: () => Promise<void>): Promise<void> {
    const revision = inviteRevision;
    const requested = action === 'rejoin' ? offeredCode : null;
    const fromInvite = document.activeElement === inviteField;
    if (requested) tried = false;
    busy = action;
    failed = null;
    try {
      await work();
      window.close();
    } catch (error) {
      if (action !== 'start' && revision !== inviteRevision) return;
      const reason = toUserError(error, 'S01');
      if (action !== 'start' && reason.code === 'J15') {
        if (requested) invite = requested;
        password = '';
        failed = { action: 'join', error: reason };
      } else if (requested && (reason.code === 'J01' || reason.code === 'J08')) {
        failed = { action, error: { ...reason, message: `${reason.message} Ask the host for a fresh invite.` } };
      } else failed = { action, error: reason };
      if (requested || needsPassword) {
        await tick();
        if (revision !== inviteRevision || !inviteField?.isConnected) return;
        if (document.activeElement !== document.body && !(fromInvite && document.activeElement === inviteField)) return;
        if (needsPassword) inviteField.form?.querySelector<HTMLInputElement>('#join-password')?.focus();
        else inviteField.focus();
      }
    } finally {
      busy = null;
    }
  }

  function join(event: SubmitEvent): void {
    event.preventDefault();
    tried = true;
    if (!code || !name.trim() || busy) return;
    void act('join', () =>
      sendMessage('popup:join', { origin, code, tabId: tab.id, ...(password ? { password } : {}), ...newName }),
    );
  }

  function editInvite(event: Event & { currentTarget: HTMLInputElement }): void {
    inviteRevision++;
    const input = event.currentTarget.value;
    const url = pairingUrl(input, __PAIR_LOOPBACK__);
    invite = url?.origin === origin ? readSeshCode(input) ?? input : input;
    password = '';
    failed = null;
    tried = false;
  }

  function hostVideo(): void {
    void act('start', () => sendMessage('sesh:host-video', { tabId: tab.id }));
  }

  // The page then loads with WatchSesh on it.
  function reloadTab(): void {
    void browser.tabs.reload(tab.id).catch(() => undefined);
    window.close();
  }

  async function changeName(): Promise<void> {
    askName = true;
    await tick();
    nameField?.select();
  }
</script>

<main class="rise">
  {#if rejoin}
    <section class="rejoin" aria-labelledby="rejoin-title">
      <p id="rejoin-title" class="rejoin-title">
        {rejoin.why === 'closed' ? 'You closed the tab for' : 'You were away too long and left'}
        <strong>{showTitle(rejoin.title, 'your sesh', rejoin.service)}</strong>.
      </p>
      {#if failed?.action === 'rejoin'}
        <p class="error rise" role="alert">{failed.error.message}</p>
      {/if}
      <button
        type="button"
        class="button raised tomato"
        bind:this={rejoinButton}
        disabled={busy !== null}
        onclick={() => act('rejoin', () => sendMessage('popup:join', { origin, code: rejoin.code, tabId: tab.id }))}
      >
        {#if busy === 'rejoin'}
          <LoaderCircle class="spin" size={16} strokeWidth={2} aria-hidden="true" /> Rejoining…
        {:else}
          Rejoin the sesh
        {/if}
      </button>
    </section>
  {/if}

  {#snippet nameRow(doing: string)}
    {#if askName}
      <label class="label rise" for="name">Your name</label>
      <input
        id="name"
        class="field rise"
        bind:this={nameField}
        bind:value={name}
        maxlength={NAME_MAX}
        autocomplete="nickname"
        placeholder="What should everyone call you?"
      />
    {:else}
      <p class="as">
        {doing} as <strong>{name}</strong>
        <button type="button" class="link quiet" onclick={changeName}>Change</button>
      </p>
    {/if}
  {/snippet}
  <section aria-labelledby="join-title">
    <h1 id="join-title" class="retro-heading" data-lettering="Join a sesh">Join a sesh</h1>
    <p class="lede">Paste the invite link or code a friend sent you.</p>
    <form onsubmit={join} novalidate>
      <label class="label" for="invite">Invite link or code</label>
      <input
        id="invite"
        class="field code"
        bind:this={inviteField}
        value={invite}
        oninput={editInvite}
        autocomplete="off"
        spellcheck="false"
        placeholder="Link or code"
        aria-invalid={problem || (failed?.action === 'join' && !needsPassword) ? 'true' : undefined}
        aria-describedby="join-problem"
      />
      {#if otherHost && parsedLink}
        <p class="lede">This invite is on <strong>{parsedLink.host}</strong>.</p>
        <button type="button" class="button raised" onclick={() => onSwitchHost(invite)}>Connect to this host</button>
      {:else}
        {@render nameRow('Joining')}
      {/if}
      {#if needsPassword}
        <label class="label" for="join-password">Sesh password</label>
        <PasswordInput id="join-password" class="field" bind:value={password} minlength={4} maxlength={128} autocomplete="current-password" aria-describedby="join-problem" />
      {/if}
      <p id="join-problem" class="error" role="alert">
        {#if problem}
          {problem}
        {:else if failed?.action === 'join' || (failed?.action === 'rejoin' && !rejoin)}
          {failed.error.message}
        {/if}
      </p>
      {#if !otherHost}
      <button type="submit" class={['button', 'raised', 'tall', !rejoin && 'tomato']} disabled={busy !== null}>
        {#if busy === 'join'}
          <LoaderCircle class="spin" size={16} strokeWidth={2} aria-hidden="true" /> Joining…
        {:else}
          Join
        {/if}
      </button>
      {/if}
    </form>
  </section>

  <section class="second" aria-label="Host controls">
    {#if canStart && tab.stale}
      <p class="lede">Reload this video to pick it up in your host controls.</p>
      <button type="button" class="button raised" onclick={reloadTab}>Reload tab</button>
    {:else if canStart}
      <p class="lede">Hosting <strong>{showTitle(tab.title, 'this video', tab.service)}</strong>?</p>
      {#if failed?.action === 'start'}
        <p class="error rise" role="alert">{failed.error.message}</p>
      {/if}
      <button type="button" class="button raised" disabled={busy !== null} onclick={hostVideo}>
        {busy === 'start' ? 'Opening…' : 'Open host controls'}
      </button>
    {:else}
      <a class="button raised" href={new URL('/owner', hostOrigin()).href} target="_blank" rel="noreferrer">Open host controls</a>
    {/if}
  </section>
</main>

<style>
  main {
    display: flex;
    flex-direction: column;
    gap: 20px;
    padding: 20px;
  }
  section,
  form {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  form {
    margin-top: 4px;
  }
  h1 {
    font-size: 28px;
    line-height: 1.2;
  }
  .lede { font-size: 14px; line-height: 1.5; color: var(--muted); margin: 4px 0 8px; }
  strong {
    font-weight: 600;
    color: var(--text);
  }
  .code {
    font-family: var(--font-mono);
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }
  .code::placeholder {
    font-family: var(--font-body);
    letter-spacing: normal;
    text-transform: none;
  }
  .error:empty {
    display: none;
  }
  .as { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-size: 14px; font-weight: 500; color: var(--muted); }
  .as strong { font-size: inherit; font-weight: 700; }
  .link {
    padding: 2px 8px;
    border-radius: 8px;
    font-weight: 600;
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  .tall {
    height: 46px;
    margin-top: 4px;
    font-size: 15px;
  }
  .second {
    padding-top: 20px;
    border-top: 1px solid var(--line);
  }
  .rejoin {
    padding: 14px;
    border-radius: 14px;
    background: var(--sunk);
  }
  .rejoin-title {
    font-size: 14px;
    line-height: 1.5;
    color: var(--muted);
  }
</style>
