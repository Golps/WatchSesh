<script lang="ts">
  import { Crown } from '@lucide/svelte';
  import type { Avatar as AvatarValue, AvatarColor } from '@watchsesh/shared';
  import Avatar from './Avatar.svelte';
  const { name, avatar, color, size = 30, label = `View ${name}’s profile`, disabled = false, dropped = false, host = false, onclick }: {
    name: string; avatar?: AvatarValue | null | undefined; color?: AvatarColor | null | undefined;
    size?: number; label?: string; disabled?: boolean; dropped?: boolean; host?: boolean; onclick: () => void;
  } = $props();
  const badgeId = $props.id();
</script>

<button type="button" class="profile-avatar" class:dropped aria-label={label} aria-describedby={host ? badgeId : undefined} {disabled} {onclick} style:width={`${size}px`} style:height={`${size}px`}>
  <Avatar {name} {avatar} {color} />
  {#if host}<span id={badgeId} class="host-badge" role="img" aria-label="Sesh host" title="Sesh host"><Crown size={8} strokeWidth={2.5} aria-hidden="true" /></span>{/if}
</button>

<style>
  .profile-avatar {
    box-sizing: border-box; flex: none; display: inline-flex; align-items: center; justify-content: center;
    position: relative; padding: 0; border: var(--avatar-edge) solid var(--edge); border-radius: 50%; overflow: visible;
    background: var(--sunk-2); color: var(--text); font: 600 12px var(--font-body); cursor: pointer;
    transition: scale var(--release) var(--ease-spring), opacity var(--hover) var(--ease-out), filter var(--hover) var(--ease-out);
  }
  .profile-avatar:not(:disabled):hover { outline: 2px solid var(--marigold); outline-offset: 1px; }
  .profile-avatar:not(:disabled):active { scale: 0.92; transition-duration: var(--press-in); }
  .profile-avatar:disabled { cursor: default; }
  .host-badge { position: absolute; right: -2px; bottom: -2px; display: grid; place-items: center; width: 12px; height: 12px; box-sizing: border-box; border: 1px solid var(--ink); border-radius: 50%; background: var(--marigold); color: var(--ink); }
  .profile-avatar.dropped { opacity: .5; filter: grayscale(1); }
  @media (prefers-reduced-motion: reduce) { .profile-avatar:not(:disabled):active { scale: 1; } }
</style>
