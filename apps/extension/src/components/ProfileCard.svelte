<script lang="ts">
  import { onMount } from 'svelte';
  import { toUserError } from '@watchsesh/shared';
  import { rise, sink, slide } from '../utils/motion';
  import MemberVolume from './MemberVolume.svelte';
  import { openModal } from '../utils/dialog';
  import type { Avatar as AvatarValue, AvatarColor } from '@watchsesh/shared';
  import Avatar from './Avatar.svelte';
  const { name, avatar = null, color = null, status, host = false, inCall = false, muted = false, video = false, code, memberId, onremove, onclose }: {
    name: string; avatar?: AvatarValue | null; color?: AvatarColor | null; status: string;
    code?: string | undefined; memberId?: string | undefined; onremove?: (() => Promise<void>) | undefined;
    host?: boolean; inCall?: boolean; muted?: boolean; video?: boolean; onclose: () => void;
  } = $props();
  let dialog = $state<HTMLDialogElement | null>(null);
  let confirming = $state(false);
  let busy = $state(false);
  let error = $state('');
  async function remove(): Promise<void> {
    if (!onremove || busy) return; busy = true; error = '';
    try { await onremove(); onclose(); } catch (failure) { error = toUserError(failure, 'S01').message; } finally { busy = false; }
  }
  onMount(() => openModal(dialog));
</script>

<dialog tabindex="-1" in:rise|global={{ y: 8 }} out:sink|global={{ y: 4 }} bind:this={dialog} aria-label={`${name}’s profile`} oncancel={(event) => { if (busy) event.preventDefault(); else onclose(); }}>
  <div class="portrait"><Avatar {name} {avatar} {color} /></div>
  <h3>{name}</h3>
  <p>{status}</p>
  {#if host}<p class="tag">Sesh host</p>{/if}
  {#if inCall}<p>In the {video ? 'video' : 'voice'} call · {muted ? 'Microphone muted' : 'Microphone on'}</p>{/if}
  {#if code && memberId}<MemberVolume {code} {memberId} {name} />{/if}
  {#if onremove}
    {#if confirming}
      <div class="confirmation" transition:slide><p>Remove {name} from this sesh and its call?</p><p>They can join again if invited.</p><div class="actions"><button type="button" class="raised" disabled={busy} onclick={() => confirming = false}>Keep in sesh</button><button class="raised tomato" type="button" disabled={busy} onclick={remove}>{busy ? 'Removing…' : 'Remove'}</button></div></div>
    {:else}<button class="raised danger" type="button" onclick={() => confirming = true}>Remove from sesh</button>{/if}
  {/if}
  {#if error}<p role="alert">{error}</p>{/if}
  <button type="button" class="raised" disabled={busy} onclick={onclose}>Close</button>
</dialog>

<style>
  dialog { font: var(--weight-reading) 14px/1.5 var(--font-body); width: min(300px, calc(100% - 32px)); box-sizing: border-box; margin: auto; padding: 20px; border: 2px solid var(--edge); border-radius: 18px; box-shadow: 5px 6px 0 var(--edge); background: var(--card); color: var(--text); text-align: center; max-height: calc(100% - 32px); overflow: auto; }
  dialog::backdrop { background: var(--scrim); }
  .portrait { width: 64px; height: 64px; margin: auto; border-radius: 50%; border: var(--avatar-edge) solid var(--edge); overflow: hidden; }
  h3 { margin: 12px 0 4px; overflow-wrap: anywhere; font-size: 20px; font-weight: 800; }
  p { margin: 6px 0; color: var(--muted); }
  .tag { display: inline-block; padding: 1px 10px; border-radius: 999px; background: var(--marigold); color: var(--ink); font-size: 12px; font-weight: 700; }
  .danger { color: var(--danger); }
  .confirmation { margin-top: 16px; padding-top: 12px; border-top: 1px solid var(--line); }
  .actions { display: flex; gap: 10px; }
  .actions button { min-width: 0; margin-top: 10px; }
  button { width: 100%; margin-top: 18px; padding: 9px 12px; border-radius: 12px; font: 700 14px var(--font-body); }
</style>
