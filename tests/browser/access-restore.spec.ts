import { test, expect } from '@playwright/test';
import { TEST_PASS, withExtension, saveSettings } from './extension';

test('returning website tester restores access to a newly installed extension', async () => {
  test.skip(!process.env['TEST_EXTENSION'], 'Requires the local-origin extension build');
  await withExtension(async (context, id) => {
    await saveSettings(context, id, { 'tester-pass': null });
    const page = await context.newPage();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.addInitScript(
      (pass) => localStorage.setItem('watchsesh:tester-pass', pass),
      TEST_PASS,
    );
    await page.goto('/');
    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${id}/popup.html`);
    await expect
      .poll(() =>
        popup.evaluate(async (pass) => {
          const api = (
            globalThis as unknown as {
              chrome: {
                storage: { local: { get(key: string): Promise<Record<string, unknown>> } };
              };
            }
          ).chrome;
          return (await api.storage.local.get('tester-pass'))['tester-pass'] === pass;
        }, TEST_PASS),
      )
      .toBe(true);
    await expect(page.locator('html')).toHaveAttribute('data-access', 'open');
    // The bridge marks the page so the site never waits on a missing extension.
    await expect(page.locator('html')).toHaveAttribute('data-watchsesh-extension', '');
    await expect(page.locator('.access-dialog')).toHaveCount(0);
    expect(page.url().includes(TEST_PASS)).toBe(false);
  });
});
