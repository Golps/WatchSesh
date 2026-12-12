<script lang="ts">
  import { avatarIcon, AVATAR_COLORS, toneFor, type Avatar, type AvatarColor } from '@watchsesh/shared';
  import { avatarArt } from './avatar-art';
  const { name, avatar = null, color = null }: { name: string; avatar?: Avatar | null | undefined; color?: AvatarColor | null | undefined } = $props();
  function channel(hex: string, offset: number): number {
    const value = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  }
  const foreground = $derived.by(() => {
    if (avatar || !color) return 'var(--ink)';
    // On custom backgrounds, keep the brand ink when it reaches 4.5:1. Around
    // mid-gray only pure black or white can consistently meet that threshold.
    const light = 0.2126 * channel(color, 1) + 0.7152 * channel(color, 3) + 0.0722 * channel(color, 5);
    if (light >= 0.216) return 'var(--ink)';
    return light >= 0.179 ? 'black' : 'white';
  });
</script>

<span class="art" style:color={foreground} style:background={color ?? AVATAR_COLORS[toneFor(name)]!.value}>
{#if avatar?.startsWith('data:image/jpeg;base64,')}
  <img src={avatar} alt="" draggable="false" />
{:else}
  {#if avatarIcon(avatar)}
    <img src={avatarArt[avatarIcon(avatar)!.id]} alt="" draggable="false" />
  {:else}
    {[...name.trim()][0]?.toUpperCase() ?? '?'}
  {/if}
{/if}

</span>

<style>
  img { width: 100%; height: 100%; border-radius: inherit; object-fit: cover; }
  .art { width: 100%; height: 100%; display: grid; place-items: center; border-radius: 50%; overflow: hidden; color: #1c1712; }
</style>
