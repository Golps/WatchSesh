<script lang="ts">
  import { tick } from 'svelte';
  import { toUserError } from '@watchsesh/shared';
  import { slide } from '../utils/motion';
  import { sendMessage } from '../messaging';
  import PasswordInput from './PasswordInput.svelte';
  import Switch from './Switch.svelte';

  /**
   * The sesh password as one setting: a switch, and a field that opens under
   * it only while a password is being typed. Turning the switch off removes
   * the password straight away.
   */
  const { protected: protectedSession = false, disabled = false }: { protected?: boolean | undefined; disabled?: boolean } =
    $props();

  let editing = $state(false);
  let password = $state('');
  let busy = $state(false);
  let message = $state('');
  let field = $state<HTMLElement | null>(null);
  let changeButton = $state<HTMLButtonElement | null>(null);

  const on = $derived(protectedSession || editing);

  async function startEditing(): Promise<void> {
    editing = true;
    message = '';
    await tick();
    field?.querySelector('input')?.focus();
  }

  async function update(value: string | null): Promise<void> {
    if (busy || disabled || (value !== null && (!editing || value.length < 4))) return;
    busy = true;
    message = '';
    try {
      await sendMessage('sesh:password', { password: value });
      password = '';
      editing = false;
      message = value ? 'Password on. Send it separately from the invite.' : 'Password off.';
    } catch (error) {
      message = toUserError(error, 'S01').message;
    } finally {
      busy = false;
    }
  }

  function cancelEditing(): void {
    editing = false;
    password = '';
    message = '';
    void tick().then(() => changeButton?.focus());
  }

  function toggle(next: boolean): void {
    if (next) void startEditing();
    else if (protectedSession) void update(null);
    else cancelEditing();
  }
</script>

<div class="setting">
  <label for="session-password-switch">
    <span>Password</span>
    <small>{protectedSession ? 'Friends need it to join' : 'Anyone with the invite can join'}</small>
  </label>
  <Switch id="session-password-switch" checked={on} disabled={busy || disabled} onchange={toggle} />
</div>
{#if editing}
  <form
    bind:this={field}
    transition:slide
    onsubmit={(event) => {
      event.preventDefault();
      void update(password);
    }}
  >
    <PasswordInput
      id="session-password"
      class="password-field"
      aria-label={protectedSession ? 'New password' : 'Password'}
      placeholder={protectedSession ? 'New password' : 'At least 4 characters'}
      bind:value={password}
      minlength={4}
      maxlength={128}
      autocomplete="new-password"
      required
      disabled={busy || disabled}
    />
    {#if protectedSession}
      <button type="button" class="quiet" disabled={busy} onclick={cancelEditing}>Cancel change</button>
    {/if}
    <button type="submit" class="raised tomato" disabled={busy || disabled || password.length < 4}>Save</button>
  </form>
{:else if protectedSession}
  <button bind:this={changeButton} type="button" class="change quiet" disabled={busy || disabled} onclick={startEditing}>Change password</button>
{/if}
{#if message}<p class="message" role="status" transition:slide>{message}</p>{/if}

<style>
  form {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 8px;
    padding-top: 10px;
  }
  form :global(.reveal) { flex: 1 1 164px; }
  form :global(.password-field) {
    width: 100%;
    min-width: 0;
    height: 38px;
    padding: 0 44px 0 10px;
    border: 2px solid var(--edge);
    border-radius: 10px;
    background: var(--field);
    color: var(--text);
    font: inherit;
  }
  form :global(.password-field:focus-visible) {
    outline: none;
    border-color: var(--tomato);
    box-shadow: 0 0 0 3px var(--tomato-glow);
  }
  form button {
    flex: none;
    height: 38px;
    padding: 0 14px;
    border-radius: 10px;
    font: 700 13px var(--font-body);
  }
  form .quiet { padding-inline: 6px; }
  .change {
    align-self: flex-start;
    margin: 6px 0 0 -8px;
    padding: 4px 8px;
    border-radius: 8px;
    font: 600 12px var(--font-body);
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  .message {
    margin: 8px 0 0;
    font-size: 12px;
    color: var(--muted);
  }
</style>
