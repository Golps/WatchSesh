<script lang="ts">
  import { onMount } from 'svelte';
  import { communityBuild, hostOrigin } from '../storage/host';
  import { isErrorCode, type ErrorCode } from '@watchsesh/shared';
  import { slide } from '../utils/motion';
  import { theme } from '../styles/theme.svelte';

  /**
   * Cloudflare's browser check, which every new sesh needs. It runs on the
   * website (the /check route, see apps/web/src/check.ts) in a frame that
   * stays out of sight unless Cloudflare wants the person to tick a box.
   */
  type Props = { onToken: (token: string) => void; onError: (code: ErrorCode) => void };
  const { onToken, onError }: Props = $props();

  // A check that never answers (blocked, or offline) gives up after this long.
  const GIVE_UP_MS = 12_000;

  let frame: HTMLIFrameElement | null = $state(null);
  let interactive = $state(false);
  const checkTheme = theme.dark ? 'dark' : 'light';

  onMount(() => {
    if (communityBuild) { onToken('instance-member'); return; }
    let done = false;
    const finish = (report: () => void): void => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      report();
    };
    const timer = setTimeout(() => finish(() => onError('J07')), GIVE_UP_MS);
    const onMessage = (event: MessageEvent): void => {
      if (event.origin !== hostOrigin() || event.source !== frame?.contentWindow) return;
      const data = event.data as { source?: unknown; token?: unknown; interactive?: unknown; code?: unknown };
      if (data?.source !== 'watchsesh-check') return;
      if (data.interactive === true) interactive = true;
      else if (typeof data.token === 'string') finish(() => onToken(data.token as string));
      else finish(() => onError(isErrorCode(data.code) ? data.code : 'J05'));
    };
    window.addEventListener('message', onMessage);
    return () => {
      done = true;
      clearTimeout(timer);
      window.removeEventListener('message', onMessage);
    };
  });
</script>

<div class={['check', interactive && 'shown']} aria-hidden={!interactive} inert={!interactive}>
  {#if interactive}
    <p transition:slide>One quick check, then you’re in.</p>
  {/if}
  <!-- svelte-ignore a11y_missing_attribute (The frame has an accessible name without a hover tooltip.) -->
  {#if !communityBuild}<iframe bind:this={frame} src={`${hostOrigin()}/check?theme=${checkTheme}`} aria-label="Browser check"></iframe>{/if}
</div>

<style>
  .check {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    pointer-events: none;
  }

  .check:not(.shown) iframe { max-width: none; }

  .shown {
    position: static;
    width: auto;
    height: auto;
    pointer-events: auto;
  }

  p {
    margin: 0;
    font-size: 12px;
    color: var(--muted);
    font-family: var(--font-body);
    font-weight: 500;
    line-height: 1.5;
  }

  /* Turnstile's widget is 300 by 65. */
  iframe {
    display: block;
    width: 300px;
    max-width: 100%;
    height: 65px;
    border: 0;
    background: transparent;
    color-scheme: normal;
  }
</style>
