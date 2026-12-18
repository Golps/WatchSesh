// Sesh codes are ten characters from an alphabet without look-alikes (no I,
// O, 0 or 1), so a code read aloud or retyped from a screenshot still works.
const SYMBOLS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const LENGTH = 10;
const SHAPE = new RegExp(`^[${SYMBOLS}]{${LENGTH}}$`);

export function isSeshCode(value: string): boolean {
  return SHAPE.test(value);
}

/** A fresh random sesh code. */
export function newSeshCode(): string {
  const picks = crypto.getRandomValues(new Uint8Array(LENGTH));
  // 256 is a multiple of the 32 symbols, so every symbol is equally likely.
  return Array.from(picks, (pick) => SYMBOLS[pick % SYMBOLS.length]).join('');
}

/**
 * Drops what a message or sentence wraps around a pasted link or code:
 * spaces, quotes, brackets and closing punctuation such as a full stop.
 * Invite links and codes never start or end with any of these.
 */
export function trimPasted(input: string): string {
  return input
    .trim()
    .replace(/^[(<[{"'“‘]+/u, '')
    .replace(/[)>\]}"'”’.,;:!?…]+$/u, '');
}

/**
 * The sesh code in whatever someone pasted: the code itself (any case, with
 * spaces or dashes), or a whole invite link carrying `room=CODE`.
 */
export function readSeshCode(pasted: string): string | null {
  const input = trimPasted(pasted);
  const fromLink = /[#?&]room=([\w -]+)/.exec(input)?.[1];
  const candidate = (fromLink ?? input).toUpperCase().replace(/[\s-]/g, '');
  return isSeshCode(candidate) ? candidate : null;
}
