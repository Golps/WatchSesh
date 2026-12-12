import type { BotName } from '../bot-kit';

export type Gesture = 'notice' | 'listen' | 'amused' | 'speak';
export interface Cam {
  readonly name: BotName;
  readonly track: MediaStreamTrack | null;
  readonly avatar: string;
  react(gesture: Gesture): void;
  reset(): void;
}

// Frame numbers in the original 24 fps takes. End on open eyes, before the
// broad smile. Each cut includes the return to a resting pose where possible.
type Shot = readonly [first: number, last: number];
type Attention = 'quiet' | 'notice' | 'listen';
type Take = Record<Attention, Shot[]> & { amused: Shot; speak: Shot; pace: number };

const takes: Record<BotName, Take> = {
  pip: {
    // Maya watches quietly. Save the long head tilt for a missing friend.
    quiet: [
      [174, 212],
      [0, 26],
      [180, 214],
      [4, 29],
    ],
    notice: [
      [19, 100],
      [26, 79],
      [9, 67],
    ],
    listen: [
      [174, 211],
      [3, 31],
    ],
    amused: [106, 180],
    speak: [155, 184],
    pace: 0.86,
  },
  bun: {
    // Alex leans in and follows the action. His is the big, late laugh.
    quiet: [
      [22, 88],
      [3, 68],
      [37, 104],
      [16, 96],
    ],
    notice: [
      [48, 96],
      [9, 76],
    ],
    listen: [
      [4, 48],
      [36, 105],
    ],
    amused: [97, 201],
    speak: [168, 199],
    pace: 0.83,
  },
  mo: {
    // Emma straightens, raises an eyebrow and sometimes gives a wry half-smile.
    quiet: [
      [35, 102],
      [65, 117],
      [20, 84],
      [46, 114],
    ],
    notice: [
      [26, 83],
      [48, 113],
      [10, 69],
    ],
    listen: [
      [58, 114],
      [11, 63],
    ],
    amused: [109, 146],
    speak: [117, 148],
    pace: 0.84,
  },
  dot: {
    // Ravi looks off to the side. His speaking take includes a hand gesture.
    quiet: [
      [42, 100],
      [13, 82],
      [31, 98],
      [56, 106],
    ],
    notice: [
      [16, 79],
      [45, 100],
      [3, 66],
    ],
    listen: [
      [29, 94],
      [53, 103],
    ],
    amused: [100, 186],
    speak: [160, 195],
    pace: 0.85,
  },
};

export function reactions(name: BotName, video: HTMLVideoElement, random = Math.random) {
  const take = takes[name];
  const previous: Record<Attention, number> = { quiet: -1, notice: -1, listen: -1 };
  let end = 0;
  let lastFrame = -1;
  let rest = 0;
  let gesture: Gesture | null = null;
  let transition = 0;

  function cut([first, last]: Shot, pace: number): void {
    rest = 0;
    end = last;
    video.playbackRate = pace;
    if (lastFrame >= first && lastFrame < first + 6) return;
    transition = lastFrame < 0 ? 0 : 2;
    video.currentTime = (first + 0.25) / 24;
    lastFrame = -1;
  }

  // Vary the entry and length even when a visitor repeats the same interruption.
  function pick(kind: Attention): Shot {
    const options = take[kind];
    const last = previous[kind];
    const count = last < 0 ? options.length : options.length - 1;
    const index = (last + 1 + Math.floor(random() * count)) % options.length;
    previous[kind] = index;
    return options[index]!;
  }

  function quiet(): void {
    gesture = null;
    cut(pick('quiet'), take.pace * (0.93 + random() * 0.14));
  }

  quiet();
  return {
    reset: quiet,
    react(next: Gesture): void {
      if (next === gesture || (gesture && next === 'speak')) return;
      gesture = next;
      const shot = next === 'notice' || next === 'listen' ? pick(next) : take[next];
      cut(shot, 0.91 + random() * 0.15);
    },
    get resting() {
      return rest > 0;
    },
    /** Only spend decode time on actual movement. Rest uses visible demo time. */
    frame(dt: number, resume: () => void): number {
      if (rest > 0) {
        rest -= Math.min(dt, 0.25);
        if (rest <= 0) {
          quiet();
          resume();
        }
        return 0;
      }
      if (video.readyState < 2 || video.seeking) return 0;
      const frame = Math.floor(video.currentTime * 24);
      if (frame >= end || (lastFrame >= 0 && frame < lastFrame)) {
        // The canvas retains the last complete frame, even on a throttled tab.
        video.pause();
        // Long freezes read as a stalled call. Keep short, independent rests
        // between complete takes without redrawing the same frame.
        rest = gesture ? 0.1 + random() * 0.16 : 0.26 + random() * 0.32;
        gesture = null;
        return 0;
      }
      if (frame === lastFrame) return 0;
      lastFrame = frame;
      // Blend just the cut, then show the next recorded frame at full opacity.
      if (transition) return 1 / transition--;
      return 1;
    },
  };
}
