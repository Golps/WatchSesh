import { z } from 'zod';

/**
 * Which commit an extension build came from. `time` is the commit's time in
 * seconds, so builds made later on main compare as newer.
 */
export const buildStampSchema = z.object({
  commit: z.string().regex(/^[0-9a-f]{7,40}$|^local$/),
  time: z.number().int().nonnegative(),
});
export type BuildStamp = z.output<typeof buildStampSchema>;

/** The site answers with the build it serves for download. */
export const BUILD_PATH = '/api/extension/build';

export function isNewerBuild(latest: BuildStamp, own: BuildStamp): boolean {
  return latest.commit !== own.commit && latest.time > own.time;
}
