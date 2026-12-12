import { z } from 'zod';
import type { ErrorCode } from './errors';
import { isSeshCode } from './sesh-code';
import { sessionPasswordSchema } from './wire';
import { NAME_MAX } from './text';

// ---------------------------------------------------------------------------
// The website talks to the extension through window messages that the
// extension's content script on the paired host relays. These are the commands
// the website may send, and what it gets back.
// ---------------------------------------------------------------------------

export const BRIDGE_SOURCES = { site: 'watchsesh:site', extension: 'watchsesh:extension' } as const;

/**
 * Set on the site's root element by the extension's bridge before any page
 * script runs, so the site knows at once whether to wait for an answer.
 */
export const BRIDGE_MARK = 'data-watchsesh-extension';

const roomCode = z.string().refine(isSeshCode);

export const siteCommandSchema = z.discriminatedUnion('do', [
  z.object({ do: z.literal('status') }),
  z.object({
    do: z.literal('join'),
    code: roomCode,
    password: sessionPasswordSchema.optional(),
    // Saved as this browser's name; left out to use the name saved before.
    name: z.string().trim().min(1).max(NAME_MAX).optional(),
    // Where to watch: 'here' turns this website tab into the sesh's tab (an
    // invite), and 'new' opens one.
    tab: z.enum(['here', 'new']),
  }),
  z.object({ do: z.literal('leave'), code: roomCode }),
  z.object({
    do: z.literal('remote'),
    code: roomCode,
    press: z.enum(['play', 'pause', 'back', 'forward']),
  }),
]);

export type SiteCommand = z.output<typeof siteCommandSchema>;

export type ExtensionStatus = {
  readonly version: string;
  /** Older extensions strip the code and act on whichever room is open. */
  readonly roomControls?: true;
  /** Current playback host, independent of support for room-scoped commands. */
  readonly isHost?: boolean;
  readonly link: 'off' | 'reconnecting' | 'live';
  readonly code: string | null;
  readonly notice: ErrorCode | null;
  /** The name this browser joins with; null until the person has picked one. */
  readonly name: string | null;
};

export type SiteAnswer =
  | { readonly ok: true; readonly status: ExtensionStatus }
  | { readonly ok: false; readonly code: ErrorCode };
