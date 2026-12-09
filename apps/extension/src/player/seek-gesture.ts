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

/** Native seek controls only: profile/chat fields and unrelated shortcuts stay local. */
export function isSeekGesture(
  service: ServiceId,
  target: Pick<Element, 'closest'>,
  key?: string,
): boolean {
  const seek = SEEK[service];
  if (!target.closest(seek.player)) return false;
  if (target.closest('input,textarea,[contenteditable="true"]')) return false;
  if (key !== undefined) return seek.keys.test(key);
  return !!target.closest(seek.controls);
}
