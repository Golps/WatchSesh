import { expect, test, type Page } from '@playwright/test';

async function playClip(page: Page): Promise<void> {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/#inside');
  const film = page.locator('.demo-show');
  await film.scrollIntoViewIfNeeded();
  await expect
    .poll(() => film.evaluate((v: HTMLVideoElement) => v.currentTime), {
      timeout: 20_000,
    })
    .toBeGreaterThan(0.2);
}

test('movie controls fade, wake for keyboard focus and preserve a deliberate pause when seeking', async ({
  page,
}) => {
  await playClip(page);
  const controls = page.locator('.demo-controls');
  const film = page.locator('.demo-show');
  const slider = controls.getByRole('slider', { name: 'Seek in clip' });
  const button = (name: string) => controls.getByRole('button', { name, exact: true });
  await page.mouse.move(0, 0);
  await expect(controls).toHaveCSS('opacity', '0', { timeout: 10_000 });
  await expect(controls).toHaveCSS('pointer-events', 'none');
  await slider.focus();
  await expect(controls).toHaveCSS('opacity', '1');
  await slider.press('k');
  await expect(button('Play movie')).toBeVisible();
  await expect(film).toHaveJSProperty('paused', true);
  await slider.press('Home');
  await expect(controls.locator('.demo-time')).toHaveText('0:00');
  await button('Forward 5 seconds').click();
  await expect(controls.locator('.demo-time')).toHaveText('0:05');
  await expect(controls.locator('.demo-duration')).toHaveText(/\d+:\d\d/);
  await expect(film).toHaveJSProperty('paused', true);
  await button('Rewind 5 seconds').click();
  await expect(controls.locator('.demo-time')).toHaveText('0:00');
  await button('Play movie').press('Space');
  await expect(film).toHaveJSProperty('paused', false);
  await page.getByRole('button', { name: 'Buffering', exact: true }).click();
  await expect(film).toHaveJSProperty('paused', true);
  await expect(controls).toHaveCSS('opacity', '1');
  await expect(button('Pause movie')).toBeVisible();
});

test.describe('small touch player', () => {
  test.use({ hasTouch: true, viewport: { width: 320, height: 640 } });

  test('the phone demo keeps the film and live chat together without scenario controls', async ({
    page,
  }) => {
    test.setTimeout(55_000);
    await playClip(page);
    const tools = page.locator('.demo-tools');
    const chat = page.frameLocator('.demo-chat');
    const input = chat.getByRole('textbox', { name: 'Message', exact: true });
    await expect(chat.locator('.call-region.ready')).toBeVisible({ timeout: 20_000 });
    await expect(tools).toBeHidden();
    await expect(page.locator('.demo-picker')).toHaveCount(0);
    await input.fill('Ready to watch');
    await input.press('Enter');
    await expect(input).toHaveValue('');
    await expect(chat.locator('.messages')).toContainText('Ready to watch');
    for (const [width, height] of [
      [320, 640],
      [420, 890],
      [844, 390],
      [382, 580],
    ] as const) {
      await page.setViewportSize({ width, height });
      await expect(tools).toBeHidden();
      await expect(page.getByRole('button', { name: 'Ad break' })).toHaveCount(0);
      await expect(chat.locator('.messages > li:visible')).toHaveCount(2);
      if (width === 420) {
        // A portrait phone can see the full movie and live room in a single viewport.
        await expect
          .poll(() => page.locator('.demo-stage').evaluate((el) => el.offsetHeight))
          .toBeLessThanOrEqual(height);
      }
      await expect
        .poll(() =>
          chat.locator('html').evaluate((root) => {
            const frames = [root, ...root.querySelectorAll('.messages, .call-region, .panel')];
            return frames.every(
              (el) =>
                el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1,
            );
          }),
        )
        .toBe(true);
      await expect
        .poll(() =>
          page.evaluate(() => {
            const actions = document.querySelector('.demo-actions')!.getBoundingClientRect();
            const movie = document.querySelector('.demo-player')!.getBoundingClientRect();
            return (
              actions.height >= 44 && actions.bottom <= movie.top && actions.right <= innerWidth
            );
          }),
        )
        .toBe(true);
    }
    await page.setViewportSize({ width: 1100, height: 760 });
    await expect(tools).toBeVisible();
    await expect(chat.locator('html')).not.toHaveAttribute('data-phone', '');
    await expect(chat.getByText('Ready to watch', { exact: true })).toBeVisible();
    const ad = page.locator('[data-case="ad"]');
    await ad.tap();
    await expect(page.locator('.demo-event')).toContainText('Ravi has an ad');
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(tools).toBeHidden();
    await expect(tools).toHaveJSProperty('inert', true);
    await page.setViewportSize({ width: 1100, height: 760 });
    await expect(ad).toHaveAccessibleName('End Ravi’s ad');
    await ad.tap();
    await expect(page.locator('.demo-event')).toContainText('Everyone is back');
  });

  test('leaving during a download keeps restart usable without scenarios', async ({ page }) => {
    await page.addInitScript(() => {
      const original = window.fetch;
      const waiting = new Promise<void>((resolve) => {
        window.addEventListener('continue-film', () => resolve(), { once: true });
      });
      window.fetch = async (...args) => {
        if (String(args[0]).includes('/media/tears-of-steel-')) {
          document.documentElement.dataset['waiting'] = 'true';
          await waiting;
        }
        return original(...args);
      };
    });
    await page.goto('/#inside', { waitUntil: 'domcontentloaded' });
    await page.locator('.demo-player').scrollIntoViewIfNeeded();
    await expect(page.locator('html')).toHaveAttribute('data-waiting', 'true', { timeout: 20_000 });
    const panel = page.frameLocator('.demo-chat');
    await panel.getByRole('button', { name: 'Session settings' }).tap();
    await panel.getByRole('button', { name: 'Leave sesh' }).tap();
    const confirm = panel.getByRole('dialog', { name: 'Leave this sesh?' });
    await confirm.getByRole('button', { name: 'Leave sesh' }).click();
    await expect(page.locator('.demo-event')).toContainText('You left');
    await page.evaluate(() => window.dispatchEvent(new Event('continue-film')));
    await expect(page.locator('.demo-controls')).toHaveJSProperty('hidden', false);
    await expect(page.locator('.demo-tools')).toBeHidden();
    await page.getByRole('button', { name: 'Restart demo' }).tap();
    await expect(page.locator('.demo-tools')).toBeHidden();
    await expect(page.locator('.demo-tools')).toHaveJSProperty('inert', true);
    await expect(panel.getByRole('textbox', { name: 'Message' })).toBeVisible();
  });

  test('a tap wakes controls and the chat shortcut remains on the film after they fade', async ({
    page,
  }) => {
    await playClip(page);
    const player = page.locator('.demo-player');
    const panel = page.frameLocator('.demo-chat');
    const hide = panel.getByRole('button', { name: 'Hide chat' });
    // The room can be taller than the phone. The touch target must fit.
    await page.locator('.demo-chat').evaluate((el) => {
      window.scrollBy({ top: el.getBoundingClientRect().top - 110, behavior: 'instant' });
    });
    await expect(hide).toBeInViewport({ ratio: 1 });
    await hide.tap();
    const open = player.getByRole('button', { name: 'Show chat' });
    await expect(open).toBeVisible();
    await player.scrollIntoViewIfNeeded();
    const controls = player.locator('.demo-controls');
    await expect(controls).toHaveCSS('opacity', '0', { timeout: 10_000 });
    await expect(open).toBeInViewport();
    await player.tap({ position: { x: 48, y: 42 } });
    await expect(controls).toHaveCSS('opacity', '1');
    await expect(player.locator('.demo-show')).toHaveJSProperty('paused', false);
    expect(await controls.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await open.press('Enter');
    await expect(panel.getByRole('textbox', { name: 'Message', exact: true })).toBeVisible();
  });
});

test('the chat shortcut follows the paused demo while the panel is hidden', async ({ page }) => {
  await playClip(page);
  await page.frameLocator('.demo-chat').getByRole('button', { name: 'Hide chat' }).press('Enter');
  const open = page.getByRole('button', { name: 'Show chat' });
  await expect(open).toBeFocused();
  await page.getByRole('button', { name: 'Pause demo' }).press('Enter');
  await expect(open).toBeDisabled();
  await page.getByRole('button', { name: 'Resume demo' }).press('Enter');
  await expect(open).toBeEnabled();
  await open.press('Enter');
  const panel = page.frameLocator('.demo-chat');
  await expect(panel.getByRole('textbox', { name: 'Message', exact: true })).toBeVisible();
});

test('the chat shortcut still works without a playable movie', async ({ page }) => {
  await page.route('**/media/tears-of-steel-*.mp4', (route) => route.abort());
  await page.goto('/#inside');
  const panel = page.frameLocator('.demo-chat');
  await expect(page.locator('.demo-status')).toContainText('Playback unavailable', {
    timeout: 20_000,
  });
  await panel.getByRole('button', { name: 'Hide chat' }).press('Enter');
  const open = page.locator('.demo-player').getByRole('button', { name: 'Show chat' });
  await expect(open).toBeFocused();
  await open.press('Enter');
  await expect(panel.getByRole('textbox', { name: 'Message', exact: true })).toBeVisible();
});
