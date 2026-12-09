// Every error a person can see has a short code from this catalog. Screens
// show only `message` with the code beside it; the website's /errors page
// lists `cause` and `fix` so anyone can look a code up. Technical detail goes
// to the console or server logs, never on screen.
//

export type ErrorEntry = {
  /** The short line people see next to the code. */
  readonly message: string;
  /** What happened, in plain words. */
  readonly cause: string;
  /** What to try. */
  readonly fix: string;
};

/** The letter each code starts with, and the area it covers. */
export const ERROR_AREAS = {
  J: 'Joining and seshes',
  N: 'Connection',
  P: 'Video and the player',
  C: 'Voice and video',
  E: 'Extension and browser',
  S: 'Something unexpected',
} as const;

export const ERRORS = {
  J01: {
    message: "We couldn't find that sesh.",
    cause: 'No open sesh uses that code. It may have ended, or the code has a typo.',
    fix: 'Check the code, or ask for a fresh invite.',
  },
  J02: {
    message: 'This sesh is full.',
    cause: 'A sesh holds 4 people.',
    fix: 'Try again when someone leaves, or start your own sesh.',
  },
  J03: {
    message: "You're already in a sesh.",
    cause: 'This browser can be in one sesh at a time.',
    fix: 'Leave your current sesh first.',
  },
  J04: {
    message: 'Too many tries to join.',
    cause: 'This connection tried to join too many times in a row.',
    fix: 'Wait a minute, then try again.',
  },
  J05: {
    message: "We couldn't verify this browser.",
    cause: "Cloudflare's browser check, which protects new seshes from bots, didn't pass.",
    fix: 'Try again. If it keeps happening, pause ad blockers or VPNs for your WatchSesh site.',
  },
  J06: {
    message: 'The browser check expired.',
    cause: 'The browser check is only valid for a short time.',
    fix: 'Try again.',
  },
  J07: {
    message: "The browser check didn't load.",
    cause: "Cloudflare's browser check couldn't be loaded.",
    fix: 'Check your connection and allow challenges.cloudflare.com, then try again.',
  },
  J08: {
    message: 'This sesh has ended.',
    cause: 'Seshes close when everyone has been gone for a while, and after 12 hours at most.',
    fix: 'Start a new sesh and share a fresh invite.',
  },
  J09: {
    message: "You're no longer in this sesh.",
    cause: 'The sesh no longer has a spot for this browser, usually after a long disconnect.',
    fix: 'Join again with the invite code.',
  },
  J10: {
    message: "Couldn't start the sesh.",
    cause: 'The new sesh code was already taken.',
    fix: 'Try again.',
  },
  J11: {
    message: 'Choose your name first.',
    cause: 'This browser has no name saved for seshes yet.',
    fix: 'Pick the name everyone will see, then join again.',
  },
  J12: {
    message: 'The host is in control of playback.',
    cause: 'The host made play, pause and skip theirs alone in this sesh.',
    fix: 'Ask the host, or ask them to let everyone control playback from the chat.',
  },
  J13: {
    message: 'Only the host can manage this sesh.',
    cause: 'This action requires the current host.',
    fix: 'Ask the host to make this change.',
  },
  J14: {
    message: 'The host removed you from this sesh.',
    cause: 'The host ended your membership and call access.',
    fix: 'Ask the host before joining again.',
  },
  J15: {
    message: 'Enter the sesh password to join.',
    cause: 'This sesh is password protected; the password was missing or did not match.',
    fix: 'Ask the host for the password and try again.',
  },
  J16: {
    message: 'Too many password attempts. Wait a minute.',
    cause: 'Too many wrong passwords were tried from this browser in a row.',
    fix: 'Wait a minute before trying again.',
  },
  J17: {
    message: 'That message is no longer available to reply to.',
    cause: 'The room only keeps its latest messages.',
    fix: 'Start a new message in the main chat.',
  },
  J18: {
    message: 'An invitation is required.',
    cause: 'Your access pass is missing, expired, or revoked.',
    fix: 'Open your host’s WatchSesh site, enter your access pass, then try again.',
  },
  J19: {
    message: 'WatchSesh is taking a break.',
    cause: 'The service is paused for maintenance.',
    fix: 'Try again later. The public demo is still available.',
  },
  N01: {
    message: "Can't reach WatchSesh.",
    cause: "The connection to the WatchSesh server couldn't be opened.",
    fix: 'Check your internet connection, then try again.',
  },
  N02: {
    message: 'Connection lost.',
    cause: 'The connection to the WatchSesh server closed before WatchSesh answered.',
    fix: 'WatchSesh reconnects on its own. Try again in a moment.',
  },
  N03: {
    message: 'Too many connections from your network.',
    cause: 'Your network opened a lot of connections in a short time.',
    fix: 'Wait a minute, then try again.',
  },
  N04: {
    message: 'Reconnecting. Try again in a moment.',
    cause: 'WatchSesh is reconnecting to the sesh.',
    fix: 'Wait for the reconnect, then try again.',
  },
  N05: {
    message: 'WatchSesh took too long to answer.',
    cause: 'A request to the WatchSesh server timed out.',
    fix: 'Check your connection, then try again.',
  },
  N06: {
    message: 'Too many messages at once.',
    cause: 'This browser sent more than the sesh allows in a few seconds.',
    fix: 'Wait a moment. WatchSesh reconnects on its own.',
  },
  P01: {
    message: 'Open a movie, show or video first.',
    cause: "This tab isn't playing something WatchSesh can sync.",
    fix: 'Start a title on a supported service, or a regular YouTube video, then try again.',
  },
  P02: {
    message: 'The player is still loading.',
    cause: 'The player hasn’t finished loading supported video content yet.',
    fix: 'Wait for the video to start, then try again.',
  },
  P03: {
    message: 'Your sesh has no video tab.',
    cause: 'The video tab connected to this sesh was closed or never connected.',
    fix: 'Open your video from the sesh page, or join again from the extension.',
  },
  P04: {
    message: "Couldn't open your video.",
    cause: "The browser didn't open a new video tab.",
    fix: 'Open the video’s service yourself, then join from the extension.',
  },
  P05: {
    message: 'Your sesh tab left its video service.',
    cause: 'The tab connected to this sesh went to another site.',
    fix: 'Go back to your video service in that tab to keep watching together.',
  },
  C01: {
    message: "Voice and video aren't available.",
    cause: "This WatchSesh server isn't set up for calls.",
    fix: 'Chat still works.',
  },
  C02: {
    message: 'Voice and video are at capacity right now.',
    cause: 'WatchSesh has reached its limit for calls, or can’t check it at the moment.',
    fix: 'Chat and syncing still work. Calls come back on their own soon.',
  },
  C03: {
    message: "WatchSesh can't use your microphone.",
    cause: 'The browser blocked the microphone or camera for WatchSesh.',
    fix: "Allow the microphone (and camera) for WatchSesh in your browser's site settings, then try again.",
  },
  C04: {
    message: "Couldn't find a microphone or camera.",
    cause: 'The browser found no microphone, or no camera for a video call.',
    fix: 'Connect one, or check that another app is not using it.',
  },
  C05: {
    message: 'Your microphone stopped working.',
    cause: 'The microphone was unplugged or taken over by another app.',
    fix: 'Reconnect it and choose Retry microphone.',
  },
  C06: {
    message: "Couldn't reach the call service.",
    cause: "Cloudflare's call service didn't answer.",
    fix: 'Try joining the call again in a moment.',
  },
  C07: {
    message: 'Too many call reconnects.',
    cause: 'This browser rejoined the call more times than a sesh allows.',
    fix: 'Leave the sesh and join it again.',
  },
  C08: {
    message: 'Call connection dropped. Reconnecting…',
    cause: 'The connection to the call service was interrupted.',
    fix: 'Nothing to do. It reconnects on its own.',
  },
  C09: {
    message: 'Join the sesh before joining the call.',
    cause: 'The call was opened without a current sesh membership.',
    fix: 'Join the sesh again, then join the call.',
  },
  C10: {
    message: 'This call belongs to someone else.',
    cause: 'This browser tried to change a call connection that another person opened.',
    fix: 'Leave the call and join it again.',
  },
  C11: {
    message: 'Video is at capacity right now. Voice works.',
    cause: 'WatchSesh has reached its limit for video in calls.',
    fix: 'Keep talking with voice. Video comes back on its own soon.',
  },
  C12: {
    message: 'Calls are paused right now.',
    cause: 'Voice and video are temporarily disabled by the service owner.',
    fix: 'Keep watching and chatting. Try the call again later.',
  },
  E01: {
    message: "This page can't control WatchSesh.",
    cause:
      "The extension only takes commands from your connected WatchSesh site, or the call came from a page that isn't WatchSesh.",
    fix: 'Open your connected site, and make sure the extension is the latest version.',
  },
  E02: {
    message: "Couldn't read this tab.",
    cause: "The browser didn't tell WatchSesh which tab is open.",
    fix: 'Close the WatchSesh menu and open it again.',
  },
  E03: {
    message: "Couldn't copy. Share the code instead.",
    cause: "The browser didn't allow copying to the clipboard.",
    fix: 'Share the invite code shown above.',
  },
  E04: {
    message: 'Reload this page.',
    cause: 'The extension was updated or reloaded while this page was open.',
    fix: 'Reload the page.',
  },
  E05: {
    message: "WatchSesh extension wasn't found.",
    cause: "The extension didn't answer this page.",
    fix: 'Install or turn on the WatchSesh extension, then reload this page.',
  },
  S01: {
    message: 'Something went wrong.',
    cause: 'Something unexpected happened in this browser. Details are in the browser console.',
    fix: 'Try again. If it keeps happening, reload the page or restart the browser.',
  },
  S02: {
    message: 'Something went wrong on our side.',
    cause: 'The WatchSesh server hit an unexpected problem.',
    fix: 'Try again in a moment.',
  },
  S03: {
    message: 'Update WatchSesh, then try again.',
    cause:
      "The extension and the server don't understand each other, usually because one is out of date.",
    fix: 'Update the extension and reload the page.',
  },
} as const satisfies Record<`${keyof typeof ERROR_AREAS}${number}`, ErrorEntry>;

export type ErrorCode = keyof typeof ERRORS;

export const ERROR_CODES = Object.keys(ERRORS) as [ErrorCode, ...ErrorCode[]];

export function isErrorCode(value: unknown): value is ErrorCode {
  return typeof value === 'string' && Object.hasOwn(ERRORS, value);
}

/**
 * An error people may see. `code` is an own enumerable property so it
 * survives extension messaging, which copies an error's own fields.
 */
export class WatchSeshError extends Error {
  readonly code: ErrorCode;

  constructor(code: ErrorCode, options?: ErrorOptions) {
    super(ERRORS[code].message, options);
    this.name = 'WatchSeshError';
    this.code = code;
  }
}

export type UserError = { readonly code: ErrorCode; readonly message: string };

export function userError(code: ErrorCode): UserError {
  return { code, message: ERRORS[code].message };
}

/**
 * What to show for `error`: its catalog entry when it carries a code (a
 * WatchSeshError, a copy of one from another context, or a bare code), else
 * `fallback`. Anything without a code is logged, since only the console will
 * say what it really was.
 */
export function toUserError(error: unknown, fallback: ErrorCode): UserError {
  const code = isErrorCode(error)
    ? error
    : isErrorCode((error as { code?: unknown } | null)?.code)
      ? (error as { code: ErrorCode }).code
      : null;
  // An extension reload leaves old watch-page scripts unable to message the
  // replacement background. Tell the viewer how to recover instead of S01.
  const message = (error as { message?: unknown } | null)?.message;
  const staleContext =
    typeof message === 'string' &&
    (/extension context invalidated/i.test(message) ||
      /could not establish connection\. receiving end does not exist/i.test(message));
  if (!code && staleContext) return userError('E04');
  if (!code) console.warn(`WatchSesh ${fallback}`, error);
  return userError(code ?? fallback);
}
