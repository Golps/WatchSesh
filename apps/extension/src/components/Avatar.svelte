<script lang="ts">
  import { avatarIcon, AVATAR_COLORS, toneFor, type Avatar, type AvatarColor } from '@watchsesh/shared';
  import { avatarArt } from './avatar-art';
  const { name, avatar = null, color = null }: { name: string; avatar?: Avatar | null | undefined; color?: AvatarColor | null | undefined } = $props();
  const foreground = $derived.by(() => {
    const hex = color ?? AVATAR_COLORS[toneFor(name)]!.value;
    const luminance = .299 * parseInt(hex.slice(1, 3), 16) + .587 * parseInt(hex.slice(3, 5), 16) + .114 * parseInt(hex.slice(5, 7), 16);
    return luminance < 145 ? '#fff4df' : '#1c1712';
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
