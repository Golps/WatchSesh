import type { BotName } from '../bot-kit';
import type { Cam } from './cams';
import { avatars } from './people-portraits';

/** No captureStream required; keep the actual chat and its profiles visible. */
const noop = () => {};
export function stillCams() {
  const cams = Object.fromEntries(
    (['pip', 'bun', 'mo', 'dot'] as BotName[]).map((name) => [
      name,
      {
        name,
        avatar: avatars[name],
        track: null,
        talk: noop,
        feel: noop,
        hop: noop,
        laugh: noop,
        wave: noop,
        lookUp: noop,
      },
    ]),
  ) as unknown as Record<BotName, Cam>;
  return { cams, frame: noop, theme: noop, dispose: noop };
}
