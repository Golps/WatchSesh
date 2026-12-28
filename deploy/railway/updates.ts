import { BUILD_PATH, buildStampSchema } from '../../packages/shared/src/build';

const official = 'https://watchsesh.com' + BUILD_PATH;

async function stamp(answer: Promise<Response>) {
  const response = await answer;
  if (!response.ok) throw new Error('No build information');
  return buildStampSchema.parse(await response.json());
}

/**
 * Whether WatchSesh.com offers a newer release than this site. The question carries nothing
 * about the site, and an unanswered one reads as no update.
 */
export async function updateAvailable(
  assets: { fetch: (url: string) => Promise<Response> },
  ask: typeof fetch = fetch,
): Promise<boolean> {
  try {
    const [own, latest] = await Promise.all([
      stamp(assets.fetch('https://site.invalid/downloads/build.json')),
      stamp(ask(official, { redirect: 'manual', signal: AbortSignal.timeout(5000) })),
    ]);
    return latest.time > own.time;
  } catch {
    return false;
  }
}
