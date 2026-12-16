import { expect, test } from '@playwright/test';
import { hostCurrentVideo, saveSettings, withExtension } from './extension';
import { PLAYERS, servePlayer } from './players';

test('a watch page on a call-enabled host offers only text chat and keeps movie sound controls', async () => {
  test.setTimeout(60_000);
  await withExtension(async (context, id) => {
    const player = PLAYERS.find((each) => each.id === 'netflix')!;
    await servePlayer(context, player);
    const calls: string[] = [];
    context.on('request', (request) => {
      const path = new URL(request.url()).pathname;
      if (path.includes('/call/') || /\/call(?:-permission)?\.html$/.test(path)) calls.push(path);
    });
    await saveSettings(context, id, { name: 'Chat viewer' });
    const page = await context.newPage();
    await page.goto(player.watchUrl);
    await page.locator('video').evaluate((el: HTMLVideoElement) => el.play());
    await page.getByRole('button', { name: 'Watch together', exact: true }).click();
    const owner = await hostCurrentVideo(page, 'Chat viewer');
    const descriptor = await owner.evaluate(async () => (await fetch('/api/instance')).json());
    expect(descriptor.calls).toBe(true);
    const frame = page.locator('iframe[src*="chat.html"]');
    const chat = frame.contentFrame();
    const composer = chat.getByRole('textbox', { name: 'Message', exact: true });
    await expect(composer).toBeVisible({ timeout: 30_000 });
    await expect(frame).toHaveAttribute('allow', 'autoplay');
    await expect(chat.locator('iframe, audio, video, .incoming-call, .join-actions')).toHaveCount(
      0,
    );
    await expect(
      chat.getByRole('button', { name: /join voice|join video|answer call|hang up/i }),
    ).toHaveCount(0);
    await composer.fill('Save my seat');
    await composer.press('Enter');
    await expect(owner.locator('#messages')).toContainText('Save my seat');
    await chat.getByRole('button', { name: 'Session settings' }).click();
    const tray = chat.getByRole('dialog', { name: 'Session settings' });
    await expect(tray.getByRole('slider', { name: 'Video volume' })).toBeVisible();
    await expect(tray.getByRole('switch', { name: /Chat ping/ })).toBeVisible();
    await tray.getByRole('button', { name: 'Close', exact: true }).click();
    await chat.getByRole('button', { name: 'Hide chat' }).click();
    await page.getByRole('button', { name: 'Show chat', exact: true }).click();
    await expect(composer).toBeVisible();
    await expect(chat.locator('.messages')).toContainText('Save my seat');
    expect(calls).toEqual([]);
  });
});
