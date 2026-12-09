// A tap is often over before a press would show, so a pressed control stays
// down for a beat (the `pressed` class in brand.css) and then springs back.
const HOLD_MS = 110;

export function holdPresses(
  selector = '.raised, .quiet, .switch, .volume-mute',
  root: Document = document,
): void {
  root.addEventListener('pointerdown', (event) => {
    const target = event.target instanceof Element ? event.target.closest(selector) : null;
    if (!target || target.matches(':disabled, [aria-disabled="true"]')) return;
    const start = performance.now();
    target.classList.add('pressed');
    const view = root.defaultView ?? window;
    const release = (): void => {
      view.removeEventListener('pointerup', release);
      view.removeEventListener('pointercancel', release);
      setTimeout(
        () => target.classList.remove('pressed'),
        Math.max(0, HOLD_MS - (performance.now() - start)),
      );
    };
    view.addEventListener('pointerup', release);
    view.addEventListener('pointercancel', release);
  });
}
