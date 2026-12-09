<script lang="ts">
  import { browser } from 'wxt/browser';
  import { sendMessage } from '../messaging';
  import { hostPattern, pairingUrl } from '../storage/host-policy';

  type Props = { initial: string; tabId: number; oncancel?: (() => void) | undefined };
  let { initial, tabId, oncancel }: Props = $props();
  let input = $state<string | null>(null);
  let value = $derived(input ?? initial);
  let candidate = $derived(pairingUrl(value, __PAIR_LOOPBACK__));
  let busy = $state(false);
  let error = $state('');

  async function connect(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (busy || !candidate) return;
    const url = candidate;
    busy = true;
    error = '';
    try {
      // This must be the first async call made directly by the user's click.
      const granted = await browser.permissions.request({ origins: [hostPattern(url)] });
      if (!granted) {
        error = 'Allow this host in the browser prompt to connect.';
        return;
      }
      await sendMessage('host:pair', { url: url.href, tabId });
      window.close();
    } catch (cause) {
      error = cause instanceof Error ? cause.message : 'Could not connect to this host.';
    } finally {
      busy = false;
    }
  }
</script>

<form class="pair" onsubmit={connect}>
  <h1 class="retro-heading" data-lettering="Connect to a host">Connect to a host</h1>
  <p>Paste the invite link your friend shared. Once connected, you can also join with a room code.</p>
  <label class="label" for="host-address">Host or invite link</label>
  <input id="host-address" class="field" type="url" autocomplete="off" spellcheck="false"
    placeholder="https://…" value={value}
    oninput={(event) => { input = event.currentTarget.value; error = ''; }} />
  {#if candidate}
    <p>Connect this browser to <strong>{candidate.host}</strong>.</p>
  {/if}
  {#if error}<p class="error" role="alert">{error}</p>{/if}
  <button class="button raised tomato" type="submit" disabled={!candidate || busy}>
    {busy ? 'Connecting…' : 'Connect to host'}
  </button>
  {#if oncancel}<button type="button" class="quiet" onclick={oncancel}>Cancel</button>{/if}
</form>

<style>
  .pair { display: grid; gap: 10px; padding: 20px; }
  h1 { font-size: 28px; margin: 0 0 8px; }
  p { margin: 0; font-size: 13px; overflow-wrap: anywhere; }
  button[type='submit'] { margin-top: 4px; }
</style>
