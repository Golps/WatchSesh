import { SERVICE_PAGES } from '@watchsesh/shared';
import { defineContentScript } from 'wxt/utils/define-content-script';
import { CHAT_BUTTON_CLASS } from '../overlay/player-chat-button';
import { YOUTUBE_REOPEN } from '../overlay/youtube-page-action';

export default defineContentScript({
  matches: [...SERVICE_PAGES],
  runAt: 'document_start',
  main(ctx) {
    const selector = `button.${CHAT_BUTTON_CLASS}, button#${YOUTUBE_REOPEN}`;
    function isolate(event: KeyboardEvent): void {
      if (event.composedPath().some((node) => node instanceof Element && node.matches(selector))) {
        // Keep native button activation, Tab navigation and browser commands.
        event.stopImmediatePropagation();
      }
    }
    for (const type of ['keydown', 'keypress', 'keyup'] as const)
      ctx.addEventListener(window, type, isolate, { capture: true });
  },
});
