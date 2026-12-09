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
    SERVICES,
    friendlyName,
    readSeshCode,
    serviceIdSchema,
    toUserError,
    type ErrorCode as Code,
    type UserError,
  } from '@watchsesh/shared';
  import ErrorCode from '../components/ErrorCode.svelte';
  import PasswordInput from '../components/PasswordInput.svelte';
  import HumanCheck from '../components/HumanCheck.svelte';
  import { communityBuild, hostOrigin } from '../storage/host';
  import { pairingUrl } from '../storage/host-policy';
  import { sendMessage } from '../messaging';
  import type { Rejoin } from '../sesh/state';
  import { showTitle } from '../utils/media-title';

  type Props = { tab: ActiveTab; name: string | null; rejoin: Rejoin | null };
  const { tab, name: saved, rejoin }: Props = $props();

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
  let failed: { action: 'rejoin' | 'join' | 'start'; error: UserError } | null = $state(null);
  let inviteField: HTMLInputElement | null = $state(null);
  let nameField: HTMLInputElement | null = $state(null);
  let rejoinButton: HTMLButtonElement | null = $state(null);

  // Only a field someone is about to type in is focused on open. With a sesh
  // to go back to, nothing is, so the rejoin button isn't ringed before it is used.
  onMount(() => { if (!rejoinButton) inviteField?.focus(); });

  const otherHost = $derived(
    communityBuild && /[/:?#]/.test(invite) && pairingUrl(invite, __PAIR_LOOPBACK__)?.origin !== hostOrigin(),
  );
  const code = $derived(otherHost ? null : readSeshCode(invite));
  const problem = $derived(
    !tried
      ? null
      : otherHost ? 'This invite is for a different host. Open its link and connect to that host first.'
      : !code
        ? 'Paste the invite link or the 10-character code.'
        : !name.trim()
          ? 'Choose the name everyone will see.'
          : null,
  );
  const onService = $derived(tab.service !== null);
  const canStart = $derived(onService && tab.watching);
  // Over a video, starting a sesh for it is the likely reason the popup was opened.
  const startFirst = $derived(canStart && !tab.stale && !rejoin);
  // One main action per surface: rejoining, else starting over a video, else joining.
  const mainAction = $derived(rejoin ? 'rejoin' : startFirst ? 'start' : 'join');
  const HOMES = {
    netflix: 'https://www.netflix.com/browse',
    youtube: 'https://www.youtube.com/',
    disneyplus: 'https://www.disneyplus.com/',
    hbomax: 'https://www.hbomax.com/',
    hulu: 'https://www.hulu.com/',
    primevideo: 'https://www.primevideo.com/',
    paramountplus: 'https://www.paramountplus.com/',
    peacock: 'https://www.peacocktv.com/',
  } as const satisfies Record<ServiceId, string>;

  async function act(action: 'rejoin' | 'join' | 'start', work: () => Promise<void>): Promise<void> {
    busy = action;
    failed = null;
    try {
      await work();
      window.close();
    } catch (error) {
      failed = { action, error: toUserError(error, 'S01') };
    } finally {
      busy = null;
    }
  }

  function join(event: SubmitEvent): void {
    event.preventDefault();
    tried = true;
    if (!code || !name.trim() || busy) return;
    void act('join', () =>
      sendMessage('popup:join', { code, tabId: tab.id, ...(password ? { password } : {}), ...newName }),
    );
  }

  // A pasted invite link becomes just its code, so people see what they're joining.
  function tidyInvite(): void {
    if (code && code !== invite) invite = code;
  }

  // Starting needs Cloudflare's browser check. Over a video it starts as the
  // popup opens, so pressing Start usually has its answer already.
  let checking = $state(untrack(() => canStart && !rejoin));
  let proof: { token: string; at: number } | null = null;
  // Cloudflare accepts an answer for 300 s; leave room for the round trip.
  const PROOF_FOR = 240_000;

  function start(): void {
    failed = null;
    if (!name.trim()) {
      failed = { action: 'start', error: toUserError('J11', 'J11') };
      askName = true;
      void tick().then(() => nameField?.focus());
      return;
    }
    busy = 'start';
    const ready = proof && Date.now() - proof.at < PROOF_FOR ? proof.token : null;
    proof = null;
    if (ready) send(ready);
    else checking = true;
  }

  function send(token: string): void {
    void act('start', () =>
      sendMessage('sesh:start', { tabId: tab.id, proof: token, ...newName }),
    );
  }

  function checked(token: string): void {
    checking = false;
    if (busy === 'start') send(token);
    else proof = { token, at: Date.now() };
  }

  function checkFailed(reason: Code): void {
    checking = false;
    // An early check that failed simply runs again when Start is pressed.
    if (busy !== 'start') return;
    busy = null;
    failed = { action: 'start', error: toUserError(reason, 'J05') };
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
        <p class="error rise" role="alert">{failed.error.message} <ErrorCode code={failed.error.code} /></p>
      {/if}
      <button
        type="button"
        class="button raised tomato"
        bind:this={rejoinButton}
        disabled={busy !== null}
        onclick={() => act('rejoin', () => sendMessage('popup:join', { code: rejoin.code, tabId: tab.id }))}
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
  {#snippet joinSection()}
  <section class={[startFirst && 'second']} aria-labelledby="join-title">
    {#if startFirst}
      <p id="join-title" class="lede">Or join a friend’s sesh with their invite link or code.</p>
    {:else}
      <h1 id="join-title" class="retro-heading" data-lettering="Join a sesh">Join a sesh</h1>
      <p class="lede">Paste the invite link or code a friend sent you.</p>
    {/if}
    <form onsubmit={join} novalidate>
      <label class="label" for="invite">Invite link or code</label>
      <input
        id="invite"
        class="field code"
        bind:this={inviteField}
        bind:value={invite}
        oninput={tidyInvite}
        autocomplete="off"
        spellcheck="false"
        placeholder="Link or code"
        aria-invalid={problem || failed?.action === 'join' ? 'true' : undefined}
        aria-describedby="join-problem"
      />
      {#if !startFirst}{@render nameRow('Joining')}{/if}
      {#if failed?.action === 'join' && failed.error.code === 'J15'}
        <label class="label" for="join-password">Sesh password</label>
        <PasswordInput id="join-password" class="field" bind:value={password} minlength={4} maxlength={128} autocomplete="current-password" />
      {/if}
      <p id="join-problem" class="error" role="alert">
        {#if problem}
          {problem}
        {:else if failed?.action === 'join'}
          {failed.error.message} <ErrorCode code={failed.error.code} />
        {/if}
      </p>
      <button type="submit" class={['button', 'raised', 'tall', mainAction === 'join' && 'tomato']} disabled={busy !== null}>
        {#if busy === 'join'}
          <LoaderCircle class="spin" size={16} strokeWidth={2} aria-hidden="true" /> Joining…
        {:else}
          Join
        {/if}
      </button>
    </form>
  </section>

  {/snippet}
  {#snippet startSection()}
  <section class={['start', !startFirst && 'second']} aria-label="Start a sesh">
    {#if tab.stale}
      <p class="lede">To start a sesh here, reload this tab so WatchSesh can sync it.</p>
      <button type="button" class="button raised" onclick={reloadTab}>Reload tab</button>
    {:else if canStart}
      {#if startFirst}
        <h1 class="retro-heading" data-lettering="Start a sesh">Start a sesh</h1>
        <p class="lede">Watch <strong>{showTitle(tab.title, 'this video', tab.service)}</strong> with friends.</p>
        {@render nameRow('Starting')}
      {:else}
        <p class="lede">Or start one for <strong>{showTitle(tab.title, 'this video', tab.service)}</strong>.</p>
      {/if}
      {#if failed?.action === 'start'}
        <p class="error rise" role="alert">{failed.error.message} <ErrorCode code={failed.error.code} /></p>
      {/if}
      {#if checking}
        <HumanCheck onToken={checked} onError={checkFailed} />
      {/if}
      <button type="button" class={['button', 'raised', startFirst && 'tall', mainAction === 'start' && 'tomato']} disabled={busy !== null} onclick={start}>
        {#if busy === 'start'}
          <LoaderCircle class="spin" size={16} strokeWidth={2} aria-hidden="true" /> {checking ? 'Checking your browser…' : 'Starting…'}
        {:else}
          Start a sesh
        {/if}
      </button>
    {:else}
      <p class="lede">
        {onService
          ? `To start your own, play something on ${SERVICES[tab.service!].name} and press Watch together.`
          : 'To start your own, play something on one of these and press Watch together.'}
      </p>
      {#if !onService}
        <div class="services">
          {#each serviceIdSchema.options as id (id)}
            {@const service = SERVICES[id]}
            <a class="button raised" href={HOMES[id]} target="_blank" rel="noreferrer">
              {#if id === 'netflix' || id === 'youtube'}
                <img src={id === 'youtube' ? '/services/youtube.png' : '/services/netflix.ico'} alt="" />
              {:else}
                <span class="letter" aria-hidden="true" style:background={service.brand.color} style:color={service.brand.onColor}>{service.brand.letter}</span>
              {/if}
              {service.name}
            </a>
          {/each}
        </div>
      {/if}
    {/if}
  </section>
  {/snippet}
  {#if startFirst}
    {@render startSection()}
    {@render joinSection()}
  {:else}
    {@render joinSection()}
    {@render startSection()}
  {/if}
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
  .services {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 10px;
  }
  .services img,
  .letter {
    flex: none;
    width: 18px;
    height: 18px;
    border-radius: 4px;
  }
  .letter {
    display: grid;
    place-items: center;
    font-size: 11px;
    font-weight: 700;
    line-height: 1;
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
