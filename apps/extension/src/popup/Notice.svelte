<script lang="ts">
  import { CircleAlert, Info, TriangleAlert, X } from '@lucide/svelte';
  import type { UserError } from '@watchsesh/shared';
  import ErrorCode from '../components/ErrorCode.svelte';

  type Props = { kind: 'error' | 'warning' | 'info'; error: UserError; onDismiss?: () => void };
  const { kind, error, onDismiss }: Props = $props();
  const Icon = $derived(kind === 'error' ? CircleAlert : kind === 'info' ? Info : TriangleAlert);
</script>

<div class="notice rise {kind}" role={kind === 'error' ? 'alert' : 'status'}>
  <Icon size={14} strokeWidth={1.75} aria-hidden="true" />
  <p>{error.message} <ErrorCode code={error.code} /></p>
  {#if onDismiss}
    <button type="button" class="quiet" aria-label="Dismiss" onclick={onDismiss}>
      <X size={12} strokeWidth={1.75} aria-hidden="true" />
    </button>
  {/if}
</div>

<style>
  .notice {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    padding: 10px 12px;
    border-radius: 12px;
    background: var(--sunk);
    font-size: 13px;
    line-height: 28px;
  }
  .notice :global(svg) {
    flex: none;
    margin-top: 3px;
  }
  .error {
    color: var(--danger);
  }
  p {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  button {
    display: grid;
    place-items: center;
    width: 28px;
    height: 28px;
    padding: 0;
    border-radius: 50%;
  }
  button :global(svg) { margin-top: 0; }
</style>
