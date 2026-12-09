/** Longest display name a person can pick. */
export const NAME_MAX = 64;
/** Longest media title the room keeps. */
export const TITLE_MAX = 256;

const INVISIBLE = /\p{Cc}+/gu;

function tidy(raw: string, limit: number): string {
  return raw.replace(INVISIBLE, '').trim().slice(0, limit);
}

/** A display name safe to show anywhere; blank names become "Guest". */
export function cleanName(raw: string): string {
  return tidy(raw, NAME_MAX) || 'Guest';
}

const NAME_STARTS = ['Popcorn', 'Cozy', 'Midnight', 'Matinee', 'Velvet', 'Neon', 'Lucky', 'Sunny'];
const NAME_ENDS = ['Otter', 'Fox', 'Owl', 'Panda', 'Koala', 'Robot', 'Comet', 'Badger'];

/**
 * A friendly name for someone who hasn't picked one, so nothing stands between
 * an invite and the video. They can change it from their profile at any time.
 */
export function friendlyName(random: () => number = Math.random): string {
  const pick = (words: readonly string[]) =>
    words[Math.floor(random() * words.length)] ?? words[0]!;
  return `${pick(NAME_STARTS)} ${pick(NAME_ENDS)}`;
}

/** A media title safe to show anywhere; may be empty. */
export function cleanTitle(raw: string | undefined): string {
  return raw === undefined ? '' : tidy(raw, TITLE_MAX);
}

const TONES = 6;

/** Which of the six avatar colours a name gets, the same on every screen. */
export function toneFor(name: string): number {
  let mix = 7;
  for (const char of name) mix = Math.imul(mix ^ char.codePointAt(0)!, 0x01000193) >>> 0;
  return mix % TONES;
}

/** Message of an unknown thrown value, for logs only. */
export function describeError(error: unknown): string {
  if (error instanceof Error) return error.message || error.name;
  return typeof error === 'string' ? error : 'unknown';
}
