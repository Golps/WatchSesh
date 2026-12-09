<script lang="ts">
  import { onMount } from 'svelte';
  import { Check, LoaderCircle } from '@lucide/svelte';
  import { isNewerBuild, toUserError, type BuildStamp, type UserError } from '@watchsesh/shared';
  import { updateCheck } from '../storage/settings';
  import { DOWNLOAD, latestBuild, reloadExtension } from '../utils/updates';
  import { pop, slide } from '../utils/motion';
  import ErrorCode from './ErrorCode.svelte';

  const own = __BUILD__;
  // A build made from changed files can't be compared with a release by date.
  const local = own.commit === 'local';
  let latest = $state<BuildStamp | null>(null);
  let checking = $state(false);
  // What the last check on this button found, shown until the popup closes.
  let result = $state<'current' | 'other' | null>(null);
  let failed = $state<UserError | null>(null);
  // A reload that came back on the same old build: the files weren't replaced yet.
  let stillOld = $state(false);

  const ready = $derived(!local && latest !== null && isNewerBuild(latest, own));

  function stamp(build: BuildStamp): string {
    return new Date(build.time * 1000).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  }

  async function check(force: boolean): Promise<void> {
    if (checking) return;
    checking = true;
    failed = null;
    result = null;
    // A check that answers at once still shows that it ran.
    const shown = force ? new Promise((done) => setTimeout(done, 600)) : null;
    try {
      const found = await latestBuild(force);
      const { reloadedFor } = await updateCheck.getValue();
      await shown;
      latest = found;
      stillOld = found !== null && reloadedFor === found.commit && isNewerBuild(found, own);
      if (force && !ready) result = local && found && found.commit !== own.commit ? 'other' : 'current';
    } catch (error) {
      await shown;
      if (force) failed = toUserError(error, 'N01');
    } finally {
      checking = false;
    }
  }

  onMount(() => void check(false));
</script>

<footer class="build" aria-label="WatchSesh version">
  {#if ready && latest}
    <div class="ready" in:slide>
      <p><strong>New build ready</strong> · {stamp(latest)}</p>
      {#if stillOld}
        <p class="hint" in:slide>
          {DOWNLOAD ? 'Unzip the new build over your WatchSesh folder, then reload.' : 'Put the new build in your WatchSesh folder, then reload.'}
        </p>
      {/if}
      <div class="actions">
        {#if DOWNLOAD}<a class="button raised small" href={DOWNLOAD} target="_blank" rel="noreferrer">Download</a>{/if}
        <button type="button" class="button raised marigold small" onclick={() => latest && reloadExtension(latest)}>Reload to update</button>
      </div>
    </div>
  {:else}
    <div class="row">
      <span class="version">{local ? 'Local build' : `Build ${own.commit}`}{own.time ? ` · ${stamp(own)}` : ''}</span>
      <button type="button" class="quiet check" disabled={checking} aria-live="polite" onclick={() => check(true)}>
        {#if checking}
          <LoaderCircle class="spin" size={12} strokeWidth={2.25} aria-hidden="true" /> Checking…
        {:else if result === 'current'}
          <span class="done" in:pop><Check size={12} strokeWidth={2.5} aria-hidden="true" /></span> Up to date
        {:else}
          Check for updates
        {/if}
      </button>
    </div>
    {#if result === 'other' && latest}
      <p class="hint" transition:slide>The site offers build {latest.commit} · {stamp(latest)}.</p>
    {/if}
    {#if failed}<p class="error" role="alert" transition:slide>{failed.message} <ErrorCode code={failed.code} /></p>{/if}
  {/if}
</footer>

<style>
  .build {
    margin-top: auto;
    padding: 8px 16px 10px;
    border-top: 1px solid var(--line);
    font-size: 12px;
    line-height: 1.4;
    color: var(--muted);
  }
  .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .version {
    font-variant-numeric: tabular-nums;
  }
  .check {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 3px 8px;
    border-radius: 8px;
    font-size: 12px;
    font-weight: 600;
  }
  .check:disabled {
    cursor: default;
  }
  .done {
    display: inline-flex;
    color: var(--success);
  }
  .ready {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding-top: 2px;
  }
  .ready strong {
    color: var(--text);
    font-weight: 700;
  }
  .hint {
    color: var(--text);
  }
  .actions {
    display: flex;
    gap: 8px;
  }
  .small {
    height: 32px;
    padding: 0 12px;
    border-radius: 10px;
    font-size: 13px;
  }
  .error {
    margin-top: 4px;
    font-size: 12px;
  }
</style>
