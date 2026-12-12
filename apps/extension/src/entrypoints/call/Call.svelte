<script lang="ts">
  import { flip } from 'svelte/animate';
  import { easeOut, rise, prefersReducedMotion } from '../../utils/motion';
  import { onDestroy, onMount } from 'svelte';
  import { browser } from 'wxt/browser';
  import { toneFor } from '@watchsesh/shared';
  import ProfileAvatar from '../../components/ProfileAvatar.svelte';
  import ErrorCode from '../../components/ErrorCode.svelte';
  import { ChevronLeft, ChevronRight, Mic, MicOff, Phone, Video, VideoOff, Volume2, Crown } from '@lucide/svelte';
  import VolumeSlider from '../../components/VolumeSlider.svelte';
  import { CALL_PAGE_SIZE } from '../../call/quality';
  import { trackAttachments } from '../../call/track-attachment';
  import { CallSession } from '../../call/call-session.svelte';
  import { useSesh } from '../../storage/extension-state.svelte';
  import { postToSidebar } from '../../call/frame-messages';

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
  // Reserve the grid while new camera tracks arrive. The call session owns the
  // selected page so the displayed tiles and the SFU subscriptions stay aligned.
  const hasVideo = $derived(
    !!call && (call.cameraOn || (!call.videoPaused && call.peers.some(peer => peer.cameraOn))),
  );
  const pageCount = $derived(Math.ceil(tiles.length / CALL_PAGE_SIZE));
  const page = $derived(call?.videoPage ?? 0);
  const start = $derived(page * CALL_PAGE_SIZE);
  const visibleTiles = $derived(tiles.slice(start, start + CALL_PAGE_SIZE));
  const speaker = $derived(
    pageCount > 1 ? tiles.findIndex((tile, index) =>
      (index < start || index >= start + CALL_PAGE_SIZE) &&
      !tile.you && !tile.muted && call?.speaking.active.has(tile.id),
    ) : -1,
  );

  function turnPage(by: number): void {
    if (pageCount > 1) call?.setVideoPage((page + by + pageCount) % pageCount);
  }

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

    const observer = new ResizeObserver(reportSize);
    observer.observe(document.body);
    return () => {
      listeners.abort();
      observer.disconnect();
      window.removeEventListener('focus', retry);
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
    <div class="controls" role="group" aria-label="Call controls">
      <button type="button" class="control quiet mic" class:muted={call.muted}
        aria-label={call.muted ? 'Unmute' : 'Mute'} onclick={() => call?.toggleMute()}>
        {#if call.muted}<MicOff size={16} aria-hidden="true" />Muted
        {:else}<Mic size={16} aria-hidden="true" />Mic on{/if}
      </button>
      <button type="button" class="control quiet" class:camera={call.cameraOn}
        aria-label={call.cameraOn ? 'Turn camera off' : 'Turn camera on'}
        onclick={() => call?.setCamera(!call.cameraOn)}>
        {#if call.cameraOn}<Video size={16} aria-hidden="true" />Video on
        {:else}<VideoOff size={16} aria-hidden="true" />Video off{/if}
      </button>
      <button type="button" class="control quiet leave" aria-label="Leave call" onclick={() => call?.leave()}>
        <Phone size={16} aria-hidden="true" class="hangup-icon" />Hang up
      </button>
    </div>
    <div class="call-heading">
      <span>{call.peers.length ? `${tiles.length} in call` : 'Waiting for others'}</span>
      {#if call.peers.length}
        <button type="button" class="control quiet volume-toggle" aria-expanded={volumesOpen}
          aria-label={volumesOpen ? 'Hide volume' : 'Volume for each person'} onclick={() => volumesOpen = !volumesOpen}>
          <Volume2 size={15} aria-hidden="true" />Volume
        </button>
      {/if}
    </div>
    {#if call.peers.length || hasVideo}
      {#if pageCount > 1}
        <div class="call-pages">
          {#if speaker >= 0}
            <span class="speaker">
              <Mic size={13} aria-label="Speaking" />
              <span class="tile-name" title={tiles[speaker]?.name}>{tiles[speaker]?.name}</span>
              <span>on page {Math.floor(speaker / CALL_PAGE_SIZE) + 1}</span>
            </span>
          {:else}
            <span>Audio on all pages</span>
          {/if}
          <div class="pager" role="group" aria-label="Call pages">
            <button type="button" class="quiet" aria-label="Previous call page" onclick={() => turnPage(-1)}>
              <ChevronLeft size={16} aria-hidden="true" />
            </button>
            <span aria-live="polite" aria-atomic="true">{page + 1} / {pageCount}</span>
            <button type="button" class="quiet" aria-label="Next call page" onclick={() => turnPage(1)}>
              <ChevronRight size={16} aria-hidden="true" />
            </button>
          </div>
        </div>
      {/if}
      <ul class="grid" class:solo={visibleTiles.length === 1} class:with-video={hasVideo} class:paged={pageCount > 1}>
        {#each visibleTiles as tile (tile.id)}
          <li class={['tile', `tone-${toneFor(tile.name)}`, !tile.muted && call.speaking.active.has(tile.id) && 'speaking']} in:rise={{ y: 4, duration: 220 }} animate:flip={{ duration: prefersReducedMotion() ? 0 : 260, easing: easeOut }}>
            {#if tile.video}
              <!-- svelte-ignore a11y_media_has_caption -->
              <video {@attach playTrack(tile.video)} class:mirror={tile.you} muted playsinline></video>
            {:else}
              <ProfileAvatar name={tile.name} avatar={background.current.room?.members.find(member => member.id === tile.id)?.avatar} color={background.current.room?.members.find(member => member.id === tile.id)?.avatarColor} size={hasVideo ? 40 : 26} host={tile.id === background.current.room?.hostId} label={tile.you ? 'Edit your profile' : `View ${tile.name}’s profile`} onclick={() => postToSidebar({ type: 'profile', memberId: tile.id })} />
            {/if}
            <span class="label">
              {#if tile.muted}<MicOff size={11} strokeWidth={2} aria-label="Muted" />{/if}
              <span class="tile-name" title={tile.name}>{tile.you ? 'You' : tile.name}</span>{#if tile.video && tile.id === background.current.room?.hostId}<Crown size={10} aria-label="Sesh host" />{/if}
            </span>
          </li>
        {/each}
      </ul>
    {/if}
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
    /* The parent sizes the frame to at most 480px. Keep errors reachable too. */
    max-height: 480px;
    overflow-y: auto;
    scrollbar-width: thin;
    padding: 12px 16px 8px;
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

  .grid.paged {
    min-height: 86px;
    align-content: center;
  }
  .grid.paged.with-video { min-height: 178px; }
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
  .grid:not(.with-video) .tile {
    display: flex;
    align-items: center;
    gap: 7px;
    padding: 6px 8px;
  }
  .grid:not(.with-video) .label {
    position: static;
    padding: 0;
    background: none;
    font-size: 12px;
    border-radius: 0;
  }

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

  .tile-name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .label :global(svg), .speaker :global(svg) { flex: none; }

  .controls {
    display: grid;
    grid-template-columns: 1fr 1.15fr 1fr;
    gap: 7px;
    margin-bottom: 6px;
  }
  .control {
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    min-width: 0;
    padding: 0 4px;
    height: var(--call-control-size);
    border-radius: 12px;
    font-size: 13px;
    font-weight: 700;
    white-space: nowrap;
  }
  .controls .control {
    background: var(--sunk);
    border: 1px solid var(--line);
  }
  .controls .mic, .controls .camera { color: var(--success); }
  .controls .muted { color: var(--text); }
  :global([data-theme='dark']) .controls .muted { color: var(--marigold); }
  .controls .leave { color: var(--danger); }
  .controls .leave:not(:disabled):hover { background: var(--tomato-deep); color: var(--on-tomato); }
  .leave :global(.hangup-icon) { transform: rotate(135deg); }
  .call-heading {
    display: flex;
    align-items: center;
    justify-content: space-between;
    min-height: 26px;
    color: var(--muted);
    font-size: 12px;
    margin-bottom: 4px;
  }
  .call-pages, .pager, .speaker {
    display: flex;
    align-items: center;
    gap: 4px;
    white-space: nowrap;
  }
  .call-pages {
    justify-content: space-between;
    margin-bottom: 6px;
    font-size: 12px;
    color: var(--muted);
  }
  .speaker { min-width: 0; }
  @media (max-width: 279px) {
    .call-pages { font-size: 11px; }
    .pager { gap: 0; }
  }
  .speaker .tile-name { font-weight: 700; color: var(--text); }
  .pager {
    flex: none;
    border-radius: 10px;
    background: var(--sunk);
    color: var(--text);
    font-variant-numeric: tabular-nums;
    font-weight: 700;
  }
  .pager button {
    display: grid;
    place-items: center;
    width: 32px;
    height: 32px;
    padding: 0;
    border-radius: inherit;
  }
  .volume-toggle { height: 28px; padding: 0 8px; font-size: 12px; }
  @media (max-width: 339px) {
    main { padding-inline: 10px; }
    .controls { gap: 5px; }
    .control { font-size: 12px; gap: 4px; }
  }
  @media (max-width: 289px) {
    .controls { gap: 4px; }
    .controls .control { flex-direction: column; height: 48px; gap: 2px; }
  }

  .status {
    text-align: center;
    margin: 4px 0;
    margin-bottom: 6px;
    font-size: 12px;
    color: var(--muted);
    overflow-wrap: anywhere;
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
  .voices {
    display: flex;
    flex-direction: column;
    gap: 2px;
    max-height: 116px;
    overflow-y: auto;
    overscroll-behavior: contain;
    scrollbar-width: thin;
    margin: 0 0 10px;
    padding: 8px 8px 6px;
    border-radius: 12px;
    background: var(--sunk);
  }
  .voice { flex: none; display: grid; grid-template-columns: auto minmax(0, 64px) minmax(0, 1fr); align-items: center; gap: 8px; }
  .voice-name { overflow: hidden; font-size: 12px; font-weight: 600; text-overflow: ellipsis; white-space: nowrap; }
  .voices-hint { padding: 2px 2px 0; font-size: 11px; color: var(--muted); }
  .control.volume-toggle[aria-expanded='true'] { background: var(--hover-fill); color: var(--hover-text); }
  .enable-audio { width: 100%; padding: 8px; border-radius: 10px; margin-bottom: 12px; font-weight: 700; }
</style>
