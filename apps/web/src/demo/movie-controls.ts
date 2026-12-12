// Movie controls never issue a second local play or seek. The demo's room
// reducer decides whether a gesture can move the decoder during a hold.
type Actions = {
  toggle: () => void;
  seek: (seconds: number) => void;
};

function time(seconds: number): string {
  return Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0');
}

export function movieControls(video: HTMLVideoElement, actions: Actions) {
  const player = video.parentElement!;
  const controls = player.querySelector<HTMLElement>('.demo-controls')!;
  const play = controls.querySelector<HTMLButtonElement>('.demo-play')!;
  const back = controls.querySelector<HTMLButtonElement>('.demo-back')!;
  const forward = controls.querySelector<HTMLButtonElement>('.demo-forward')!;
  const scrub = controls.querySelector<HTMLInputElement>('.demo-track')!;
  const clock = controls.querySelector<HTMLElement>('.demo-time')!;
  const duration = controls.querySelector<HTMLElement>('.demo-duration')!;
  const tap = player.querySelector<HTMLElement>('.demo-tap')!;
  const reveal = player.querySelector<HTMLButtonElement>('.demo-open')!;
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const hover = matchMedia('(hover: hover)');
  const idleAfter = 2400;
  let lastInput = 0;
  let timer: number | undefined;
  let dragging = false;
  let waiting = false;
  let held = false;

  function canFade(): boolean {
    return !calm.matches && !held && !waiting && !dragging && !video.paused && !video.seeking;
  }
  function idle(): void {
    timer = undefined;
    if (!canFade() || (hover.matches && controls.matches(':hover'))) return;
    const left = lastInput + idleAfter - performance.now();
    if (left > 0) timer = window.setTimeout(idle, Math.ceil(left));
    else controls.classList.add('is-idle');
  }
  function wake(): void {
    lastInput = performance.now();
    if (controls.classList.contains('is-idle')) controls.classList.remove('is-idle');
    // Pointer motion updates the deadline without scheduling a timer per event.
    if (timer === undefined && canFade()) timer = window.setTimeout(idle, idleAfter);
  }
  player.addEventListener('pointermove', wake);
  player.addEventListener('pointerdown', wake);
  controls.addEventListener('pointerleave', wake);
  controls.addEventListener('focusin', wake);
  controls.addEventListener('focusout', wake);
  calm.addEventListener('change', wake);
  video.addEventListener('waiting', () => {
    waiting = true;
    wake();
  });
  video.addEventListener('playing', () => {
    waiting = false;
    wake();
  });
  video.addEventListener('pause', wake);
  video.addEventListener('seeking', wake);
  video.addEventListener('seeked', wake);

  function setPlayback(playing: boolean, paused: boolean): void {
    // The button expresses intent even when an ad or a slow viewer pauses the room.
    play.classList.toggle('is-paused', !playing);
    const label = playing ? 'Pause movie' : 'Play movie';
    if (play.getAttribute('aria-label') !== label) play.setAttribute('aria-label', label);
    if (held !== paused) {
      held = paused;
      wake();
    }
  }

  let end = 0;
  let shown = -1;
  function paintClock(): void {
    if (!end) return;
    const seconds = dragging ? scrub.valueAsNumber : Math.round(video.currentTime * 10) / 10;
    if (shown === seconds) return;
    shown = seconds;
    if (!dragging) scrub.valueAsNumber = seconds;
    scrub.style.setProperty('--elapsed', Math.min(100, (seconds / end) * 100) + '%');
    const display = time(seconds);
    if (clock.textContent !== display) clock.textContent = display;
    scrub.setAttribute('aria-valuetext', seconds + ' seconds of ' + Math.round(end) + ' seconds');
  }
  function readDuration(): void {
    end = Number.isFinite(video.duration) ? video.duration : 0;
    back.disabled = forward.disabled = scrub.disabled = !end;
    if (!end) return;
    duration.textContent = time(Math.round(end));
    scrub.max = String(end);
    shown = -1;
    paintClock();
  }
  readDuration();
  video.addEventListener('durationchange', readDuration);
  video.addEventListener('loadedmetadata', readDuration);

  function seek(value: number): void {
    if (end) actions.seek(Math.max(0, Math.min(value, end - 0.1)));
  }
  function stopDragging(): void {
    dragging = false;
    shown = -1;
    wake();
  }
  scrub.addEventListener('input', () => {
    dragging = true;
    paintClock();
  });
  scrub.addEventListener('change', () => {
    stopDragging();
    seek(scrub.valueAsNumber);
  });
  scrub.addEventListener('pointercancel', stopDragging);
  scrub.addEventListener('pointerup', stopDragging);
  scrub.addEventListener('blur', stopDragging);
  play.addEventListener('click', actions.toggle);
  back.addEventListener('click', () => seek(video.currentTime - 5));
  forward.addEventListener('click', () => seek(video.currentTime + 5));

  // Touch reveals the controls without pausing the room. Mouse clicks on
  // the film toggle playback, and shortcuts never escape this player.
  let touch = false;
  video.addEventListener('pointerdown', (event) => {
    touch = event.pointerType === 'touch';
  });
  video.addEventListener('click', () => {
    if (touch || controls.hidden || controls.inert || !tap.hidden) return;
    player.focus({ preventScroll: true });
    actions.toggle();
  });
  player.addEventListener('keydown', (event) => {
    if (controls.hidden || controls.inert || !tap.hidden || event.target === reveal) return;
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.defaultPrevented)
      return;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      const step = event.target === scrub ? 1 : 5;
      seek(video.currentTime + (event.key === 'ArrowLeft' ? -step : step));
    } else if (
      event.key.toLowerCase() === 'k' ||
      (event.key === ' ' && !(event.target instanceof HTMLButtonElement))
    ) {
      event.preventDefault();
      if (!event.repeat) actions.toggle();
    } else return;
    wake();
  });
  return { paintClock, setPlayback, stopDragging };
}
