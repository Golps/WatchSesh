<script lang="ts">
  import { toUserError, type Control } from '@watchsesh/shared';
  import { sendMessage } from '../messaging';
  import SessionPassword from './SessionPassword.svelte';
  import Switch from './Switch.svelte';

  /** What only the host decides: who controls playback, and the password. */
  const { control, passwordProtected = false, disabled = false }: {
    control: Control;
    passwordProtected?: boolean | undefined;
    disabled?: boolean;
  } = $props();

  let busy = $state(false);
  let error = $state('');

  async function setHostOnly(next: boolean): Promise<void> {
    busy = true;
    error = '';
    try {
      await sendMessage('sesh:control', next ? 'host' : 'everyone');
    } catch (failure) {
      // The room keeps its setting, and the switch follows the room.
      error = toUserError(failure, 'S01').message;
    } finally {
      busy = false;
    }
  }
</script>

<section class="host" aria-labelledby="host-settings">
  <h3 id="host-settings">As host</h3>
  <div class="setting">
    <label for="host-only-switch">
      <span>Only you control playback</span>
      <small>{control === 'host' ? 'Others can’t play, pause, or skip' : 'Everyone can play, pause, and skip'}</small>
    </label>
    <Switch id="host-only-switch" checked={control === 'host'} disabled={busy || disabled} onchange={setHostOnly} />
  </div>
  {#if error}<p class="error" role="alert">{error}</p>{/if}
  <div>
    <SessionPassword protected={passwordProtected} {disabled} />
  </div>
</section>

<style>
  .host {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }
  h3 {
    margin: 0;
    font-size: 12px;
    font-weight: 700;
    color: var(--muted);
  }
  .error {
    margin: 0;
    font-size: 12px;
    color: var(--danger);
  }
</style>
