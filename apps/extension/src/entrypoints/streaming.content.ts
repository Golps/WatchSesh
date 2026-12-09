import { SERVICES, servicePage } from '@watchsesh/shared';
import { defineContentScript } from 'wxt/utils/define-content-script';
import { html5Overlay } from '../overlay/html5-overlay';
import { mountChatOverlay } from '../overlay/mount';
import { html5Service } from '../player/html5-player';
import { PLAYERS, type Html5ServiceId } from '../player/players';
import { runWatchPage } from '../player/watch-page';

/** Disney+, HBO Max, Hulu, Prime Video, Paramount+ and Peacock: one adapter, one entry in players.ts each. */
export default defineContentScript({
  matches: Object.keys(PLAYERS).flatMap((id) => SERVICES[id as Html5ServiceId].pages),
  main(ctx) {
    const id = servicePage(location.href)?.service.id;
    const spec = id && id in PLAYERS ? PLAYERS[id as Html5ServiceId] : null;
    if (!spec) return;
    const overlay = mountChatOverlay(ctx, html5Overlay(spec));
    runWatchPage(ctx, html5Service(spec), overlay.playRefused);
  },
});
