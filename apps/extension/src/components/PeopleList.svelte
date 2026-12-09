<script lang="ts">
  import { onMount } from 'svelte';
  import { Mic, MicOff, Video } from '@lucide/svelte';
  import type { MemberView } from '@watchsesh/shared';
  import { openModal } from '../utils/dialog';
  import { rise, sink } from '../utils/motion';
  import ProfileAvatar from './ProfileAvatar.svelte';
  const { members, me, hostId, onopen, onclose }: {
    members: readonly MemberView[]; me: string | undefined; hostId: string | null | undefined;
    onopen: (id: string, name: string) => void; onclose: () => void;
  } = $props();
  let dialog = $state<HTMLDialogElement | null>(null);
  onMount(() => openModal(dialog));
  function status(member: MemberView): string {
    if (member.dropped) return 'Away from the sesh';
    if (member.call) return `In the ${member.call.video ? 'video' : 'voice'} call`;
    return 'Watching';
  }
</script>

<dialog tabindex="-1" in:rise|global={{ y: 8 }} out:sink|global={{ y: 4 }} bind:this={dialog} aria-label="People in this sesh" oncancel={(event) => { event.preventDefault(); onclose(); }}>
  <h2>In this sesh <span>{members.length}</span></h2>
  <ul>
    {#each members as member (member.id)}
      <li>
        <button type="button" class="row" onclick={() => onopen(member.id, member.name)}>
          <span class="face" aria-hidden="true"><ProfileAvatar name={member.name} avatar={member.avatar} color={member.avatarColor} host={member.id === hostId} dropped={member.dropped} size={32} disabled onclick={() => undefined} /></span>
          <span class="who"><strong>{member.id === me ? `${member.name} (you)` : member.name}</strong><small>{status(member)}</small></span>
          {#if member.call}<span class="call" aria-hidden="true">{#if member.call.video}<Video size={14} />{:else if member.call.muted}<MicOff size={14} />{:else}<Mic size={14} />{/if}</span>{/if}
        </button>
      </li>
    {/each}
  </ul>
  <button type="button" class="raised close" onclick={onclose}>Close</button>
</dialog>

<style>
  dialog { font: var(--weight-reading) 14px/1.4 var(--font-body); width: min(300px, calc(100% - 32px)); box-sizing: border-box; margin: auto; padding: 18px; border: 2px solid var(--edge); border-radius: 18px; box-shadow: 5px 6px 0 var(--edge); background: var(--card); color: var(--text); max-height: calc(100% - 32px); overflow: auto; }
  dialog::backdrop { background: var(--scrim); }
  h2 { display: flex; align-items: center; gap: 8px; margin: 0 0 10px; font-size: 17px; font-weight: 800; }
  h2 span { color: var(--muted); font-weight: 700; font-variant-numeric: tabular-nums; }
  ul { display: grid; gap: 2px; margin: 0; padding: 0; list-style: none; }
  .row { display: flex; align-items: center; gap: 10px; width: 100%; padding: 6px 8px; border: 0; border-radius: 12px; background: transparent; color: inherit; font: inherit; text-align: left; cursor: pointer; transition: background-color var(--hover) var(--ease-out), scale var(--release) var(--ease-spring); }
  .row:hover { background: var(--hover-fill); color: var(--hover-text); }
  .row:active { scale: 0.98; transition-duration: var(--press-in); }
  .face { display: inline-flex; pointer-events: none; }
  .who { display: grid; flex: 1; min-width: 0; }
  .who strong { overflow: hidden; font-weight: 700; text-overflow: ellipsis; white-space: nowrap; }
  .who small { color: var(--muted); font-size: 12px; }
  .call { display: inline-flex; color: var(--success); }
  .close { width: 100%; margin-top: 14px; padding: 9px 12px; border-radius: 12px; font: 700 14px var(--font-body); }
  @media (prefers-reduced-motion: reduce) { .row:active { scale: 1; } }
</style>
