import { browser } from 'wxt/browser';
import { BUILD_PATH, buildStampSchema, WatchSeshError, type BuildStamp } from '@watchsesh/shared';
import { updateCheck } from '../storage/settings';

/** Opening the popup checks at most this often; the button always checks. */
const CHECK_EVERY = 60_000;

/** The zip the site offers for this browser, built from the same commit as every other browser's. */
export const DOWNLOAD: string | null =
  __SITE_ORIGIN__ &&
  (import.meta.env.BROWSER === 'chrome' ||
    import.meta.env.BROWSER === 'firefox' ||
    import.meta.env.BROWSER === 'safari')
    ? `${__SITE_ORIGIN__}/downloads/watchsesh-${import.meta.env.BROWSER}.zip`
    : null;

/** The newest build on the connected site, or null when it offers none. */
export async function latestBuild(force: boolean): Promise<BuildStamp | null> {
  if (!__SITE_ORIGIN__) return null;
  const saved = await updateCheck.getValue();
  if (!force && Date.now() - saved.checkedAt < CHECK_EVERY) return saved.latest;
  let response: Response;
  try {
    response = await fetch(`${__SITE_ORIGIN__}${BUILD_PATH}`, {
      cache: 'no-cache',
      redirect: 'error',
    });
  } catch (error) {
    throw new WatchSeshError('N01', { cause: error });
  }
  if (!response.ok && response.status !== 404) throw new WatchSeshError('S02');
  const parsed = response.ok ? buildStampSchema.safeParse(await response.json()) : null;
  const latest = parsed?.success ? parsed.data : null;
  await updateCheck.setValue({ ...saved, latest, checkedAt: Date.now() });
  return latest;
}

/**
 * Restarts the extension from its files on disk, which picks up a new build
 * once its files have replaced the old ones. Open sesh tabs reload and rejoin.
 */
export async function reloadExtension(latest: BuildStamp): Promise<void> {
  const saved = await updateCheck.getValue();
  await updateCheck.setValue({ ...saved, reloadedFor: latest.commit });
  browser.runtime.reload();
}
