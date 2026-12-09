<script lang="ts">
  import { onMount } from 'svelte';
  import { AVATAR_ICONS, AVATAR_COLORS, NAME_MAX, toneFor, toUserError, type AvatarColor, type Avatar as AvatarValue } from '@watchsesh/shared';
  import { slide, rise, sink } from '../utils/motion';
  import Avatar from './Avatar.svelte';
  import { avatarPhoto } from '../utils/avatar-photo';
  import { sendMessage } from '../messaging';

  const { name, avatar, color = null, onclose }: { name: string; avatar: AvatarValue | null; color?: AvatarColor | null; onclose: () => void } = $props();
  let draftName = $state('');
  let draftAvatar = $state<AvatarValue | null>(null);
  let draftColor = $state<AvatarColor | null>(null);
  let colorsOpen = $state(false);
  let hex = $state('');
  const validHex = $derived(/^#[0-9a-fA-F]{6}$/.test(hex));
  function chooseColor(value: string): void { hex = value; if (/^#[0-9a-fA-F]{6}$/.test(value)) draftColor = value.toLowerCase(); }
  let saving = $state(false);
  let reading = $state(false);
  let error = $state('');
  let dialog = $state<HTMLDialogElement | null>(null);
  let nameInput = $state<HTMLInputElement | null>(null);
  onMount(() => { draftName = name; draftAvatar = avatar; draftColor = color ?? AVATAR_COLORS[toneFor(name)]!.value; hex = draftColor; dialog?.showModal(); nameInput?.focus(); });

  async function photo(event: Event): Promise<void> {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    reading = true;
    error = '';
    try { draftAvatar = await avatarPhoto(file); }
    catch (failure) { error = failure instanceof Error ? failure.message : 'Try another photo.'; }
    finally { reading = false; }
  }
  async function save(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (saving || reading || !draftName.trim() || !validHex) return;
    saving = true;
    error = '';
    try {
      await sendMessage('sesh:profile', { name: draftName.trim(), avatar: draftAvatar, avatarColor: draftColor });
      onclose();
    } catch (failure) { const problem = toUserError(failure, 'S01'); error = `${problem.message} ${problem.code}`; }
    finally { saving = false; }
  }
</script>

<dialog in:rise|global={{ y: 8 }} out:sink|global={{ y: 4 }} bind:this={dialog} aria-label="Your profile" oncancel={(event) => { if (saving) event.preventDefault(); else onclose(); }}>
  <form onsubmit={save}>
    <h2>Your profile</h2>
    <div class="preview" style:background={draftColor ?? undefined}><Avatar name={draftName || '?'} avatar={draftAvatar} color={draftColor} /></div>
    <label for="profile-name">Display name</label>
    <input id="profile-name" bind:this={nameInput} bind:value={draftName} maxlength={NAME_MAX} required disabled={saving} autocomplete="nickname" />
    <fieldset disabled={saving || reading}>
      <legend>Choose an avatar</legend>
      <div class="choices">
        <button type="button" class="avatar-option" aria-label="Your initial" aria-pressed={draftAvatar === null} onclick={() => draftAvatar = null}><Avatar name={draftName || '?'} color={draftColor} /></button>
        {#each AVATAR_ICONS as icon}
          <button type="button" class="avatar-option" aria-label={icon.label} aria-pressed={draftAvatar === icon.id} onclick={() => draftAvatar = icon.id}><Avatar name="" avatar={icon.id} color={draftColor} /></button>
        {/each}
      </div>
      <p class="color-label">Background color</p>
      <button type="button" class="raised color-launcher" aria-expanded={colorsOpen} aria-controls="profile-colors" onclick={() => colorsOpen = !colorsOpen}><span class="swatch" style:background={draftColor ?? undefined}></span><span>Choose color</span></button>
      {#if colorsOpen}
        <div id="profile-colors" class="color-chooser" transition:slide>
          <div class="colors" aria-label="Preset colors">
            {#each AVATAR_COLORS as option}
              <button type="button" class="color" style:background={option.value} aria-label={option.label} aria-pressed={draftColor === option.value} onclick={() => chooseColor(option.value)}></button>
            {/each}
          </div>
          <label for="profile-hex">Hex color</label>
          <input id="profile-hex" value={hex} oninput={(event) => chooseColor(event.currentTarget.value)} maxlength="7" spellcheck="false" autocomplete="off" aria-invalid={!validHex} aria-describedby="hex-help" />
          <p id="hex-help">{validHex ? 'Choose a preset or enter your own color.' : 'Use # followed by six letters or numbers (0–9, A–F).'}</p>
        </div>
      {/if}
      <label class="raised upload">{reading ? 'Preparing photo…' : 'Choose a photo'}<input type="file" accept="image/jpeg,image/png,image/webp" onchange={photo} /></label>
      <p class="save-note">Your profile is saved for next time.</p>
    </fieldset>
    {#if error}<p class="error" role="alert">{error}</p>{/if}
    <div class="actions"><button type="button" class="raised" disabled={saving} onclick={onclose}>Cancel</button><button class="raised tomato" type="submit" disabled={saving || reading || !draftName.trim() || !validHex}>{saving ? 'Saving…' : 'Save'}</button></div>
  </form>
</dialog>

<style>
  dialog { font: var(--weight-reading) 14px/1.5 var(--font-body); width: min(300px, calc(100% - 32px)); box-sizing: border-box; border: 2px solid var(--edge); box-shadow: 5px 6px 0 var(--edge); border-radius: 18px; padding: 20px; color: var(--text); background: var(--card); max-height: calc(100% - 32px); overflow: auto; }
  dialog::backdrop { background: var(--scrim); }
  h2 { margin: 0 0 16px; font: 800 20px/1.2 var(--font-body); text-align: center; }
  .preview { box-sizing: border-box; border: var(--avatar-edge) solid var(--edge); overflow: hidden; width: 56px; height: 56px; border-radius: 50%; display: grid; place-items: center; font-size: 28px; margin: 0 auto 16px; }
  label, legend { font-size: 13px; font-weight: 600; }
  input:not([type=file]) { display: block; box-sizing: border-box; width: 100%; padding: 10px; margin: 6px 0 16px; border: 2px solid var(--edge); border-radius: 10px; background: var(--field); color: inherit; font: inherit; transition: box-shadow var(--hover) var(--ease-out); }
  input:not([type=file]):focus-visible { outline: none; border-color: var(--tomato); box-shadow: 0 0 0 3px var(--tomato-glow); }
  fieldset { border: 0; padding: 0; margin: 0; }
  button { font: 700 14px/1.4 var(--font-body); border-radius: 12px; padding: 8px 14px; }
  .choices { display: grid; grid-template-columns: repeat(5, 40px); justify-content: space-between; gap: 8px; margin: 8px 0 12px; }
  .avatar-option { width: 40px; height: 40px; box-sizing: border-box; padding: 2px; border: var(--avatar-edge) solid var(--line); border-radius: 50%; background: none; cursor: pointer; transition: scale var(--release) var(--ease-spring), border-color var(--hover) var(--ease-out); }
  .avatar-option:hover { border-color: var(--marigold); }
  .avatar-option:active { scale: 0.92; transition-duration: var(--press-in); }
  .avatar-option[aria-pressed=true] { border: 2.5px solid var(--edge); }
  .colors { display: flex; flex-wrap: wrap; gap: 8px; margin: 10px 0 16px; }
  .color { width: 30px; height: 30px; padding: 0; border: 0; border-radius: 50%; flex: none; cursor: pointer; transition: scale var(--release) var(--ease-spring); }
  .color:hover { outline: 2px solid var(--marigold); outline-offset: 3px; }
  .color:active { scale: 0.92; transition-duration: var(--press-in); }
  .color[aria-pressed=true] { outline: 2px solid var(--edge); outline-offset: 3px; }
  .color-label { color: var(--text); font-weight: 600; margin: 0; }
  .color-launcher { display: flex; align-items: center; gap: 10px; width: 100%; margin: 8px 0 16px; }
  .color-launcher span:nth-child(2) { flex: 1; text-align: left; }
  .swatch { width: 22px; height: 22px; border: var(--avatar-edge) solid var(--edge); border-radius: 50%; }
  .color-chooser { padding: 12px; border-radius: 12px; background: var(--sunk); margin-bottom: 16px; }
  .color-chooser input { margin-bottom: 6px; }
  .upload { display: block; margin-top: 4px; position: relative; padding: 10px; border-radius: 12px; text-align: center; overflow: hidden; }
  .upload input { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; cursor: pointer; }
  .upload:focus-within { outline: 2px solid var(--text); outline-offset: 3px; }
  p { font-size: 13px; line-height: 1.5; color: var(--muted); }
  .save-note { margin: 14px 0 0; }
  .error { color: var(--danger); }
  .actions { display: flex; justify-content: flex-end; gap: 10px; margin-top: 16px; }
  @media (prefers-reduced-motion: reduce) { .avatar-option:active, .color:active { scale: 1; } }
</style>
