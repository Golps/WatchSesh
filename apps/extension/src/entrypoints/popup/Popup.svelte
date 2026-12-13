<script lang="ts">
  import { onMount } from 'svelte';
  import { browser } from 'wxt/browser';
  import { servicePage, toUserError, type UserError } from '@watchsesh/shared';
  import { sendMessage } from '../../messaging';
  import { useSavedName, useSesh } from '../../storage/extension-state.svelte';
  import HostPicker from '../../popup/HostPicker.svelte';
  import { communityBuild, loadHost } from '../../storage/host';
  import { pairingUrl } from '../../storage/host-policy';
  import Lobby, { type ActiveTab } from '../../popup/Lobby.svelte';
  import InSesh from '../../popup/InSesh.svelte';
  import Notice from '../../popup/Notice.svelte';
  import BuildStatus from '../../components/BuildStatus.svelte';

  const sesh = useSesh();
  const savedName = useSavedName();

  let host = $state<string | null>(null);
  let candidate = $state('');
  let changeHost = $state(false);
  let tab: ActiveTab | null = $state(null);
  let root: HTMLDivElement | null = $state(null);
  let tabError: UserError | null = $state(null);

  onMount(() => {
    // Safari focuses the first thing it can tab to when the popup opens and
    // rings it. Holding focus on the popup itself keeps every control unlit
    // until it is used; the join form still focuses its field.
    root?.focus({ preventScroll: true });
    void browser.tabs
      .query({ active: true, lastFocusedWindow: true, windowType: 'normal' })
      .then(async ([active]) => {
        if (active?.id === undefined) throw new Error('No active tab');
        host = (await loadHost())?.origin ?? null;
        const page = servicePage(active.url);
        if (communityBuild && active.url && !page) {
          const address = pairingUrl(active.url, __PAIR_LOOPBACK__);
          if (address) {
            candidate = address.href;
            const firstRoom =
              /^\/install\/?$/.test(address.pathname) && address.hash === '#host' && !address.search;
            if (address.origin !== host && (address.pathname.startsWith('/join') || firstRoom || address.hash.includes('room='))) changeHost = true;
          }
        }
        // A service page that loaded before WatchSesh was installed (or
        // updated) has no WatchSesh on it, so nothing answers.
        const stale = page !== null && (await sendMessage('sync:read', undefined, active.id).then(() => false, () => true));
        tab = { id: active.id, title: active.title ?? '', service: page?.service.id ?? null, watching: !!page?.mediaId, stale };
      })
      .catch((error: unknown) => (tabError = toUserError(error, 'E02')));
  });

  const now = $derived(sesh.current);
  const rejoin = $derived(now.rejoin && now.rejoin.until > Date.now() ? now.rejoin : null);
  // The rejoin card already says why the sesh ended.
  const ended = $derived(rejoin ? null : now.ended);
  const notice = $derived(now.membership ? now.notice : null);
  // Dismissing is stored, so a closed notice stays closed the next time the popup opens.
  const dismiss = (which: 'ended' | 'notice') => void sendMessage('popup:dismiss', which).catch(() => undefined);
</script>

<div class="popup" tabindex="-1" bind:this={root}>
  {#if tabError}
    <main><Notice kind="error" error={tabError} /></main>
  {:else if !tab || !sesh.loaded || !savedName.loaded}
    <div class="skeleton" aria-hidden="true"><span></span><span></span><span></span></div>
  {:else}
    {#if communityBuild && (!host || (changeHost && !now.membership))}
      <HostPicker initial={candidate} tabId={tab.id} oncancel={host ? ()=>{changeHost=false;} : undefined} />
    {:else if now.membership}
      <InSesh sesh={now} />
    {:else}
      <Lobby {tab} name={savedName.current} {rejoin} onSwitchHost={(link) => { candidate = link; changeHost = true; }} />
    {/if}
    {#if ended || notice}
      <div class="notices">
        {#if ended}
          <Notice kind="info" error={toUserError(ended, 'S01')} onDismiss={() => dismiss('ended')} />
        {/if}
        {#if notice}
          <Notice kind="warning" error={toUserError(notice, 'S01')} onDismiss={() => dismiss('notice')} />
        {/if}
      </div>
    {/if}
    {#if communityBuild}
      {#if host && !changeHost && !now.membership}<button type="button" class="quiet host-switch" onclick={()=>{changeHost=true;}}>Change host · {new URL(host).host}</button>{/if}
    {:else}<BuildStatus />{/if}
  {/if}
</div>

<style>
  .popup {
    display: flex;
    flex-direction: column;
    width: 360px;
    max-height: 560px;
  }
  .host-switch {margin:0 16px 12px;overflow-wrap:anywhere;color:var(--muted);font:inherit;}
  .popup:focus {
    outline: none;
  }
  main,
  .notices {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 0 16px 16px;
  }
  main {
    padding-top: 16px;
  }
  .skeleton {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 16px;
  }
  .skeleton span {
    height: 16px;
    border-radius: 6px;
    background: var(--card);
    animation: pulse 1.4s ease-in-out infinite;
  }
  .skeleton span:first-child {
    width: 66%;
  }
  .skeleton span:last-child {
    height: 40px;
  }
  @keyframes pulse {
    50% {
      opacity: 0.5;
    }
  }
</style>
