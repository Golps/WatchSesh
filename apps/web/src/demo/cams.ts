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
type Take = Record<Gesture, Shot> & { quiet: Shot[]; pace: number };

const takes: Record<BotName, Take> = {
  pip: {
    // Maya watches quietly. Save the long head tilt for a missing friend.
    quiet: [
      [178, 205],
      [196, 214],
      [182, 202],
      [193, 208],
    ],
    notice: [19, 100],
    listen: [162, 187],
    amused: [106, 180],
    speak: [155, 184],
    pace: 0.75,
  },
  bun: {
    // Alex leans in and follows the action. His is the big, late laugh.
    quiet: [
      [27, 62],
      [42, 89],
      [55, 101],
      [13, 57],
    ],
    notice: [48, 96],
    listen: [4, 48],
    amused: [97, 201],
    speak: [168, 199],
    pace: 0.93,
  },
  mo: {
    // Emma straightens, raises an eyebrow and sometimes gives a wry half-smile.
    quiet: [
      [51, 94],
      [91, 117],
      [78, 113],
      [39, 73],
    ],
    notice: [26, 83],
    listen: [58, 114],
    amused: [109, 146],
    speak: [117, 148],
    pace: 0.81,
  },
  dot: {
    // Ravi looks off to the side. His speaking take includes a hand gesture.
    quiet: [
      [65, 100],
      [82, 106],
      [60, 91],
      [73, 104],
    ],
    notice: [16, 79],
    listen: [29, 94],
    amused: [100, 186],
    speak: [160, 195],
    pace: 0.89,
  },
};

export function reactions(name: BotName, video: HTMLVideoElement, random = Math.random) {
  const take = takes[name];
  let previous = -1;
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
    transition = lastFrame < 0 ? 0 : 3;
    video.currentTime = (first + 0.25) / 24;
    lastFrame = -1;
  }

  function quiet(): void {
    gesture = null;
    // Pick a different length and point of entry each time. Keep blinks
    // intact and avoid synchronizing the four starts even on a fresh visit.
    const options = take.quiet.length;
    const index =
      (previous + 1 + Math.floor(random() * (options - (previous < 0 ? 0 : 1)))) % options;
    previous = index;
    cut(take.quiet[index]!, take.pace * (0.86 + random() * 0.24));
  }

  quiet();
  return {
    reset: quiet,
    react(next: Gesture): void {
      if (next === gesture || (gesture && next === 'speak')) return;
      gesture = next;
      cut(take[next], 0.91 + random() * 0.15);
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
        rest = gesture ? 0.18 + random() * 0.42 : 0.38 + random() * 1.85;
        gesture = null;
        return 0;
      }
      if (frame === lastFrame) return 0;
      lastFrame = frame;
      // Ease a change of pose over three recorded frames with no extra canvas.
      if (transition) return 1 / transition--;
      return 1;
    },
  };
}
