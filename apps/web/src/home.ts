import { startWall } from './wall';

/** Wire the homepage pieces that need more than CSS. */
export function initHome(): void {
  const tabs = [...document.querySelectorAll<HTMLButtonElement>('.service-tab')];
  function open(chosen: HTMLButtonElement): void {
    for (const tab of tabs) {
      const shown = tab === chosen;
      tab.setAttribute('aria-selected', String(shown));
      tab.tabIndex = shown ? 0 : -1;
      document.getElementById(tab.getAttribute('aria-controls')!)!.hidden = !shown;
    }
  }
  for (const [index, tab] of tabs.entries()) {
    tab.addEventListener('click', () => open(tab));
    tab.addEventListener('keydown', (event) => {
      const columns = getComputedStyle(tab.parentElement!).gridTemplateColumns.split(' ').length;
      const next = {
        ArrowLeft: index - 1,
        ArrowRight: index + 1,
        ArrowUp: index - columns,
        ArrowDown: index + columns,
        Home: 0,
        End: tabs.length - 1,
      }[event.key];
      if (next === undefined) return;
      event.preventDefault();
      const target = tabs[(next + tabs.length) % tabs.length]!;
      open(target);
      target.focus();
    });
  }

  // The service card holds the official artwork. The hero lists copies of it.
  const list = document.querySelector<HTMLElement>('.hero-services ul');
  for (const tab of list ? tabs : []) {
    const item = document.createElement('li');
    const logo = tab.firstElementChild!.cloneNode(true) as HTMLElement;
    // SVG gradient references resolve to the original definitions in the same document.
    logo.querySelector('defs')?.remove();
    item.append(logo);
    list!.append(item);
  }

  const wall = document.querySelector<HTMLElement>('.wall');
  if (wall) startWall(wall, document.querySelector<HTMLElement>('.wall-status')!);
}
