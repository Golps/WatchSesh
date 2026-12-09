// The browser check the extension frames when someone starts a sesh from the
// popup or a supported video player: rooms are only made behind Cloudflare Turnstile,
// and Turnstile only runs on this site. The token goes to whichever extension
// page framed this one; this page's headers only let extension pages and
// supported watch pages frame it, and a token can do nothing but make a room.

import { toUserError } from '@watchsesh/shared';
import { humanCheckToken } from './human-check';

export type CheckMessage = { source: 'watchsesh-check' } & (
  | { token: string }
  | { interactive: true }
  | { code: string }
);

function tell(message: Omit<CheckMessage, 'source'>): void {
  window.parent.postMessage({ source: 'watchsesh-check', ...message }, '*');
}

const theme = new URLSearchParams(location.search).get('theme');
if (theme === 'light' || theme === 'dark') document.documentElement.dataset['theme'] = theme;

humanCheckToken(document.getElementById('check')!, () => tell({ interactive: true }))
  .then((token) => tell({ token }))
  .catch((error: unknown) => tell({ code: toUserError(error, 'J05').code }));
