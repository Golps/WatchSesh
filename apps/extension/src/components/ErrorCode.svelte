<script lang="ts">
  import { communityBuild } from '../storage/host';
  import type { ErrorCode } from '@watchsesh/shared';

  /** An error's code, shown after its message. The connected site explains the code on its errors page. */
  const { code }: { code: ErrorCode } = $props();
</script>

{#if !communityBuild}<span>{code}</span>{/if}

<style>
  span {
    font-family: var(--font-mono);
    font-size: 0.85em;
    font-weight: 500;
    white-space: nowrap;
    color: var(--muted);
  }
</style>
