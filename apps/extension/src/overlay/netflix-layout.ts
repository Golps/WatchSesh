// Netflix's watch page renders the player inside `.watch-video` (a UI hook
// other Netflix extensions rely on as well, not a published API). When it is
// present the chat docks beside it (see page-dock.ts); anywhere else it floats.
import { pageDock } from './page-dock';

export { dockWidthFor } from './geometry';

const PLAYER_SELECTOR = '.watch-video';
const dock = pageDock(PLAYER_SELECTOR);

export function hasNetflixPlayer(): boolean {
  return document.querySelector(PLAYER_SELECTOR) !== null;
}

export const dockPlayer = dock.dock;
export const undockPlayer = dock.undock;
