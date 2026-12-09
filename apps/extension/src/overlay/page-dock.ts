// Docking for players that fill the window (Netflix, Disney+, HBO Max and the
// other subscription services). When the window is wide enough the chat docks
// beside the player the way Teleparty does: the player box narrows, so the
// service's own controls, subtitles and prompts all stay visible instead of
// sitting under the chat.

const DOCK_ATTRIBUTE = 'data-watchsesh-docked';
const DOCK_WIDTH_PROPERTY = '--watchsesh-dock-width';
const STYLE_ID = 'watchsesh-dock-style';

export type PageDock = { dock(width: number): void; undock(): void };

/** Docks beside the element(s) `player` selects: the box the whole player lives in. */
export function pageDock(player: string): PageDock {
  // position: fixed plus a transform makes the player box the containing block
  // for the service's own fixed-position layers, so they lay out inside it too.
  const css = `
html[${DOCK_ATTRIBUTE}] :is(${player}) {
  position: fixed !important;
  inset: 0 var(${DOCK_WIDTH_PROPERTY}) 0 0 !important;
  width: auto !important;
  height: auto !important;
  max-width: none !important;
  transform: translateZ(0);
  overflow: hidden !important;
}`;
  return {
    dock(width) {
      let style = document.getElementById(STYLE_ID);
      if (!style) {
        style = document.createElement('style');
        style.id = STYLE_ID;
        (document.head ?? document.documentElement).append(style);
      }
      if (style.textContent !== css) style.textContent = css;
      const root = document.documentElement;
      const value = `${width}px`;
      if (
        root.hasAttribute(DOCK_ATTRIBUTE) &&
        root.style.getPropertyValue(DOCK_WIDTH_PROPERTY) === value
      )
        return;
      root.style.setProperty(DOCK_WIDTH_PROPERTY, value);
      root.setAttribute(DOCK_ATTRIBUTE, '');
      notifyPlayerResized();
    },
    undock() {
      const root = document.documentElement;
      if (!root.hasAttribute(DOCK_ATTRIBUTE)) return;
      root.removeAttribute(DOCK_ATTRIBUTE);
      root.style.removeProperty(DOCK_WIDTH_PROPERTY);
      notifyPlayerResized();
    },
  };
}

// Players that size the picture from the window re-measure on resize.
function notifyPlayerResized(): void {
  window.dispatchEvent(new Event('resize'));
}
