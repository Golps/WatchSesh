import type { ServiceId } from '@watchsesh/shared';
import { PLAYERS } from './players';

type SeekControls = { player: string; controls: string; keys: RegExp };

const SEEK: Readonly<Record<ServiceId, SeekControls>> = {
  netflix: {
    player: '.watch-video',
    controls: '[data-uia="timeline"], [data-uia="control-back10"], [data-uia="control-forward10"]',
    keys: /^(ArrowLeft|ArrowRight)$/,
  },
  youtube: {
    player: '#movie_player',
    controls: '.ytp-progress-bar-container, .ytp-progress-bar, [role="slider"][aria-label*="Seek"]',
    keys: /^(ArrowLeft|ArrowRight|j|J|l|L|[0-9])$/,
  },
  ...(Object.fromEntries(
    Object.values(PLAYERS).map((spec) => [
      spec.id,
      { player: spec.player, controls: spec.seekControls, keys: spec.seekKeys },
    ]),
  ) as Record<keyof typeof PLAYERS, SeekControls>),
};

// Arrow keys in audio and subtitle menus change a local selection. Claiming a
// seek there could publish a sync correction as a viewer action.
const EDIT_FIELD = 'input,textarea,[contenteditable="true"]';
const LOCAL_SELECTION =
  EDIT_FIELD +
  ',select,[role="menu"],[role="listbox"],[role="combobox"],[role="textbox"],[contenteditable=""],[contenteditable="plaintext-only"]';

type SeekTarget = Pick<Element, 'closest'> & {
  readonly shadowRoot?: Pick<ShadowRoot, 'activeElement'> | null;
};

/** A context menu or browser shortcut cannot claim a pending sync seek. */
export function isSeekInput(event: KeyboardEvent | MouseEvent): boolean {
  if (!event.isTrusted || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey)
    return false;
  return 'key' in event ? !event.isComposing : event.button === 0;
}

/** Native seek controls only: profile/chat fields and unrelated shortcuts stay local. */
export function isSeekGesture(service: ServiceId, target: SeekTarget, key?: string): boolean {
  const seek = SEEK[service];
  if (!target.closest(seek.player)) return false;
  if (key === undefined) return !target.closest(EDIT_FIELD) && !!target.closest(seek.controls);
  if (!seek.keys.test(key)) return false;
  if (service === 'youtube' && target.closest('.ytp-volume-slider')) return false;
  // The document sees a web component's host as the key target. Keep the
  // player scope above, but check the focused control inside each open root.
  let focused: SeekTarget | null = target;
  while (focused) {
    if (focused.closest(LOCAL_SELECTION)) return false;
    // A known scrubber may implement its own timeline with a range input.
    if (focused.shadowRoot && focused.closest(seek.controls)) return true;
    focused = focused.shadowRoot?.activeElement ?? null;
  }
  return true;
}

const NETFLIX_PAUSE =
  '.watch-video--bottom-controls-container button[data-uia="control-play-pause-pause"]';
const IGNORE_PAUSE =
  'input,textarea,select,[contenteditable],[role="textbox"],:disabled,[aria-disabled="true"]';

// The decoder may already be paused for a scheduled start. Only an explicit
// Pause identifies the viewer's intent then. A toggle could mean Play.
export function isPauseGesture(
  service: ServiceId,
  target: Pick<Element, 'closest'>,
  video: Pick<Element, 'closest'>,
  event: KeyboardEvent | MouseEvent,
): boolean {
  if (
    !event.isTrusted ||
    event.defaultPrevented ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey
  )
    return false;
  if ('key' in event) {
    if (event.type !== 'keydown' || event.key !== 'MediaPause' || event.repeat || event.isComposing)
      return false;
  } else if (
    event.type !== 'click' ||
    event.button !== 0 ||
    service !== 'netflix' ||
    !target.closest(NETFLIX_PAUSE)
  )
    return false;
  const player = SEEK[service].player;
  const root = target.closest(player);
  const media = target.closest('video,audio');
  return (
    !!root &&
    root === video.closest(player) &&
    (!media || media === video) &&
    !target.closest(IGNORE_PAUSE)
  );
}
