import { chromium, expect, type BrowserContext, type Page } from '@playwright/test';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { resolve } from 'node:path';

export const extension = resolve(
  process.env['TEST_EXTENSION_PATH'] ?? 'apps/extension/.output/chrome-mv3',
);
/**
 * Runs `run` in a browser with the built extension installed, then cleans up.
 * TEST_CHROMIUM points at a Chromium binary where Playwright's own isn't installed.
 */
export async function withExtension(
  run: (context: BrowserContext, id: string) => Promise<void>,
  options: { viewport?: { width: number; height: number }; args?: string[] } = {},
): Promise<void> {
  const { profile, context, id } = await openExtension(options);
  try {
    await run(context, id);
  } finally {
    await context.close();
    await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

/** The host is always disposable; the dashboard fixture password cannot be sent elsewhere. */
export function fixtureOrigin(): string {
  const origin = new URL(process.env['TEST_URL'] ?? '');
  if (origin.protocol !== 'https:' || origin.hostname !== 'bravo.localhost')
    throw new Error('Run pnpm test:community:browser to start the isolated HTTPS Worker.');
  return origin.origin;
}

export const roomKey = (): string => 'host:' + encodeURIComponent(fixtureOrigin()) + ':sesh';

export async function openExtension(
  options: {
    viewport?: { width: number; height: number };
    args?: string[];
    livePlayer?: boolean;
    manualPairing?: boolean;
    profile?: string;
    extensionDir?: string;
  } = {},
) {
  const origin = fixtureOrigin();
  const pin = process.env['TEST_LOCAL_CERT_PIN'];
  if (options.livePlayer && !pin)
    throw new Error('Run pnpm test:player:live to start the local Worker.');
  await mkdir(resolve('.private/integration'), { recursive: true });
  const profile = options.profile ?? (await mkdtemp(resolve('.private/integration/browser-')));
  const loaded = options.extensionDir ?? extension;
  const executablePath = process.env['TEST_CHROMIUM'];
  const context = await chromium.launchPersistentContext(profile, {
    ...(executablePath ? { executablePath } : { channel: 'chromium' }),
    headless: true,
    ignoreHTTPSErrors: !options.livePlayer,
    viewport: options.viewport ?? { width: 1280, height: 800 },
    args: [
      `--disable-extensions-except=${loaded}`,
      `--load-extension=${loaded}`,
      options.livePlayer
        ? '--ignore-certificate-errors-spki-list=' + pin
        : '--ignore-certificate-errors',
      '--no-proxy-server',
      '--disable-background-networking',
      options.livePlayer
        ? '--host-resolver-rules=MAP *.localhost 127.0.0.1'
        : '--host-resolver-rules=MAP *.localhost 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE localhost',
      ...(options.args ?? []),
    ],
  });
  try {
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    const id = new URL(worker.url()).host;
    if (options.manualPairing) return { profile, context, id };
    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${id}/popup.html`);
    await popup.getByLabel('Host or invite link').fill(origin);
    const connecting = context.waitForEvent('page');
    await popup.getByRole('button', { name: 'Connect to host' }).click();
    const site = await connecting;
    await expect(site.locator('html')).toHaveAttribute('data-watchsesh-extension', '');
    await Promise.all([popup.close(), site.close()]);
    return { profile, context, id };
  } catch (error) {
    await context.close();
    await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    throw error;
  }
}

/** Saves extension settings the way the popup would, before any watch page opens. */
export async function saveSettings(
  context: BrowserContext,
  id: string,
  settings: Record<string, unknown>,
): Promise<void> {
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${id}/popup.html`);
  await popup.evaluate(
    async (data) => {
      const api = (
        globalThis as unknown as {
          chrome: { storage: { local: { set(data: Record<string, unknown>): Promise<void> } } };
        }
      ).chrome;
      await api.storage.local.set(data);
    },
    Object.fromEntries(
      Object.entries(settings).map(([key, value]) => [
        ['name', 'sesh', 'watchsesh-chat'].includes(key)
          ? 'host:' + encodeURIComponent(fixtureOrigin()) + ':' + key
          : key,
        value,
      ]),
    ),
  );
  await popup.close();
}

/** Finish the host-only website handoff from the player's open Watch together panel. */
export async function hostCurrentVideo(video: Page, name: string): Promise<Page> {
  const allowed = fixtureOrigin();
  const key = process.env['TEST_SERVICE_ADMIN_KEY'];
  if (!key) throw new Error('Missing isolated Worker owner fixture.');
  const opened = video.context().waitForEvent('page');
  await video
    .frameLocator('iframe[src*="chat.html"]')
    .getByRole('button', { name: 'Host this video' })
    .click();
  const owner = await opened;
  await owner.waitForURL((url) => url.origin === allowed && url.pathname === '/owner');
  await owner.locator('#owner-key').fill(key);
  await owner.getByRole('button', { name: 'Unlock' }).click();
  await owner.locator('#member-name').fill(name);
  await owner.locator('#room-form button[type="submit"]').click();
  await owner.waitForURL((url) => url.pathname === '/join' && url.hash.includes('room='));
  await owner.locator('#connect-video').click();
  return owner;
}
