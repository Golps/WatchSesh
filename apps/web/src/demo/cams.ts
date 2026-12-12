import type { BotName } from '../bot-kit';

export interface Cam {
  readonly name: BotName;
  readonly track: MediaStreamTrack | null;
  readonly avatar: string;
  talk(seconds: number): void;
  feel(expression: string, seconds: number): void;
  hop(): void;
  laugh(seconds: number): void;
  wave(seconds: number): void;
  lookUp(seconds: number): void;
}

type Cue = 'buffering' | 'disconnect' | 'surprise' | 'laugh' | 'relief' | 'talk';
type Range = readonly [start: number, end: number];

// Seconds in each bundled 24 fps take. Play the recorded gestures themselves.
// Loop between similar resting poses so laughter only appears on cue.
const cuts: Record<BotName, Record<Cue | 'idle', Range>> = {
  pip: {
    idle: [7.24, 8.81],
    buffering: [0.87, 2.42], // Maya tilts her head.
    disconnect: [2.46, 3.82],
    surprise: [4.1, 5.46],
    laugh: [4.68, 6.26],
    relief: [5.72, 7.26],
    talk: [6.28, 7.68],
  },
  bun: {
    idle: [0.1, 4],
    buffering: [1.25, 2.5], // Alex leans closer.
    disconnect: [2.36, 3.96],
    surprise: [4.24, 5.48],
    laugh: [4.69, 6.46],
    relief: [6.32, 7.8],
    talk: [6.85, 8.06],
  },
  mo: {
    idle: [0.3, 3.34],
    buffering: [2.24, 3.82], // Emma straightens and watches.
    disconnect: [0.6, 2.24],
    surprise: [4.68, 5.98],
    laugh: [5.23, 6.88],
    relief: [6.18, 7.8],
    talk: [6.7, 7.88],
  },
  dot: {
    idle: [1.6, 4.16],
    buffering: [2.08, 3.64], // Ravi looks up.
    disconnect: [0.78, 2.06],
    surprise: [4.06, 5.42],
    laugh: [4.56, 6.1],
    relief: [6.16, 7.7],
    talk: [6.72, 7.96],
  },
};

/** Use media time so a paused tab cannot run through a reaction in the background. */
export function reactions(name: BotName, video: HTMLVideoElement) {
  const take = cuts[name];
  const [rest, endOfRest] = take.idle;
  const speed = video.playbackRate;
  let cue: Cue | null = null;
  let lastFrame = -1;

  function play(next: Cue, seconds: number): void {
    // A line of chat and a gesture often start on the same beat.
    if (next === cue || (next === 'talk' && cue)) return;
    const [start, end] = take[next];
    cue = next;
    video.playbackRate = Math.max(0.7, Math.min(1.25, (end - start) / seconds));
    video.currentTime = start;
    lastFrame = -1;
  }

  function reset(): void {
    cue = null;
    video.playbackRate = speed;
  }

  return {
    talk: (seconds: number) => play('talk', seconds),
    laugh: (seconds: number) => play('laugh', seconds),
    wave: (seconds: number) => play('relief', seconds),
    lookUp: (seconds: number) => play('buffering', seconds),
    hop() {
      if (!cue) play('surprise', 1);
    },
    feel(expression: string, seconds: number) {
      if (expression === 'wow' || expression === 'surprise') play('surprise', seconds);
      else if (expression === 'disconnect' || expression === 'buffering') {
        play(expression, seconds);
      } else if (expression === 'relief') play('relief', seconds);
      else if (expression === 'happy') {
        // Let a reaction to the film play through into the smile.
        if (cue !== 'surprise') play('relief', seconds);
      } else if (expression === 'neutral') reset();
    },
    /** The showcase can paint at 120 Hz, but the source has just 24 frames per second. */
    nextFrame(): boolean {
      if (video.readyState < 2 || video.seeking) return false;
      const time = video.currentTime;
      if (cue && time < 0.25) reset(); // A slow frame crossed the loop.
      if (cue && time >= take[cue][1]) {
        // Let the smile settle at normal speed after a positive reaction.
        if (cue === 'surprise' || cue === 'laugh') {
          cue = 'relief';
          video.playbackRate = 1;
        } else reset();
      }
      if (!cue && (time < rest - 0.05 || time >= endOfRest)) {
        video.currentTime = rest;
        lastFrame = -1;
        return false;
      }
      const frame = Math.floor(time * 24);
      if (frame === lastFrame) return false;
      lastFrame = frame;
      return true;
    },
  };
}
