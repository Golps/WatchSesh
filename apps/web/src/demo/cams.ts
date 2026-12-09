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
