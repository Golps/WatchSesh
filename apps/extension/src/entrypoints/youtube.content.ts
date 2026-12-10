import { SERVICES } from '@watchsesh/shared';
import { defineContentScript } from 'wxt/utils/define-content-script';
import { runWatchPage } from '../player/watch-page';
import { youtubeOverlay } from '../overlay/youtube-overlay';
import { mountChatOverlay } from '../overlay/mount';
import { youtubeService } from '../player/youtube';

export default defineContentScript({
  matches: [...SERVICES.youtube.pages],
  main(ctx) {
    const overlay = mountChatOverlay(ctx, youtubeOverlay());
    runWatchPage(ctx, youtubeService(overlay.reloadHint), overlay.playRefused);
  },
});
