<script lang="ts">
  import { flip } from 'svelte/animate';
  import { easeOut, rise, prefersReducedMotion } from '../../utils/motion';
  import { onDestroy, onMount } from 'svelte';
  import { browser } from 'wxt/browser';
  import { toneFor } from '@watchsesh/shared';
  import ProfileAvatar from '../../components/ProfileAvatar.svelte';
  import ErrorCode from '../../components/ErrorCode.svelte';
  import { Mic, MicOff, Phone, Video, VideoOff, Volume2, Crown } from '@lucide/svelte';
  import VolumeSlider from '../../components/VolumeSlider.svelte';
  import { trackAttachments } from '../../call/track-attachment';
  import { CallSession } from '../../call/call-session.svelte';
  import { useSesh } from '../../storage/extension-state.svelte';
  import { postToSidebar, readSidebarCommand } from '../../call/frame-messages';

  interface Props {
    withVideo: boolean;
  }

  const { withVideo }: Props = $props();

  let call = $state<CallSession | null>(null);
  let volumesOpen = $state(false);
  const background = useSesh();

  type Tile = {
    id: string;
    name: string;
    you: boolean;
    muted: boolean;
    video: MediaStreamTrack | null;
  };

  const me = $derived(
    background.current.room?.members.find((member) => member.id === background.current.membership?.memberId),
  );
  const tiles: Tile[] = $derived(
    call
      ? [
          {
            id: me?.id ?? 'you',
            name: me?.name ?? 'You',
            you: true,
            muted: call.muted,
            video: call.localVideo,
          },
          ...call.peers.map((peer) => ({ ...peer, you: false })),
        ]
      : [],
  );


  onMount(() => {
    call = new CallSession({ withVideo });
    void call.start();

    // Joins as soon as the permission tab grants access.
    const statuses = ['microphone', ...(withVideo ? ['camera'] : [])].map((name) =>
      navigator.permissions?.query({ name: name as PermissionName }).catch(() => null),
    );
    const retry = (): void => {
      if (call?.status === 'needs-permission') void call.start();
    };
    const listeners = new AbortController();
    void Promise.all(statuses).then((list) => {
      for (const status of list) status?.addEventListener('change', retry, { signal: listeners.signal });
    });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) retry();
    }, { signal: listeners.signal });
    window.addEventListener('focus', retry);
    const sidebarCommand = (event: MessageEvent): void => {
      if (readSidebarCommand(event, window.parent, location.origin) === 'camera' && call?.status === 'live') void call.setCamera(!call.cameraOn);
    };
    window.addEventListener('message', sidebarCommand);

    const observer = new ResizeObserver(reportSize);
    observer.observe(document.body);
    return () => {
      listeners.abort();
      observer.disconnect();
      window.removeEventListener('focus', retry);
      window.removeEventListener('message', sidebarCommand);
    };
  });

  // Ignore the transient "Joining" height; reveal the resolved call once,
  // then let the sidebar animate one height change for each layout update.
  function reportSize(): void {
    if (!call || call.status === 'starting' || call.status === 'ended') return;
    postToSidebar({ type: 'size', height: Math.ceil(document.querySelector('main')?.getBoundingClientRect().height ?? 0) });
  }
  // Effects run after Svelte commits the new controls. The parent initially
  // clips this frame to zero height; Chromium can suspend its animation frames
  // until it becomes visible. Send the first measurement before waiting on paint.
  $effect(() => { reportSize(); });

  onDestroy(() => call?.leave());

  $effect(() => {
    postToSidebar({ type: 'media', cameraOn: call?.status === 'live' && call.cameraOn });
    if (call?.status === 'ended') postToSidebar({ type: 'ended' });
  });

  function openPermissionTab(camera = withVideo): void {
    void browser.tabs.create({
      url: browser.runtime.getURL(`/call-permission.html${camera ? '?video=1' : ''}`),
    });
  }

  const playTrack = trackAttachments();


</script>

<main>
  {#if !call || call.status === 'starting'}
    <p class="note">Joining {withVideo ? 'video' : 'voice'}…</p>
  {:else if call.status === 'needs-permission'}
    <div class="ask">
      <p class="note">
        {#if call.error}
          {call.error.message} <ErrorCode code={call.error.code} />
        {:else}
          WatchSesh needs your {withVideo ? 'microphone and camera' : 'microphone'} for the call.
        {/if}
      </p>
      <div class="ask-actions">
        <button type="button" class="raised tomato" onclick={() => openPermissionTab()}>Allow</button>
        <button type="button" class="quiet" onclick={() => call?.leave()}>Not now</button>
      </div>
    </div>
  {:else if call.status === 'unavailable'}
    <div class="ask">
      <p class="note">{call.error?.message} {#if call.error}<ErrorCode code={call.error.code} />{/if}</p>
      <div class="ask-actions">
        <button type="button" class="quiet" onclick={() => call?.leave()}>Close</button>
      </div>
    </div>
  {:else if call.status === 'live'}
      <ul class="grid" class:solo={tiles.length === 1} class:with-video={tiles.some(tile => tile.video !== null)}>
        {#each tiles as tile (tile.id)}
          <li class={['tile', `tone-${toneFor(tile.name)}`, !tile.muted && call.speaking.active.has(tile.id) && 'speaking']} in:rise={{ y: 4, duration: 220 }} animate:flip={{ duration: prefersReducedMotion() ? 0 : 260, easing: easeOut }}>
            {#if tile.video}
              <!-- svelte-ignore a11y_media_has_caption -->
              <video {@attach playTrack(tile.video)} class:mirror={tile.you} muted playsinline></video>
            {:else}
              <ProfileAvatar name={tile.name} avatar={background.current.room?.members.find(member => member.id === tile.id)?.avatar} color={background.current.room?.members.find(member => member.id === tile.id)?.avatarColor} size={40} host={tile.id === background.current.room?.hostId} label={tile.you ? 'Edit your profile' : `View ${tile.name}’s profile`} onclick={() => postToSidebar({ type: 'profile', memberId: tile.id })} />
            {/if}
            <span class="label">
              {#if tile.muted}<MicOff size={11} strokeWidth={2} aria-label="Muted" />{/if}
              {tile.you ? 'You' : tile.name}{#if tile.video && tile.id === background.current.room?.hostId}<Crown size={10} aria-label="Sesh host" />{/if}
            </span>
          </li>
        {/each}
      </ul>
    {#if call.audioBlocked}<button class="enable-audio raised marigold" type="button" onclick={() => call?.resumeAudio()}>Enable call audio</button>{/if}
    {#if volumesOpen && call.peers.length}
      <section class="voices" aria-label="What you hear" in:rise={{ y: 4, duration: 220 }}>
        {#each call.peers as peer (peer.id)}
          {@const member = background.current.room?.members.find((each) => each.id === peer.id)}
          <div class="voice">
            <ProfileAvatar name={peer.name} avatar={member?.avatar} color={member?.avatarColor} size={24} label={`View ${peer.name}’s profile`} onclick={() => postToSidebar({ type: 'profile', memberId: peer.id })} />
            <span class="voice-name">{peer.name}</span>
            <VolumeSlider name={peer.name} value={call.peerVolumes[peer.id] ?? 100} onchange={(value) => call?.setPeerVolume(peer.id, value)} />
          </div>
        {/each}
        <p class="voices-hint">Only changes what you hear.</p>
      </section>
    {/if}
      {#if call.error}
        <p class="status error">{call.error.message} <ErrorCode code={call.error.code} />{#if call.error.code === 'C05'} <button type="button" class="permission-retry" onclick={() => call?.retryMicrophone()}>Retry microphone</button>{:else if call.error.code === 'C04'} <button type="button" class="permission-retry" onclick={() => openPermissionTab(true)}>Allow camera</button>{/if}</p>
      {:else if call.videoPaused}
        <p class="status">Video paused to keep the movie smooth</p>

      {/if}
    <div class="call-footer">
      <span class="call-count"><Phone size={12} strokeWidth={2} aria-hidden="true" />{call.peers.length ? `${tiles.length} in call` : 'Waiting for others'}</span>
    <div class="controls">
      <button
        type="button"
        class={['control', 'quiet', call.muted && 'off']}
        aria-label={call.muted ? 'Unmute' : 'Mute'}
        onclick={() => call?.toggleMute()}
      >
        {#if call.muted}<MicOff size={16} strokeWidth={2} />{:else}<Mic size={16} strokeWidth={2} />{/if}
      </button>
      <button
        type="button"
        class={['control', 'quiet', !call.cameraOn && 'off']}
        aria-label={call.cameraOn ? 'Turn camera off' : 'Turn camera on'}
        onclick={() => call?.setCamera(!call.cameraOn)}
      >
        {#if call.cameraOn}<Video size={16} strokeWidth={2} />{:else}<VideoOff size={16} strokeWidth={2} />{/if}
      </button>
      <button type="button" class="control quiet leave" aria-label="Leave call" onclick={() => call?.leave()}>
        <Phone size={16} strokeWidth={2} class="hangup-icon" />
      </button>
    </div>
      {#if call.peers.length}
        <button type="button" class={['control', 'quiet', 'volume-toggle', volumesOpen && 'on']} aria-expanded={volumesOpen} aria-label={volumesOpen ? 'Hide volume' : 'Volume for each person'} onclick={() => volumesOpen = !volumesOpen}><Volume2 size={16} strokeWidth={2} aria-hidden="true" /></button>
      {:else}<span class="footer-space" aria-hidden="true"></span>{/if}
    </div>
  {/if}
</main>

<style>
  /* Transparent in either theme; the scheme itself is pinned in theme.css. */
  :global(html:root),
  :global(body) {
    margin: 0;
    background: transparent;
    overflow: hidden;
  }

  main {
    box-sizing: border-box;
    padding: 10px 12px;
    font-family: var(--font-body);
    font-weight: var(--weight-reading);
    font-size: 13px;
    line-height: 1.4;
    color: var(--text);
    -webkit-font-smoothing: antialiased;
  }

  .tone-0 { --tone: var(--tone-0); }
  .tone-1 { --tone: var(--tone-1); }
  .tone-2 { --tone: var(--tone-2); }
  .tone-3 { --tone: var(--tone-3); }
  .tone-4 { --tone: var(--tone-4); }
  .tone-5 { --tone: var(--tone-5); }

  button {
    font: inherit;
    color: inherit;
  }

  p {
    margin: 0;
  }

  .note {
    color: var(--muted);
  }

  .ask {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .ask-actions {
    display: flex;
    gap: 10px;
  }

  .ask-actions button {
    padding: 6px 14px;
    border-radius: 10px;
    font-weight: 700;
  }

  .ask-actions .quiet {
    color: var(--muted);
  }

  ul {
    list-style: none;
    margin: 0 0 8px;
    padding: 0;
  }

  .grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
  }

  .grid.solo .tile {
    grid-column: 1 / -1;
    width: calc((100% - 10px) / 2);
    justify-self: center;
  }

  .tile {
    box-sizing: border-box;
    position: relative;
    display: grid;
    place-items: center;
    overflow: hidden;
    border-radius: 12px;
    background: var(--sunk);
  }

  /* The speaking ring is drawn inside the tile, so it follows the rounded corners
     the same way in every browser. It lights quickly and fades out slower, so
     pauses between words read as one stretch of talking rather than a flicker. */
  .tile::after {
    content: '';
    position: absolute;
    inset: 0;
    z-index: 1;
    border-radius: inherit;
    box-shadow: inset 0 0 0 2px var(--success);
    opacity: 0;
    pointer-events: none;
    transition: opacity var(--release) var(--ease-out);
  }

  .tile.speaking::after {
    opacity: 1;
    transition-duration: var(--hover);
  }

  .grid.with-video .tile { height: 84px; }
  .grid:not(.with-video) .tile { height: 76px; }
  .grid:not(.with-video) :global(.profile-avatar) { align-self: start; margin-top: 8px; }

  video {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: contain;
  }

  video.mirror {
    transform: scaleX(-1);
  }

  .label {
    position: absolute;
    left: 6px;
    bottom: 5px;
    display: inline-flex;
    align-items: center;
    gap: 3px;
    max-width: calc(100% - 12px);
    padding: 1px 7px;
    border-radius: 999px;
    background: var(--card);
    color: var(--text);
    font-size: 11px;
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .call-footer { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: var(--call-control-size); }
  .call-count { flex: none; display: inline-flex; align-items: center; gap: 6px; color: var(--muted); font-size: 12px; font-weight: 500; line-height: 16px; }
  .call-count :global(svg) { color: var(--success); }
  .volume-toggle, .footer-space { flex: none; width: var(--call-control-size); }

  .controls {
    flex: none;
    display: grid;
    grid-template-columns: repeat(3, var(--call-control-size));
    justify-content: center;
    align-items: center;
    gap: 8px;
  }

  .control {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: var(--call-control-size);
    height: var(--call-control-size);
    box-sizing: border-box;
    border-radius: 50%;
    background: var(--sunk);
    flex: none;
  }

  .control:not(:disabled):hover {
    background: var(--hover-fill);
    color: var(--hover-text);
  }

  .control.off {
    color: var(--danger);
  }

  .control.leave,
  .control.leave:not(:disabled):hover {
    background: var(--tomato);
    color: var(--on-tomato);
  }

  .leave :global(.hangup-icon) { transform: rotate(135deg); }

  @media (max-width: 310px) {
    .call-footer, .controls { gap: 6px; }
    .call-count { gap: 4px; }
  }

  .status {
    text-align: center;
    min-width: 0;
    margin-bottom: 6px;
    font-size: 12px;
    color: var(--muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .status.error {
    color: var(--danger);
  }

  .permission-retry {
    padding: 0;
    border: 0;
    background: none;
    font-weight: 700;
    text-decoration: underline;
    text-underline-offset: 2px;
    cursor: pointer;
  }

  /* Volume for each voice: who it is, then the same slider as everywhere else. */
  .voices { display: flex; flex-direction: column; gap: 2px; margin: 0 0 10px; padding: 8px 8px 6px; border-radius: 12px; background: var(--sunk); }
  .voice { display: grid; grid-template-columns: auto minmax(0, 64px) minmax(0, 1fr); align-items: center; gap: 8px; }
  .voice-name { overflow: hidden; font-size: 12px; font-weight: 600; text-overflow: ellipsis; white-space: nowrap; }
  .voices-hint { padding: 2px 2px 0; font-size: 11px; color: var(--muted); }
  .control.volume-toggle.on { background: var(--hover-fill); color: var(--hover-text); }
  .enable-audio { width: 100%; padding: 8px; border-radius: 10px; margin-bottom: 12px; font-weight: 700; }
</style>
