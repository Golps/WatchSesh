// Four friends, one movie. Every screen shows the same picture, so pressing any
// remote shows what WatchSesh does. The show is drawn once and copied to each
// screen: nothing is downloaded and no room is contacted.
import cat from '../../extension/src/assets/avatars/cat.svg?url';
import ghost from '../../extension/src/assets/avatars/ghost.svg?url';
import popcorn from '../../extension/src/assets/avatars/popcorn.svg?url';
import robot from '../../extension/src/assets/avatars/robot.svg?url';
import { drawDrive, DRIVE_HEIGHT, type Sighting } from './drive';

const LENGTH = 90;
const ACT = 10;
const NIGHTFALL = 45;
const SHOW: Sighting[] = [
  'balloon',
  'birds',
  'plane',
  'rainbow',
  'kite',
  'ufo',
  'comet',
  'fireworks',
  'blimp',
];
const WIDTH = Math.round((DRIVE_HEIGHT * 16) / 9);
const FRAME = 1000 / 30;

const FRIENDS = [
  { name: 'Sam', city: 'Austin', zone: 'America/Chicago', art: popcorn, set: 'laptop' },
  { name: 'Jo', city: 'London', zone: 'Europe/London', art: cat, set: 'monitor' },
  { name: 'Priya', city: 'Mumbai', zone: 'Asia/Kolkata', art: ghost, set: 'monitor' },
  { name: 'Kenji', city: 'Tokyo', zone: 'Asia/Tokyo', art: robot, set: 'laptop' },
] as const;
const EXCUSES = [
  'The cat is on the keyboard.',
  'Popcorn emergency.',
  'Someone’s at the door.',
  '“Wait, who’s that guy?”',
  'Snack run.',
  'Blanket retrieval.',
];

const ICONS =
  '<svg class="icon-fill" viewBox="0 0 24 24" aria-hidden="true"><path class="when-playing" d="M5 3h5v18H5zm9 0h5v18h-5z"/><path class="when-paused" d="M6 3v18l15-9z"/></svg>';

const clock = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

export function startWall(wall: HTMLElement, status: HTMLElement): void {
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const narrow = matchMedia('(max-width: 720px)');
  const reel = document.createElement('canvas');
  reel.width = WIDTH * 2;
  reel.height = DRIVE_HEIGHT * 2;
  const film = reel.getContext('2d');
  if (!film) return;
  film.scale(2, 2);

  let time = 12;
  let playing = !calm.matches;
  let touched = false;
  let onscreen = false;
  let frame = 0;
  let last = 0;
  let turn = 0;
  // Until the visitor joins in, the friends show how it works.
  let nextCue = 4000;

  const screens = FRIENDS.map((friend, index) => {
    const el = document.createElement('div');
    el.className = `screen screen-${index} is-${friend.set}`;
    el.innerHTML = `
      <p class="screen-tag"><img alt="" width="40" height="40"><b></b><span></span></p>
      <div class="screen-case">
        <button type="button" class="screen-picture"><canvas width="${WIDTH * 2}" height="${DRIVE_HEIGHT * 2}"></canvas></button>
        <div class="screen-bar">
          <button type="button" class="screen-toggle">${ICONS}</button>
          <input type="range" min="0" max="${LENGTH}" step="1">
          <span class="screen-time"></span>
        </div>
      </div>
      <i class="screen-base"></i>`;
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

  function paint(): void {
    const act = Math.floor(time / ACT) % SHOW.length;
    const night = time >= NIGHTFALL;
    drawDrive(
      film!,
      { width: WIDTH, glass: false, pauseCard: playing ? null : clock(time) },
      time,
      {
        sighting: SHOW[act]!,
        progress: (time % ACT) / ACT,
        night,
        scroll: time * 60,
        paused: !playing,
        flash: night ? time - NIGHTFALL : 1,
      },
    );
    for (const screen of screens) {
      screen.picture.drawImage(reel, 0, 0);
      screen.track.value = String(time);
      screen.track.style.setProperty('--seen', `${(time / LENGTH) * 100}%`);
      screen.time.textContent = clock(time);
    }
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
      says.textContent = index === by && !narrow.matches ? line : place;
    }
  }
  function setPlaying(next: boolean, by: number): void {
    playing = next;
    const { name } = FRIENDS[by]!;
    const line = playing ? 'And we’re back.' : EXCUSES[turn++ % EXCUSES.length]!;
    announce(by, line);
    status.textContent = `${name} ${playing ? 'pressed play' : 'paused'}. ${line}`;
    label();
    paint();
    if (!calm.matches)
      for (const [index, { el }] of screens.entries())
        el.querySelector('.screen-case')!.animate(
          index === by
            ? [{ scale: 1 }, { scale: 0.95 }, { scale: 1.03 }, { scale: 1 }]
            : [{ rotate: '0deg' }, { rotate: '1.6deg' }, { rotate: '-1.2deg' }, { rotate: '0deg' }],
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
    if (!playing) return;
    time = (time + step / 1000) % LENGTH;
    paint();
  }
  /** Runs only while there is something to move and someone to see it. */
  function sync(): void {
    const wanted = onscreen && !document.hidden && (playing || (!touched && !calm.matches));
    if (wanted === !!frame) return;
    cancelAnimationFrame(frame);
    frame = 0;
    if (!wanted) return;
    last = performance.now();
    frame = requestAnimationFrame(tick);
  }

  label();
  paint();
  // The pause card is lettered in the site's own font.
  void document.fonts?.ready.then(paint);
  new IntersectionObserver(([entry]) => {
    onscreen = !!entry?.isIntersecting;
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
