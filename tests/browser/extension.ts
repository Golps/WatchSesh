import { chromium, type BrowserContext, type Page } from '@playwright/test';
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
  await mkdir(resolve('.private/integration'), { recursive: true });
  const profile = await mkdtemp(resolve('.private/integration/browser-'));
  const executablePath = process.env['TEST_CHROMIUM'];
  const context = await chromium.launchPersistentContext(profile, {
    ...(executablePath ? { executablePath } : { channel: 'chromium' }),
    headless: true,
    viewport: options.viewport ?? { width: 1280, height: 800 },
    args: [
      `--disable-extensions-except=${extension}`,
      `--load-extension=${extension}`,
      ...(options.args ?? []),
    ],
  });
  try {
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    // Let the background finish starting first. It reads the saved sesh once as it
    // starts, and a test that seeds a stand-in sesh before that read would have the
    // background try to reconnect it.
    await worker.evaluate(() => undefined);
    await run(context, new URL(worker.url()).host);
  } finally {
    await context.close();
    await rm(profile, { recursive: true, force: true });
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
  await popup.evaluate(async (data) => {
    const api = (
      globalThis as unknown as {
        chrome: { storage: { local: { set(data: Record<string, unknown>): Promise<void> } } };
      }
    ).chrome;
    await api.storage.local.set(data);
  }, settings);
  await popup.close();
}

/** Finish the host-only website handoff from the player's open Watch together panel. */
export async function hostCurrentVideo(video: Page, name: string): Promise<void> {
  const allowed = new URL(process.env['TEST_URL'] ?? 'http://127.0.0.1:8788');
  if (!['127.0.0.1', 'localhost'].includes(allowed.hostname))
    throw new Error('Expected a local test host.');
  const key = process.env['TEST_SERVICE_ADMIN_KEY'];
  if (!key) throw new Error('Missing isolated Worker owner fixture.');
  const opened = video.context().waitForEvent('page');
  await video
    .frameLocator('iframe[src*="chat.html"]')
    .getByRole('button', { name: 'Host this video' })
    .click();
  const owner = await opened;
  await owner.waitForURL((url) => url.origin === allowed.origin && url.pathname === '/owner');
  await owner.locator('#owner-key').fill(key);
  await owner.getByRole('button', { name: 'Unlock' }).click();
  await owner.locator('#member-name').fill(name);
  await owner.locator('#room-form button[type="submit"]').click();
  await owner.locator('#connect-video').click();
}
