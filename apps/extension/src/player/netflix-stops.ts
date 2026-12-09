import type { StreamStop } from '@watchsesh/shared';

// Netflix's own wording when an account plays on more screens than its plan
// allows (help.netflix.com/en/node/29 and the 7121-5006 error pages), and the
// code its browser player shows for it (M7121-5006 and its D/C/F variants).
const TOO_MANY_SCREENS = [
  /too many people are (?:watching|using)/i,
  /account is in use on (?:another|too many) devices?/i,
  /\b[A-Z]{0,2}7121-5006\b/,
];

// Netflix's own wording when it pauses a long binge to check someone is there.
const STILL_WATCHING = [/are you still watching/i];

// Netflix's browser error screens carry a code like M7111-1331 or say
// "Whoops, something went wrong". Anything vaguer is not treated as a stop.
const ERROR_SCREEN = [
  /\b[A-Z]{1,2}\d{4}-\d{4}\b/,
  /whoops,? something went wrong/i,
  /netflix has encountered an error/i,
];

// Subtitles are the only page text a show controls, and scripts hold
// Netflix's translations of every message, shown or not; never read them.
const SKIPPED_SELECTOR = '.player-timedtext, script, style, noscript, template';

/** Classifies the text on Netflix's watch page; null when nothing stopped the stream. */
export function classifyStreamStop(pageText: string): StreamStop | null {
  if (TOO_MANY_SCREENS.some((pattern) => pattern.test(pageText))) return 'screens';
  if (STILL_WATCHING.some((pattern) => pattern.test(pageText))) return 'idle';
  if (ERROR_SCREEN.some((pattern) => pattern.test(pageText))) return 'error';
  return null;
}

/** The watch page's visible wording, without subtitles. */
export function readWatchPageText(root: ParentNode = document.body): string {
  const parts: string[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) =>
      node.parentElement?.closest(SKIPPED_SELECTOR)
        ? NodeFilter.FILTER_REJECT
        : NodeFilter.FILTER_ACCEPT,
  });
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.textContent?.trim();
    if (text) parts.push(text);
  }
  return parts.join(' ');
}
