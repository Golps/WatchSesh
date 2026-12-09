import { storage } from 'wxt/utils/storage';

// Whether the chat panel on the watch page is open. Shared so the popup's
// "Open chat" and the panel's own collapse button agree.
export const chatOpenItem = storage.defineItem<boolean>('local:watchsesh-chat-open', {
  fallback: true,
});

export const panelWidthItem = storage.defineItem<number | null>('local:watchsesh-panel-width', {
  fallback: null,
});
