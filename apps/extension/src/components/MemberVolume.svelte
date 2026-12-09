<script lang="ts">
  import { peopleVolumes, savePeopleVolume } from '../storage/settings';
  import { stored } from '../utils/stored.svelte';
  import VolumeSlider from './VolumeSlider.svelte';
  const { code, memberId, name }: { code: string; memberId: string; name: string } = $props();
  const saved = stored(peopleVolumes, null);
  const level = $derived(saved.current?.code === code ? (saved.current.levels[memberId] ?? 100) : 100);
</script>

<div class="member-volume">
  <p class="heading"><span>Voice volume</span><small>Only changes what you hear</small></p>
  <VolumeSlider {name} value={level} onchange={(value) => void savePeopleVolume(code, memberId, value)} />
</div>

<style>
  .member-volume {
    margin-top: 16px;
    text-align: left;
    font-size: 13px;
  }
  .heading {
    display: flex;
    flex-direction: column;
    margin: 0 0 2px;
  }
  .heading span {
    font-weight: 600;
    color: var(--text);
  }
  .heading small {
    font-size: 12px;
    color: var(--muted);
  }
</style>
