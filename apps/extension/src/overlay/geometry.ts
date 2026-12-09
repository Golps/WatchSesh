export function panelWidth(windowWidth: number, preferred: number | null, docked: boolean): number {
  const maximum = docked ? Math.min(560, windowWidth * 0.5) : Math.max(0, windowWidth - 40);
  const minimum = Math.min(260, maximum);
  const fallback = docked ? Math.min(380, Math.max(260, windowWidth * 0.26)) : 340;
  return Math.round(Math.min(maximum, Math.max(minimum, preferred ?? fallback)));
}

/** Keep at least half the viewport available to a docked player. */
export function dockWidthFor(windowWidth: number, preferred: number | null = null): number | null {
  return windowWidth < 560 ? null : panelWidth(windowWidth, preferred, true);
}

/** Place a fullscreen chat between the native top and bottom controls.
 * Prime Video's main row is at the top, most other services put it below. */
export function floatingPanel(
  preferred: number | null,
  controls?: DOMRect,
): Record<string, string> {
  const topRow = !!controls && controls.height > 0 && controls.bottom < innerHeight / 2;
  const bottomRow = !!controls && controls.height > 0 && controls.top > innerHeight / 2;
  const top = Math.max(
    Math.min(96, Math.max(84, innerHeight * 0.11)),
    topRow ? controls.bottom + 12 : 0,
  );
  const bottom = Math.max(
    Math.min(160, Math.max(80, innerHeight * 0.17)),
    bottomRow ? innerHeight - controls.top + 12 : 0,
  );
  return {
    top: String(top) + 'px',
    right: '20px',
    width: String(panelWidth(innerWidth, preferred, false)) + 'px',
    height: String(Math.max(0, innerHeight - top - bottom)) + 'px',
    'border-radius': '20px',
    'box-shadow': '5px 6px 0 #1c1712',
  };
}
