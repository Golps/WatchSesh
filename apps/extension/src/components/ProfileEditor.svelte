<script lang="ts">
  import { onMount } from 'svelte';
  import { AVATAR_ICONS, AVATAR_COLORS, NAME_MAX, toneFor, toUserError, type AvatarColor, type Avatar as AvatarValue } from '@watchsesh/shared';
  import { slide, rise } from '../utils/motion';
  import Avatar from './Avatar.svelte';
  import { avatarPhoto } from '../utils/avatar-photo';
  import { sendMessage } from '../messaging';

  const { name, avatar, color = null, reconnecting = false, onclose }: {
    name: string; avatar: AvatarValue | null; color?: AvatarColor | null;
    reconnecting?: boolean; onclose: () => void;
  } = $props();
  let draftName = $state('');
  let draftAvatar = $state<AvatarValue | null>(null);
  let draftColor = $state<AvatarColor | null>(null);
  let colorsOpen = $state(false);
  let hex = $state('');
  const validHex = $derived(/^#[0-9a-fA-F]{6}$/.test(hex));
  function chooseColor(value: string): void { hex = value; if (/^#[0-9a-fA-F]{6}$/.test(value)) draftColor = value.toLowerCase(); }
  let saving = $state(false);
  let reading = $state(false);
  const canSave = $derived(!reconnecting && !saving && !reading && !!draftName.trim() && validHex);
  let error = $state('');
  let dialog = $state<HTMLDialogElement | null>(null);
  let nameInput = $state<HTMLInputElement | null>(null);
  onMount(() => {
    draftName = name;
    draftAvatar = avatar;
    draftColor = color ?? AVATAR_COLORS[toneFor(name)]!.value;
    hex = draftColor;
    dialog?.showModal();
    nameInput?.focus();
  });

  function close(): void {
    // Restore focus to the opener before Svelte removes the dialog.
    dialog?.close();
    onclose();
  }

  function toggleColors(): void {
    // An incomplete hex draft must not silently block Save in a collapsed picker.
    if (colorsOpen && !validHex && draftColor) hex = draftColor;
    colorsOpen = !colorsOpen;
  }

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
    if (!canSave) return;
    saving = true;
    error = '';
    try {
      await sendMessage('sesh:profile', { name: draftName.trim(), avatar: draftAvatar, avatarColor: draftColor });
      close();
    } catch (failure) { const problem = toUserError(failure, 'S01'); error = `${problem.message} ${problem.code}`; }
    finally { saving = false; }
  }
</script>

<dialog in:rise|global={{ y: 8 }} bind:this={dialog} aria-labelledby="profile-title"
  oncancel={(event) => { event.preventDefault(); if (!saving) close(); }}>
  <form onsubmit={save}>
    <div class="profile-heading">
      <h2 id="profile-title">Your profile</h2>
      <div class="preview" aria-hidden="true">
        <Avatar name={draftName || '?'} avatar={draftAvatar} color={draftColor} />
      </div>
    </div>
    <div class="profile-fields">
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
        <button type="button" class="raised color-launcher" aria-expanded={colorsOpen} aria-controls={colorsOpen ? 'profile-colors' : undefined} onclick={toggleColors}><span class="swatch" style:background={draftColor ?? undefined}></span><span>Choose color</span></button>
        {#if colorsOpen}
          <div id="profile-colors" class="color-chooser" transition:slide>
            <div class="colors" role="group" aria-label="Preset colors">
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
    </div>
    <div class="actions">
      {#if reconnecting}
        <p class="notice" role="status">Reconnecting… Your draft is here.</p>
      {:else if error}
        <p class="error" role="alert">{error}</p>
      {/if}
      <button type="button" class="raised" disabled={saving} onclick={close}>Cancel</button>
      <button class="raised tomato" type="submit" disabled={!canSave}>{saving ? 'Saving…' : 'Save'}</button>
    </div>
  </form>
</dialog>

<style>
  * { box-sizing: border-box; }
  dialog {
    --gutter: clamp(12px, 5vw, 18px);
    font: var(--weight-reading) 14px/1.5 var(--font-body);
    width: min(310px, calc(100% - 32px));
    max-height: calc(100dvh - 32px);
    margin: auto;
    padding: 0;
    border: 2px solid var(--edge);
    border-radius: 18px;
    box-shadow: 5px 6px 0 var(--edge);
    color: var(--text);
    background: var(--card);
    overflow: hidden;
  }
  dialog::backdrop { background: var(--scrim); }
  form {
    display: flex;
    flex-direction: column;
    max-height: calc(100dvh - 36px);
  }
  .profile-heading {
    flex: none;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
    padding: 16px var(--gutter) 10px;
  }
  h2 { margin: 0; font: 800 18px/1.2 var(--font-body); text-align: center; }
  .preview {
    width: 56px;
    height: 56px;
    display: grid;
    place-items: center;
    overflow: hidden;
    border-radius: 50%;
    border: var(--avatar-edge) solid var(--edge);
    font-size: 28px;
  }
  .profile-fields {
    min-height: 0;
    padding: 4px var(--gutter) 14px;
    overflow-y: auto;
    overscroll-behavior: contain;
    scrollbar-width: thin;
    scrollbar-color: var(--muted) transparent;
    scrollbar-gutter: stable both-edges;
    scroll-padding-block: 10px;
  }
  @media (max-height: 500px) {
    .profile-heading { flex-direction: row-reverse; justify-content: center; padding-block: 10px; }
    .preview { width: 38px; height: 38px; font-size: 20px; }
  }
  label, legend { font-size: 13px; font-weight: 600; }
  input:not([type=file]) { display: block; box-sizing: border-box; width: 100%; padding: 10px; margin: 6px 0 16px; border: 2px solid var(--edge); border-radius: 10px; background: var(--field); color: inherit; font: inherit; transition: box-shadow var(--hover) var(--ease-out); }
  input:not([type=file]):focus-visible { outline: none; border-color: var(--tomato); box-shadow: 0 0 0 3px var(--tomato-glow); }
  fieldset { min-width: 0; border: 0; padding: 0; margin: 0; }
  legend { padding: 0; }
  button { font: 700 14px/1.4 var(--font-body); border-radius: 12px; padding: 8px 14px; }
  .choices, .colors {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    align-items: center;
    gap: 10px;
    margin: 10px auto 16px;
  }
  .choices { max-width: 216px; }
  .avatar-option { --size: clamp(36px, 14vw, 44px); width: var(--size); height: var(--size); flex: none; padding: 2px; border: var(--avatar-edge) solid var(--line); border-radius: 50%; background: none; cursor: pointer; transition: scale var(--release) var(--ease-spring), border-color var(--hover) var(--ease-out); }
  .avatar-option:hover { border-color: var(--marigold); }
  .avatar-option:active { scale: 0.92; transition-duration: var(--press-in); }
  .avatar-option[aria-pressed=true] { border: 2.5px solid var(--edge); }
  .avatar-option:focus-visible, .color:focus-visible {
    box-shadow: 0 0 0 5px var(--marigold), 0 0 0 6px var(--ink);
  }
  .colors { gap: 12px; max-width: 156px; margin-top: 4px; }
  .color { width: 34px; height: 34px; padding: 0; border: 0; border-radius: 50%; flex: none; cursor: pointer; transition: scale var(--release) var(--ease-spring); }
  .color:hover { outline: 2px solid var(--marigold); outline-offset: 3px; }
  .color:active { scale: 0.92; transition-duration: var(--press-in); }
  .color[aria-pressed=true] { outline: 2px solid var(--edge); outline-offset: 3px; }
  .color-label { color: var(--text); font-weight: 600; margin: 0; }
  .color-launcher { display: flex; align-items: center; justify-content: center; gap: 10px; width: 100%; margin: 8px 0 16px; }
  .swatch { width: 22px; height: 22px; border: var(--avatar-edge) solid var(--edge); border-radius: 50%; }
  .color-chooser { padding: 12px; border-radius: 12px; background: var(--sunk); margin-bottom: 16px; }
  .color-chooser #profile-hex { margin-bottom: 6px; }
  #hex-help { margin: 0; }
  .upload { font-size: 14px; font-weight: 700; display: block; margin-top: 4px; position: relative; padding: 10px; border-radius: 12px; text-align: center; overflow: hidden; }
  .upload input { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; cursor: pointer; }
  .upload:focus-within { outline: 2px solid var(--text); outline-offset: 3px; }
  p { font-size: 13px; line-height: 1.5; color: var(--muted); }
  .save-note { margin: 14px 0 0; text-align: center; }
  .notice, .error { margin: 0; grid-column: 1 / -1; overflow-wrap: anywhere; }
  .error { color: var(--danger); }
  .actions {
    flex: none;
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    align-items: stretch;
    gap: 12px;
    border-top: 1px solid var(--line);
    padding: 12px var(--gutter) 16px;
  }
  .actions button { padding-inline: 6px; min-height: 40px; }
  /* A short fullscreen panel has to accommodate the error and both actions, too. */
  @media (max-height: 220px) {
    dialog { overflow-y: auto; }
    form { max-height: none; }
    .profile-fields { overflow: visible; }
  }
  @media (prefers-reduced-motion: reduce) { .avatar-option:active, .color:active { scale: 1; } }
</style>
