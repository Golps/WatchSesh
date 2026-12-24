import { startWall } from './wall';

const STICKERS = ['netflix', 'youtube', 'disneyplus', 'hulu', 'primevideo'];

/** Wire the homepage pieces that need more than CSS. */
export function initHome(): void {
  const tiles = new Map(
    [...document.querySelectorAll<HTMLButtonElement>('.service-tile')].map((tile) => [
      tile.dataset['service']!,
      tile,
    ]),
  );
  function open(name: string | null): void {
    for (const [key, tile] of tiles) {
      const shown = key === name;
      tile.setAttribute('aria-expanded', String(shown));
      document.getElementById(tile.getAttribute('aria-controls')!)!.hidden = !shown;
    }
  }
  for (const [name, tile] of tiles) {
    tile.addEventListener('click', () =>
      open(tile.getAttribute('aria-expanded') === 'true' ? null : name),
    );
    const note = document.getElementById(tile.getAttribute('aria-controls')!)!;
    note.querySelector('.note-close')!.addEventListener('click', () => {
      open(null);
      tile.focus();
    });
  }

  // The service wall holds the official artwork. The hero borrows copies of it.
  const stickers = document.querySelector<HTMLElement>('.stickers');
  if (stickers)
    for (const name of STICKERS) {
      const tile = tiles.get(name);
      if (!tile) continue;
      const sticker = document.createElement('button');
      sticker.type = 'button';
      sticker.className = `sticker button sticker-${name}`;
      const logo = tile.firstElementChild!.cloneNode(true) as HTMLElement;
      // SVG gradient references resolve to the original definitions in the same document.
      logo.querySelector('defs')?.remove();
      sticker.append(logo);
      sticker.addEventListener('click', () => {
        open(name);
        tile.scrollIntoView({ block: 'center' });
        tile.focus({ preventScroll: true });
      });
      fling(sticker);
      stickers.append(sticker);
    }

  const wall = document.querySelector<HTMLElement>('.wall');
  if (wall) startWall(wall, document.querySelector<HTMLElement>('.wall-status')!);
}

/** Lets a mouse pull a sticker around. It springs home on release. */
function fling(sticker: HTMLElement): void {
  let from: { x: number; y: number } | null = null;
  let moved = false;
  sticker.addEventListener('pointerdown', (event) => {
    if (event.pointerType !== 'mouse' || event.button) return;
    from = { x: event.clientX, y: event.clientY };
    moved = false;
    sticker.setPointerCapture(event.pointerId);
  });
  sticker.addEventListener('pointermove', (event) => {
    if (!from) return;
    const x = event.clientX - from.x;
    const y = event.clientY - from.y;
    if (!moved && Math.hypot(x, y) < 5) return;
    moved = true;
    sticker.classList.add('is-held');
    sticker.style.setProperty('--drag', `${x}px ${y}px`);
  });
  const release = () => {
    from = null;
    sticker.classList.remove('is-held');
    sticker.style.removeProperty('--drag');
  };
  sticker.addEventListener('pointerup', release);
  sticker.addEventListener('pointercancel', release);
  // Letting go of a dragged sticker is not a click.
  sticker.addEventListener(
    'click',
    (event) => {
      if (!moved) return;
      moved = false;
      event.stopImmediatePropagation();
    },
    { capture: true },
  );
}
