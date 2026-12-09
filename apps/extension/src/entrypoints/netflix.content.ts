import { SERVICES } from '@watchsesh/shared';
import { defineContentScript } from 'wxt/utils/define-content-script';
import { netflixOverlay } from '../overlay/netflix-overlay';
import { mountChatOverlay } from '../overlay/mount';
import { netflixService } from '../player/netflix';
import { runWatchPage } from '../player/watch-page';

export default defineContentScript({
  matches: [...SERVICES.netflix.pages],
  main(ctx) {
    const overlay = mountChatOverlay(ctx, netflixOverlay());
    runWatchPage(ctx, netflixService(), overlay.playRefused);
  },
});
