import { chromium, type BrowserContext } from '@playwright/test';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { resolve } from 'node:path';

export const extension = resolve(
  process.env['TEST_EXTENSION_PATH'] ?? 'apps/extension/.output/chrome-mv3',
);
// Issued only by the isolated local test server; never print this credential.
export const TEST_PASS = process.env['TEST_BROWSER_PASS'] ?? '';
if (process.env['TEST_EXTENSION'] && !TEST_PASS)
  throw new Error('Run pnpm test:server to supply the local browser credential.');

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
