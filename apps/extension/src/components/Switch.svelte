<script lang="ts">
  /**
   * An on/off setting. Pair it with a <label for={id}> so the words toggle it
   * too. The knob springs across; with Reduce Motion it just moves.
   */
  type Props = {
    id: string;
    checked: boolean;
    disabled?: boolean;
    onchange: (next: boolean) => void;
  };
  const { id, checked, disabled = false, onchange }: Props = $props();
</script>

<!-- Named by the <label for={id}> beside it. -->
<!-- svelte-ignore a11y_consider_explicit_label -->
<button
  {id}
  type="button"
  role="switch"
  class="switch"
  aria-checked={checked}
  {disabled}
  onclick={() => onchange(!checked)}
>
  <span class="knob" aria-hidden="true"></span>
</button>

<style>
  .switch {
    --travel: 16px;
    flex: none;
    position: relative;
    width: 42px;
    height: 26px;
    padding: 0;
    border: 2px solid var(--edge);
    border-radius: 999px;
    background: var(--sunk-2);
    cursor: pointer;
    transition: background-color var(--hover) var(--ease-out);
  }
  .switch[aria-checked='true'] {
    background: var(--tomato);
  }
  .switch:disabled {
    opacity: 0.5;
    cursor: default;
  }
  .knob {
    position: absolute;
    top: 2px;
    left: 2px;
    width: 18px;
    height: 18px;
    border: 2px solid var(--ink);
    border-radius: 999px;
    box-sizing: border-box;
    background: var(--cream);
    transition:
      translate var(--release) var(--ease-spring),
      width var(--release) var(--ease-spring);
  }
  .switch[aria-checked='true'] .knob {
    translate: var(--travel) 0;
  }
  /* Held down, the knob stretches toward where it is going. */
  .switch:not(:disabled):is(:active, :global(.pressed)) .knob {
    width: 22px;
    transition-duration: var(--press-in);
  }
  .switch[aria-checked='true']:not(:disabled):is(:active, :global(.pressed)) .knob {
    translate: calc(var(--travel) - 4px) 0;
  }
  @media (prefers-reduced-motion: reduce) {
    .knob {
      transition: none;
    }
  }
</style>
