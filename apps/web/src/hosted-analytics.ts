// Anonymous counts for WatchSesh.com, listed in PRIVACY.md. __HOSTED_ANALYTICS__ is
// true only in an official build with the switch on, so other builds drop this code.
type PageEvent = 'demo-controls' | 'demo-chat' | 'room-joined';

const sent = new Set<PageEvent>();

function optedOut(): boolean {
  const { doNotTrack, globalPrivacyControl } = navigator as Navigator & {
    globalPrivacyControl?: boolean;
  };
  return globalPrivacyControl === true || doNotTrack === '1' || doNotTrack === 'yes';
}

/** Counts something once per page load, unless the visitor opted out. Never throws or waits. */
export function countOnce(event: PageEvent): void {
  if (!__HOSTED_ANALYTICS__) return;
  try {
    if (location.origin !== 'https://watchsesh.com' || optedOut() || sent.has(event)) return;
    sent.add(event);
    void fetch('/api/analytics/' + event, {
      method: 'POST',
      credentials: 'omit',
      // With the site's no-referrer policy, browsers would hide the Origin the server checks.
      referrerPolicy: 'origin',
      // Joining a room can send this tab to the video.
      keepalive: true,
    }).catch(() => {});
  } catch {
    // Counting must never disturb the page.
  }
}

/** Repeats the visitor's opt-out for browsers that show it to pages but not in their headers. */
export function optOutHeaders(): Record<string, string> {
  return __HOSTED_ANALYTICS__ && optedOut() ? { 'X-WatchSesh-Opt-Out': '1' } : {};
}
