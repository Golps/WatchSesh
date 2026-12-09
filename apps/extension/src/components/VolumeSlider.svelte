<script lang="ts">
  import { Volume1, Volume2, VolumeX } from '@lucide/svelte';

  /**
   * One volume control for the movie, each voice in a call and each profile:
   * a speaker that mutes and restores, a slider, and the level. `name` is what
   * the control adjusts, for screen readers ("Alex", "Video").
   */
  type Props = { name: string; value: number; onchange: (value: number) => void };
  const { name, value, onchange }: Props = $props();

  // Unmuting brings back the level from before the mute.
  let before = 100;

  function toggleMute(): void {
    if (value > 0) {
      before = value;
      onchange(0);
    } else onchange(before || 100);
  }
</script>

<div class="volume" style:--fill={`${value}%`}>
  <button
    type="button"
    class="volume-mute"
    aria-label={value > 0 ? `Mute ${name}` : `Unmute ${name}`}
    onclick={toggleMute}
  >
    {#if value === 0}
      <VolumeX size={16} strokeWidth={2} aria-hidden="true" />
    {:else if value < 50}
      <Volume1 size={16} strokeWidth={2} aria-hidden="true" />
    {:else}
      <Volume2 size={16} strokeWidth={2} aria-hidden="true" />
    {/if}
  </button>
  <input
    type="range"
    min="0"
    max="100"
    step="5"
    aria-label={`${name} volume`}
    {value}
    oninput={(event) => onchange(Number(event.currentTarget.value))}
  />
  <output aria-hidden="true">{value}%</output>
</div>

<style>
  .volume {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }
  .volume-mute {
    flex: none;
    display: grid;
    place-items: center;
    width: 30px;
    height: 30px;
    padding: 0;
    border: 0;
    border-radius: 999px;
    background: transparent;
    color: var(--text);
    cursor: pointer;
    transition:
      scale var(--release) var(--ease-spring),
      background-color var(--hover) var(--ease-out);
  }
  .volume-mute:hover {
    background: var(--hover-fill);
  }
  .volume-mute:is(:active, :global(.pressed)) {
    scale: 0.9;
    transition-duration: var(--press-in);
  }
  output {
    flex: none;
    width: 4ch;
    font-size: 12px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    text-align: right;
    color: var(--muted);
  }

  /* The track fills with tomato up to the thumb; the thumb is a cream knob with
     an ink edge, like the switch. A tall hit area keeps it easy to grab. */
  input {
    flex: 1;
    min-width: 0;
    height: 26px;
    margin: 0;
    background: transparent;
    cursor: pointer;
    appearance: none;
    -webkit-appearance: none;
  }
  input::-webkit-slider-runnable-track {
    height: 6px;
    border-radius: 999px;
    background: linear-gradient(to right, var(--tomato) var(--fill), var(--sunk-2) var(--fill));
  }
  input::-moz-range-track {
    height: 6px;
    border-radius: 999px;
    background: var(--sunk-2);
  }
  input::-moz-range-progress {
    height: 6px;
    border-radius: 999px;
    background: var(--tomato);
  }
  input::-webkit-slider-thumb {
    -webkit-appearance: none;
    width: 18px;
    height: 18px;
    margin-top: -6px;
    border: 2px solid var(--ink);
    border-radius: 999px;
    box-sizing: border-box;
    background: var(--cream);
    transition: scale var(--release) var(--ease-spring);
  }
  input::-moz-range-thumb {
    width: 18px;
    height: 18px;
    border: 2px solid var(--ink);
    border-radius: 999px;
    box-sizing: border-box;
    background: var(--cream);
    transition: scale var(--release) var(--ease-spring);
  }
  input:hover::-webkit-slider-thumb {
    scale: 1.1;
  }
  input:active::-webkit-slider-thumb {
    scale: 1.2;
    transition-duration: var(--press-in);
  }
  input:hover::-moz-range-thumb {
    scale: 1.1;
  }
  input:active::-moz-range-thumb {
    scale: 1.2;
    transition-duration: var(--press-in);
  }
  input:focus-visible {
    outline: none;
  }
  input:focus-visible::-webkit-slider-thumb {
    outline: 2px solid var(--text);
    outline-offset: 2px;
  }
  input:focus-visible::-moz-range-thumb {
    outline: 2px solid var(--text);
    outline-offset: 2px;
  }
</style>
