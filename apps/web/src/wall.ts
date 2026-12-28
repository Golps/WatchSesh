// Four friends, one movie. Every screen shows the same decoded frame, so pressing
// any remote shows what WatchSesh does. Nothing here contacts a room.
import cat from '../../extension/src/assets/avatars/cat.svg?url';
import ghost from '../../extension/src/assets/avatars/ghost.svg?url';
import popcorn from '../../extension/src/assets/avatars/popcorn.svg?url';
import robot from '../../extension/src/assets/avatars/robot.svg?url';
import { loadFilm } from './film';

const LENGTH = 30;
const WIDTH = 640;
const HEIGHT = 360;
const FRAME = 1000 / 30;

const FRIENDS = [
  { name: 'Sam', city: 'Austin', zone: 'America/Chicago', art: popcorn, set: 'laptop' },
  { name: 'Jo', city: 'London', zone: 'Europe/London', art: cat, set: 'imac' },
  { name: 'Priya', city: 'Mumbai', zone: 'Asia/Kolkata', art: ghost, set: 'imac' },
  { name: 'Kenji', city: 'Tokyo', zone: 'Asia/Tokyo', art: robot, set: 'laptop' },
] as const;
const EXCUSES = [
  'The cat is on the keyboard.',
  'Popcorn emergency.',
  'Someone’s at the door.',
  '“Wait, who’s that guy?”',
  'Snack run.',
  'Blanket retrieval.',
  'Bathroom. Nobody move.',
  'Phone’s ringing. It’s Mom.',
  'I need to discuss that.',
];
const RETURNS = [
  'And we’re back.',
  'Okay, okay. Go.',
  'Snacks secured.',
  'What did I miss? Nothing.',
  'Everybody comfy?',
  'Shh, it’s starting.',
  'False alarm. Carry on.',
  'Where were we?',
];

const ICONS =
  '<svg class="icon-fill" viewBox="0 0 24 24" aria-hidden="true"><path class="when-playing" d="M5 3h5v18H5zm9 0h5v18h-5z"/><path class="when-paused" d="M6 3v18l15-9z"/></svg>';

// What each picture stands on: a laptop's keyboard in perspective, or a desktop's stand.
const STANDS = {
  laptop:
    '<svg class="screen-stand" preserveAspectRatio="none" viewBox="0 0 1000 124" aria-hidden="true"><path class="stand-shell" d="M62 0H938L992 100V108Q992 122 976 122H24Q8 122 8 108V100Z"/><path class="stand-keys" d="M118 12H882L904 58H96Z"/><path class="stand-gaps" d="M113 22H887M108 33.5H892M102 46H898M177 12L163 46M235 12L224 46M294 12L286 46M353 12L347 46M412 12L408 46M471 12L469 46M529 12L531 46M588 12L592 46M647 12L653 46M706 12L714 46M765 12L776 46M823 12L837 46M157 46L153 58M208 46L204 58M259 46L256 58M685 46L688 58M741 46L744 58M796 46L800 58M847 46L852 58"/><path class="stand-line" d="M367 68H633L641 92H359ZM8 100H992"/></svg>',
  imac: '<svg class="screen-stand" preserveAspectRatio="none" viewBox="0 0 400 92" aria-hidden="true"><path class="stand-shell" d="M146 0H254L262 70H138Z"/><path class="stand-shade" d="M146 0H254L257 24H143Z"/><path class="stand-shell" d="M118 70H282Q294 70 294 80T282 90H118Q106 90 106 80T118 70Z"/></svg>',
};

const clock = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

export function startWall(wall: HTMLElement, status: HTMLElement): void {
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  // Keep in step with the small screens in home.css.
  const small = matchMedia(
    '(max-width: 720px), (max-width: 1060px) and (min-aspect-ratio: 5/4), (max-height: 700px) and (min-aspect-ratio: 5/4)',
  );
  // The demo below names the same excerpt and its poster.
  const source = document.querySelector<HTMLVideoElement>('.demo-show')!;
  const poster = new Image();
  const film = document.createElement('video');
  film.muted = film.loop = film.playsInline = true;

  let time = 0;
  let playing = !calm.matches;
  let touched = false;
  let onscreen = false;
  let frame = 0;
  let last = 0;
  let turn = 0;
  let returns = 0;
  // Until the visitor joins in, the friends show how it works.
  let nextCue = 4000;
  let requested = false;
  let ready = false;

  const screens = FRIENDS.map((friend, index) => {
    const el = document.createElement('div');
    el.className = `screen screen-${index} is-${friend.set}`;
    el.innerHTML = `
      <p class="screen-tag"><img alt="" width="40" height="40"><b></b><span></span></p>
      <div class="screen-device">
        <div class="screen-case">
          <div class="screen-glass">
            <button type="button" class="screen-picture"><canvas width="${WIDTH}" height="${HEIGHT}"></canvas></button>
            <div class="screen-bar">
              <button type="button" class="screen-toggle">${ICONS}</button>
              <input type="range" min="0" max="${LENGTH}" step="0.1">
              <span class="screen-time"></span>
            </div>
          </div>
        </div>
        ${STANDS[friend.set]}
      </div>`;
    const find = <T extends Element>(selector: string) => el.querySelector<T>(selector)!;
    find<HTMLImageElement>('img').src = friend.art;
    find('b').textContent = friend.name;
    const local = new Intl.DateTimeFormat('en-US', {
      timeZone: friend.zone,
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date());
    const place = `${friend.city}, ${local}`;
    const says = find<HTMLElement>('.screen-tag span');
    says.textContent = place;
    // One labelled control per screen is enough. The picture is a larger target for it.
    const picture = find<HTMLButtonElement>('.screen-picture');
    picture.tabIndex = -1;
    picture.setAttribute('aria-hidden', 'true');
    const toggle = find<HTMLButtonElement>('.screen-toggle');
    const track = find<HTMLInputElement>('input');
    track.setAttribute('aria-label', `Seek on ${friend.name}’s screen`);
    const press = () => {
      touched = true;
      setPlaying(!playing, index);
    };
    toggle.addEventListener('click', press);
    picture.addEventListener('click', press);
    track.addEventListener('input', () => {
      touched = true;
      time = Number(track.value);
      load();
      if (ready) film.currentTime = time;
      announce(index, `Everyone to ${clock(time)}!`);
      status.textContent = `${friend.name} jumped to ${clock(time)}. So did everyone.`;
      paint();
    });
    wall.append(el);
    return {
      el,
      says,
      place,
      toggle,
      track,
      time: find<HTMLElement>('.screen-time'),
      picture: find<HTMLCanvasElement>('canvas').getContext('2d')!,
    };
  });

  /** Fills a screen with the middle of the wide picture, then the pause card. */
  function draw(x: CanvasRenderingContext2D): void {
    const picture = ready ? film : poster;
    const width = ready ? film.videoWidth : poster.naturalWidth;
    const height = ready ? film.videoHeight : poster.naturalHeight;
    if (!width) return;
    const crop = Math.min(width, (height * WIDTH) / HEIGHT);
    x.drawImage(picture, (width - crop) / 2, 0, crop, height, 0, 0, WIDTH, HEIGHT);
    if (playing) return;
    x.fillStyle = 'rgb(28 23 18 / 0.5)';
    x.fillRect(0, 0, WIDTH, HEIGHT);
    x.fillStyle = '#fffaf0';
    x.beginPath();
    x.roundRect(WIDTH / 2 - 42, 124, 30, 100, 9);
    x.roundRect(WIDTH / 2 + 12, 124, 30, 100, 9);
    x.fill();
  }
  function paint(): void {
    for (const screen of screens) {
      draw(screen.picture);
      screen.track.value = String(time);
      screen.track.style.setProperty('--seen', `${(time / LENGTH) * 100}%`);
      screen.time.textContent = clock(time);
    }
  }
  function load(): void {
    if (requested) return;
    requested = true;
    film.addEventListener(
      'loadeddata',
      () => {
        ready = true;
        film.currentTime = time;
        sync();
      },
      { once: true },
    );
    film.addEventListener('seeked', paint);
    // Without the film, the screens keep its poster and every control still answers.
    loadFilm(source.dataset['src']!).then(
      (blob) => (film.src = URL.createObjectURL(blob)),
      () => {},
    );
  }
  function label(): void {
    wall.classList.toggle('is-paused', !playing);
    for (const [index, screen] of screens.entries())
      screen.toggle.setAttribute(
        'aria-label',
        `${playing ? 'Pause' : 'Play'} on ${FRIENDS[index]!.name}’s screen`,
      );
  }
  /** The friend who pressed says why. Everyone else goes back to where they are. */
  function announce(by: number, line: string): void {
    // Only the visitor's own presses are read aloud, never the friends' warm-up.
    status.setAttribute('aria-live', touched ? 'polite' : 'off');
    for (const [index, { el, says, place }] of screens.entries()) {
      el.classList.toggle('did-press', index === by);
      says.textContent = index === by && !small.matches ? line : place;
    }
  }
  function setPlaying(next: boolean, by: number): void {
    playing = next;
    const { name } = FRIENDS[by]!;
    const line = playing ? RETURNS[returns++ % RETURNS.length]! : EXCUSES[turn++ % EXCUSES.length]!;
    announce(by, line);
    status.textContent = `${name} ${playing ? 'pressed play' : 'paused'}. ${line}`;
    label();
    if (playing) load();
    paint();
    if (!calm.matches)
      for (const [index, { el }] of screens.entries())
        el.querySelector('.screen-device')!.animate(
          index === by
            ? [{ scale: '1' }, { scale: '1.02 0.95' }, { scale: '0.99 1.02' }, { scale: '1' }]
            : [
                { translate: '0' },
                { translate: '0 -6px' },
                { translate: '0 1px' },
                { translate: '0' },
              ],
          { duration: 420, easing: 'ease-out' },
        );
    sync();
  }

  function tick(now: number): void {
    frame = requestAnimationFrame(tick);
    const elapsed = now - last;
    if (elapsed < FRAME - 2) return;
    last = now;
    const step = Math.min(elapsed, 250);
    if (!touched && !calm.matches) {
      nextCue -= step;
      if (nextCue <= 0) {
        nextCue = playing ? 3200 : 6500;
        setPlaying(!playing, [1, 1, 3, 3, 0, 0, 2, 2][(turn * 2 + (playing ? 0 : 7)) % 8]!);
      }
    }
    if (!playing || !ready || film.seeking) return;
    time = film.currentTime;
    paint();
  }
  /** Runs only while there is something to move and someone to see it. */
  function sync(): void {
    const seen = onscreen && !document.hidden;
    if (ready) {
      if (!seen || !playing) film.pause();
      else if (film.paused)
        film.play().catch((error: DOMException) => {
          // Some phones refuse to start a film without a tap. Offer one.
          if (error.name !== 'NotAllowedError') return;
          playing = false;
          touched = true;
          label();
          paint();
          sync();
        });
    }
    const wanted = seen && (playing || (!touched && !calm.matches));
    if (wanted === !!frame) return;
    cancelAnimationFrame(frame);
    frame = 0;
    if (!wanted) return;
    last = performance.now();
    frame = requestAnimationFrame(tick);
  }

  label();
  paint();
  poster.addEventListener('load', paint, { once: true });
  new IntersectionObserver(([entry]) => {
    onscreen = !!entry?.isIntersecting;
    if (onscreen) {
      if (!poster.src) poster.src = source.poster;
      if (playing) load();
    }
    sync();
  }).observe(wall);
  document.addEventListener('visibilitychange', sync);
  calm.addEventListener('change', () => {
    if (calm.matches && playing) {
      playing = false;
      label();
      paint();
    }
    sync();
  });
}
