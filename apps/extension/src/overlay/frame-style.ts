/**
 * The styles every WatchSesh frame on a watch page starts from. Kept free of
 * imports so the browser tests can place a frame exactly as the watch page does.
 */
export const FRAME_BASE: Record<string, string> = {
  position: 'fixed',
  'pointer-events': 'auto',
  'z-index': '2147483647',
  display: 'block',
  margin: '0',
  padding: '0',
  border: '0',
  top: 'auto',
  right: 'auto',
  bottom: 'auto',
  left: 'auto',
  width: '0',
  height: '0',
  'max-width': 'none',
  'max-height': 'none',
  // translate, scale and opacity are left free for the open and close motion.
  transform: 'none',
  background: 'transparent',
  // A frame whose color scheme differs from its document's gets an opaque
  // backdrop. `normal` follows the host page (its color-scheme meta tag), so
  // both sides are pinned to the same explicit scheme instead: the frame here,
  // the document in styles/theme.css.
  'color-scheme': 'light',
  'border-radius': '0',
  'box-shadow': 'none',
  'backdrop-filter': 'none',
  '-webkit-backdrop-filter': 'none',
};

export function toCss(properties: Record<string, string>): string {
  return Object.entries(properties)
    .map(([name, value]) => `${name}: ${value} !important`)
    .join('; ');
}
