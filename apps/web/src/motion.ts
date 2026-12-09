const reduced = matchMedia('(prefers-reduced-motion: reduce)');

/** A short horizontal shake, the familiar "not quite" cue for a rejected entry. */
export function shake(target: Element): void {
  if (reduced.matches) return;
  target.animate(
    [
      { transform: 'translateX(0)' },
      { transform: 'translateX(-7px)' },
      { transform: 'translateX(6px)' },
      { transform: 'translateX(-4px)' },
      { transform: 'translateX(2px)' },
      { transform: 'translateX(0)' },
    ],
    { duration: 420, easing: 'cubic-bezier(0.36, 0.07, 0.19, 0.97)' },
  );
}

/** A brief springy swell that confirms an action landed. */
export function pop(target: Element): void {
  if (reduced.matches) return;
  target.animate([{ scale: 1 }, { scale: 1.06 }, { scale: 1 }], {
    duration: 360,
    easing: 'cubic-bezier(0.34, 1.36, 0.64, 1)',
  });
}

/** Fades an element out, then hides it. Cancelling the fade keeps it shown. */
export async function fadeOut(target: HTMLElement): Promise<void> {
  if (reduced.matches || target.hidden) {
    target.hidden = true;
    return;
  }
  const fade = target.animate([{ opacity: 1 }, { opacity: 0, translate: '0 8px' }], {
    duration: 220,
    easing: 'ease-in',
  });
  await fade.finished.then(
    () => (target.hidden = true),
    () => {},
  );
}

/**
 * Slides a segmented control's highlight to the selected tab. The tablist draws
 * the highlight from --tab-x and --tab-w once `data-indicator` is set.
 */
export function placeTabIndicator(tablist: HTMLElement): void {
  const tab = tablist.querySelector<HTMLElement>('[aria-selected="true"]');
  if (!tab?.offsetWidth) return;
  tablist.style.setProperty('--tab-x', `${tab.offsetLeft}px`);
  tablist.style.setProperty('--tab-w', `${tab.offsetWidth}px`);
  tablist.dataset['indicator'] = '';
}
/** Keeps the highlight in place as the tablist appears or resizes. */
export function watchTabIndicator(tablist: HTMLElement): void {
  new ResizeObserver(() => placeTabIndicator(tablist)).observe(tablist);
}
