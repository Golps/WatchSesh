<script lang="ts">
  import { onMount } from 'svelte';
  import { toUserError, type UserError } from '@watchsesh/shared';
  import { sendMessage } from '../messaging';
  import ErrorCode from './ErrorCode.svelte';
  import { openModal } from '../utils/dialog';
  import { rise } from '../utils/motion';

  const { onclose }: { onclose: () => void } = $props();
  let dialog = $state<HTMLDialogElement | null>(null);
  let busy = $state(false);
  let error = $state<UserError | null>(null);
  onMount(() => {
    openModal(dialog);
    return () => dialog?.close();
  });
  function close(): void {
    // Release the native modal before the parent restores focus to Settings.
    dialog?.close();
    onclose();
  }
  async function confirm(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (busy) return;
    busy = true;
    error = null;
    try {
      await sendMessage('sesh:leave', undefined);
      close();
    } catch (failure) {
      error = toUserError(failure, 'S01');
    } finally {
      busy = false;
    }
  }
</script>

<dialog tabindex="-1" in:rise|global={{ y: 8 }} bind:this={dialog} aria-labelledby="leave-title" aria-describedby="leave-description"
  oncancel={(event) => { event.preventDefault(); if (!busy) close(); }}>
  <h2 id="leave-title">Leave this sesh?</h2>
  <p id="leave-description">You’ll disconnect from this sesh.</p>
  {#if error}<p class="error" role="alert">{error.message} <ErrorCode code={error.code} /></p>{/if}
  <form onsubmit={confirm} aria-busy={busy}>
    <button type="button" class="raised" disabled={busy} onclick={close}>Stay</button>
    <button type="submit" class="raised tomato" disabled={busy}>{busy ? 'Leaving…' : 'Leave sesh'}</button>
  </form>
</dialog>

<style>
  dialog { width: min(300px, calc(100% - 24px)); max-height: calc(100% - 24px); box-sizing: border-box; margin: auto; padding: 24px 16px 20px; overflow: auto; border: 2px solid var(--edge); border-radius: 18px; background: var(--card); color: var(--text); box-shadow: 5px 6px 0 var(--edge); text-align: center; }
  dialog::backdrop { background: var(--scrim); }
  h2 { margin: 0; font: 800 22px/1.2 var(--font-body); }
  p { margin: 12px 0 20px; font: 500 14px/1.5 var(--font-body); color: var(--muted); }
  .error { color: var(--danger); }
  form { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
  button { min-width: 0; min-height: 44px; padding: 10px 8px; border-radius: 12px; font: 700 14px/1.2 var(--font-body); }
</style>
