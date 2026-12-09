import { test, expect, type Page } from '@playwright/test';
import { saveSettings, withExtension } from './extension';

// The popup and its settings, seeded with a stand-in sesh so no room opens.
// They check what people complained about: a focus ring on open, settings
// hidden behind nested disclosures, and dialogs closing from their own padding.
const now = Date.now();
const member = (id: string, name: string) => ({
  id,
  name,
  avatar: null,
  avatarColor: null,
  joinedAt: now,
  wait: null,
  dropped: false,
  call: null,
});
const sesh = (hostId: string) => ({
  link: 'live',
  membership: { code: 'ABC234DEFG', memberId: 'm1', token: 'stand-in' },
  // No real tab has this id, so closing a tab never ends the stand-in sesh.
  tabId: 2_000_000_000,
  notice: null,
  ended: null,
  rejoin: null,
  room: {
    rev: 1,
    code: 'ABC234DEFG',
    service: 'youtube',
    createdAt: now,
    control: 'everyone',
    hostId,
    members: [member('m1', 'Maya'), member('m2', 'Alex')],
    passwordProtected: false,
    timeline: {
      seq: 1,
      mediaId: 'stand-in',
      title: 'Sample video',
      pos: 0,
      at: now,
      rate: 0,
      hold: false,
      by: null,
    },
  },
});

async function openPopup(page: Page, id: string): Promise<void> {
  await page.goto(`chrome-extension://${id}/popup.html`);
  await expect(page.getByText('Invite code')).toBeVisible();
}

test('the popup opens with nothing lit and keeps host settings in one dialog', async () => {
  test.skip(!process.env['TEST_EXTENSION'], 'Requires the local-origin extension build');
  await withExtension(async (context, id) => {
    await saveSettings(context, id, { sesh: sesh('m1') });
    const page = await context.newPage();
    await openPopup(page, id);

    const fontLoaded = await page.evaluate(async () => {
      await document.fonts.ready;
      return [...document.fonts].some((face) => face.family === 'Allo' && face.status === 'loaded');
    });
    expect(fontLoaded, 'The packaged popup must load the shared brand font').toBe(true);

    // Focus rests on the popup itself, so no control shows a ring.
    expect(await page.evaluate(() => document.activeElement?.classList.contains('popup'))).toBe(
      true,
    );
    // The service's own logo stands in the header.
    await expect(page.getByRole('img', { name: 'YouTube' })).toBeVisible();

    await page.getByRole('button', { name: 'Sesh settings' }).click();
    const dialog = page.getByRole('dialog', { name: 'Sesh settings' });
    await expect(dialog).toBeVisible();
    expect(await page.evaluate(() => document.activeElement?.tagName)).toBe('DIALOG');

    // The password is a switch on the first level, and its field opens right under it.
    const password = dialog.getByRole('switch', { name: /Password/ });
    await expect(password).toHaveAttribute('aria-checked', 'false');
    await password.click();
    await expect(password).toHaveAttribute('aria-checked', 'true');
    await expect(dialog.getByLabel('Password', { exact: true })).toBeFocused();
    await password.click();
    await expect(dialog.getByLabel('Password', { exact: true })).toHaveCount(0);

    // A click on the dialog's padding keeps it open; one on the backdrop closes it.
    const box = (await dialog.boundingBox())!;
    await page.mouse.click(box.x + 6, box.y + box.height - 6);
    await expect(dialog).toBeVisible();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height + 40);
    await expect(dialog).toHaveCount(0);
  });
});

test('only the host sees sesh settings in the popup', async () => {
  test.skip(!process.env['TEST_EXTENSION'], 'Requires the local-origin extension build');
  await withExtension(async (context, id) => {
    await saveSettings(context, id, { sesh: sesh('m2') });
    const page = await context.newPage();
    await openPopup(page, id);
    await expect(page.getByRole('button', { name: 'Sesh settings' })).toHaveCount(0);
  });
});
