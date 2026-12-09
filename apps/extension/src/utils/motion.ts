import { slide as svelteSlide, type SlideParams, type TransitionConfig } from 'svelte/transition';
import { backOut } from 'svelte/easing';

/**
 * One motion language for the popup, the chat and the watch page: things
 * arrive quickly and settle softly, and leave faster than they came, the way
 * macOS and iOS move. With Reduce Motion on, nothing travels or scales; the
 * same changes happen as quick fades or instantly.
 */

/** Settles softly: for anything arriving or growing. */
export const EASE_OUT = 'cubic-bezier(0.22, 1, 0.36, 1)';
/** Picks up speed: for anything leaving. */
export const EASE_IN = 'cubic-bezier(0.4, 0, 1, 1)';

export const ENTER_MS = 260;
export const EXIT_MS = 160;

export function prefersReducedMotion(): boolean {
  return matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** The same curve as EASE_OUT, for Svelte transitions and animations. */
export function easeOut(t: number): number {
  return 1 - Math.pow(1 - t, 4);
}

function easeIn(t: number): number {
  return t * t * t;
}

interface RiseParams {
  /** Distance travelled, in px; negative comes from above. */
  y?: number;
  x?: number;
  duration?: number;
}

/** Fades in while settling into place from a few pixels away. */
export function rise(
  _node: Element,
  { y = 6, x = 0, duration = ENTER_MS }: RiseParams = {},
): TransitionConfig {
  if (prefersReducedMotion()) return { duration: 120, css: (t) => `opacity: ${t}` };
  return {
    duration,
    easing: easeOut,
    css: (t, u) => `opacity: ${t}; transform: translate(${u * x}px, ${u * y}px)`,
  };
}

/** Fades out while drifting a few pixels, faster than it arrived. */
export function sink(
  _node: Element,
  { y = 4, x = 0, duration = EXIT_MS }: RiseParams = {},
): TransitionConfig {
  if (prefersReducedMotion()) return { duration: 100, css: (t) => `opacity: ${t}` };
  return {
    duration,
    easing: easeIn,
    css: (t, u) => `opacity: ${t}; transform: translate(${u * x}px, ${u * y}px)`,
  };
}

/** Opens or closes a row in place, pushing what is below it smoothly. */
export function slide(node: Element, params: SlideParams = {}): TransitionConfig {
  if (prefersReducedMotion()) return { duration: 0 };
  return svelteSlide(node, { duration: 220, easing: easeOut, ...params });
}

/** Grows in with a slight overshoot: for badges, avatars and small marks. */
export function pop(_node: Element, { duration = 320, from = 0.6 } = {}): TransitionConfig {
  if (prefersReducedMotion()) return { duration: 120, css: (t) => `opacity: ${t}` };
  return {
    duration,
    easing: backOut,
    css: (t) => `opacity: ${Math.min(1, t * 2)}; transform: scale(${from + (1 - from) * t})`,
  };
}
