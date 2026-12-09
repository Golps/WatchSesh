<script lang="ts">
  import { Eye, EyeOff } from '@lucide/svelte';
  import type { HTMLInputAttributes } from 'svelte/elements';
  let { value = $bindable(''), ...rest }: Omit<HTMLInputAttributes, 'type' | 'value'> & { value?: string } = $props();
  let visible = $state(false);
  let field: HTMLInputElement | undefined = $state();
</script>
<!-- Show/hide keeps focus in the field so typing carries on after a tap. -->
<span class="reveal">
  <input bind:this={field} type={visible ? 'text' : 'password'} bind:value {...rest} />
  <button type="button" class="reveal-button" aria-controls={rest.id} aria-pressed={visible} aria-label={visible ? 'Hide password' : 'Show password'} disabled={rest.disabled} onpointerdown={(event) => event.preventDefault()} onclick={() => { visible = !visible; field?.focus(); }}>
    {#if visible}<EyeOff size={16} aria-hidden="true" />{:else}<Eye size={16} aria-hidden="true" />{/if}
  </button>
</span>
<style>
  .reveal { position: relative; display: flex; min-width: 0; width: 100%; }
  .reveal > input { padding-right: 44px; }
  .reveal-button { position: absolute; top: 50%; right: 4px; translate: 0 -50%; display: grid; place-items: center; width: 32px; height: 32px; padding: 0; border: 0; border-radius: 8px; background: none; color: var(--muted); cursor: pointer; transition: scale var(--release) var(--ease-spring), background-color var(--hover) var(--ease-out), color var(--hover) var(--ease-out); }
  .reveal-button:not(:disabled):hover, .reveal-button[aria-pressed='true'] { background: var(--hover-fill); color: var(--hover-text); }
  .reveal-button:not(:disabled):active { scale: 0.9; transition-duration: var(--press-in); transition-timing-function: var(--ease-out); }
  .reveal-button:focus-visible { outline: 2px solid var(--tomato); outline-offset: 1px; }
  .reveal-button:disabled { cursor: default; opacity: 0.5; }
</style>
