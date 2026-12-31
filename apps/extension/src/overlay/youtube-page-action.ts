import type { ChatLayout } from './frame-messages';
import type { PageActionState } from './player-overlay';

export const YOUTUBE_REOPEN = 'watchsesh-reopen-chat';
/** Keep start/reopen actions in native document flow beside Subscribe. */
export function createYouTubePageAction(owner: () => Element | null) {
  let button: HTMLButtonElement | null = null;
  let state: PageActionState;
  const remove = () => {
    button?.remove();
    button = null;
  };
  return {
    dispose: remove,
    get button() {
      return button;
    },
    layoutKey: () => (button?.isConnected ? 'attached' : 'missing'),
    render(layout: ChatLayout, next: PageActionState) {
      state = next;
      const host =
        (layout.kind === 'start' || layout.kind === 'launcher') && state.ready ? owner() : null;
      if (!host) {
        remove();
        return layout.kind === 'start';
      }
      if (!button) {
        button = document.createElement('button');
        button.type = 'button';
        button.id = YOUTUBE_REOPEN;
        button.addEventListener('click', (event) => {
          event.stopPropagation();
          state.open();
        });
      }
      const starting = layout.kind === 'start';
      const label = starting ? 'Watch together' : 'Open chat';
      if (button.dataset['action'] !== `${layout.kind}:${label}`) {
        button.dataset['action'] = `${layout.kind}:${label}`;
        button.innerHTML = starting
          ? '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="9" cy="7" r="4" fill="none" stroke="currentColor" stroke-width="2"/></svg><span>Watch together</span>'
          : '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M21 11.5a8.5 8.5 0 0 1-12.3 7.6L3 21l1.9-5.7A8.5 8.5 0 1 1 21 11.5Z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg><span>' +
            label +
            '</span>';
      }
      if (button.parentElement !== host) host.append(button);
      button.setAttribute(
        'aria-label',
        layout.kind === 'launcher' && layout.unread
          ? `${label}, ${layout.unread} new messages`
          : label,
      );
      return starting;
    },
  };
}
