import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';

test.use({ screenshot: 'off', trace: 'off', video: 'off' });
const base = process.env['TEST_STATIC_SITE'];
function url(path: string) {
  if (!base || !['127.0.0.1', 'localhost'].includes(new URL(base).hostname))
    throw new Error('Use the local static website harness.');
  return new URL(path, base).href;
}

test('the static site has no pairing, owner, admission, rooms or missing download fallback', async ({
  request,
}) => {
  for (const path of [
    '/api/instance',
    '/api/access',
    '/api/admin/access',
    '/api/health',
    '/owner',
    '/parties/rooms/ABC234DEFG',
    '/downloads/missing.zip',
    '/demo/call.html',
    '/older-versions.txt',
    '/api/setup/start',
  ]) {
    expect((await request.get(url(path))).status(), path).toBe(404);
  }
  const alias = await request.get(url('/api/extension/build'));
  expect(alias.headers()['content-type']).toContain('application/json');
  const stamp = await alias.json();
  expect(stamp).toEqual(await (await request.get(url('/downloads/build.json'))).json());
  expect(stamp.edition).toBe('community');
  for (const browser of ['chrome', 'firefox', 'safari']) {
    const path = '/downloads/watchsesh-' + browser + '.zip';
    const file = await request.get(url(path));
    expect(file.ok()).toBe(true);
    expect((await file.body()).equals(await readFile('apps/web/dist' + path))).toBe(true);
  }
  const frame = await request.get(url('/demo/chat.html'));
  expect(frame.headers()['x-frame-options']).toBe('SAMEORIGIN');
  expect(frame.headers()['content-security-policy']).toContain("frame-ancestors 'self'");
  const video = await request.get(url('/media/tears-of-steel-e21563e57d4d.mp4'));
  expect(video.headers()['content-type']).toContain('video/mp4');
  expect(video.headers()['cache-control']).toContain('immutable');
});

test('full invites are reviewed locally, while stale links and short codes stop before contact', async ({
  page,
}) => {
  const sent: string[] = [];
  page.on('websocket', () => sent.push('room socket'));
  page.on('request', (r) => {
    const remote = new URL(r.url());
    if (
      remote.origin !== base ||
      /^\/(api|parties)\//.test(remote.pathname) ||
      remote.search.includes('ABC234DEFG')
    )
      sent.push(remote.pathname);
  });
  await page.route('https://friend.example/**', (route) =>
    route.fulfill({ body: 'Friend', contentType: 'text/html' }),
  );
  for (const path of ['/', '/join']) {
    await page.goto(url(path));
    await expect(page.locator('a[href="/owner"],#owner-key')).toHaveCount(0);
    const field = page.locator(path === '/' ? '#hero-join-code' : '#invite-code');
    await field.fill('ABC234DEFG');
    await field.press('Enter');
    await expect(page.locator(path === '/' ? '#hero-join-error' : '#form-error')).toContainText(
      'friend’s site',
    );
    await field.fill('https://friend.example/join#room=ABC234DEFG');
    await field.press('Enter');
    await expect(page.locator('#invite-host')).toHaveText('friend.example');
    await expect(page.locator('#open-host-invite')).toHaveAttribute(
      'href',
      'https://friend.example/join#room=ABC234DEFG',
    );
    await page.keyboard.press('Escape');
    // Copied with the full stop of the sentence it was sent in.
    await field.fill('https://friend.example/join#room=ABC234DEFG.');
    await field.press('Enter');
    await expect(page.locator('#open-host-invite')).toHaveAttribute(
      'href',
      'https://friend.example/join#room=ABC234DEFG',
    );
    await page.keyboard.press('Escape');
  }
  for (const path of ['/#room=ABC234DEFG', '/join#room=ABC234DEFG', '/install#room=ABC234DEFG']) {
    await page.goto(url(path));
    await expect(page.locator('#form-error')).toContainText('no longer hosts rooms');
    await expect(page.locator('#member-name')).toBeHidden();
    await expect(page.locator('#sesh-password')).toBeHidden();
    await expect(page).toHaveURL(url('/join'));
  }
  await page.goto(url('/install#host'));
  await expect(page.locator('#install-intro')).toContainText('personal link');
  await expect(page.locator('#copy-pair-link')).toBeHidden();
  await page.goto(url('/install'));
  await expect(page.locator('#install-intro')).toContainText('friend’s invite');
  await expect(page.locator('#install .setup-steps')).toBeHidden();
  await page.locator('#install-next-step').click();
  await expect(page).toHaveURL(url('/join'));
  expect(sent).toEqual([]);
});

test('the static demo and setup remain usable across phone, two-pane and desktop widths', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  for (const width of [320, 390, 430, 540, 720, 1280]) {
    await page.setViewportSize({ width, height: width === 720 ? 540 : 850 });
    for (const path of ['/', '/join', '/install', '/host']) {
      await page.goto(url(path));
      await expect(page.locator('body')).toHaveAttribute(
        'data-view',
        path === '/' ? 'home' : path === '/join' ? 'setup' : path.slice(1),
      );
      if (path === '/host') {
        await page.locator('#start-host').click();
        await expect(page.locator('#direct-preview')).toBeVisible();
        await page.keyboard.press('Escape');
      }
      if (path === '/') {
        await page.locator('.demo').scrollIntoViewIfNeeded();
        await expect(page.locator('.demo-chat')).toHaveAttribute('src', '/demo/chat.html');
        await expect(page.locator('.demo-status')).toBeVisible({ timeout: 15000 });
      }
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
        path,
      ).toBeLessThanOrEqual(width + 1);
    }
  }
  expect(errors).toEqual([]);
});

test('phone and two-pane visitors see both choices before scrolling and join without a download', async ({
  browser,
}) => {
  for (const [width, height] of [
    [320, 568],
    [540, 720],
    [720, 540],
  ] as const) {
    const context = await browser.newContext({
      userAgent:
        'Mozilla/5.0 (Linux; Android 13; Surface Duo) AppleWebKit/537.36 Chrome/156.0.0.0 Mobile Safari/537.36',
      isMobile: true,
      hasTouch: true,
      viewport: { width, height },
      screen: { width, height },
      reducedMotion: 'reduce',
    });
    try {
      const page = await context.newPage();
      await page.goto(url('/'));
      await page.locator('.host-own').tap();
      await page.waitForURL(url('/host'));
      await page.evaluate(() => document.fonts.ready);
      expect(await page.evaluate(() => window.scrollY)).toBe(0);
      await expect(page.locator('main h1:visible')).toHaveCount(1);
      await expect(page.locator('#guest-description')).toContainText('full invite');
      await expect(page.locator('#guest-description')).toContainText('computer');
      for (const action of ['#start-host', '#guest-join']) {
        const link = page.locator(action);
        await expect(link).toBeInViewport({ ratio: 1 });
        expect((await link.boundingBox())?.height).toBeGreaterThanOrEqual(44);
      }
      await expect(page.locator('#guest-install')).toHaveCount(0);
      const description = page.locator('#host-description');
      await expect(description).toContainText('Railway account');
      await expect(description).toContainText(/reuse/i);
      await expect(description).toContainText('Free plan limits');
      await expect(description).toContainText(/computer/i);
      await expect(page.locator('.guest-start')).not.toContainText(
        /agent|Cloudflare|GitHub|Railway/,
      );
      await expect(
        page.locator(
          '#host textarea, #host a[href*="railway.com/deploy"], #host a[href*="railway.com/new/template"]',
        ),
      ).toHaveCount(0);
      await expect(page.locator('a[href$=".zip"]:visible')).toHaveCount(0);
      await page.locator('#start-host').tap();
      const dialog = page.getByRole('dialog', { name: 'Hosting with Railway' });
      await expect(dialog).toBeVisible();
      await expect(dialog.locator('#direct-limits')).toBeHidden();
      await dialog.locator('.railway-limits summary').tap();
      await expect(dialog.locator('#direct-limits')).toBeVisible();
      await expect(dialog.locator('#direct-limits')).toContainText('$5');
      await expect(dialog.locator('#direct-limits')).toContainText('up to 12 hours');
      await expect(dialog.locator('#direct-limits')).toContainText(
        'watch in sync and chat by text',
      );
      await expect(dialog).not.toContainText(/voice|video calls?|microphone|camera|call hours/i);
      await expect(dialog.locator('#direct-limits')).not.toContainText(
        /monthly (?:watch time|movie hours)|hours? estimate/i,
      );
      await expect(dialog).toContainText('30-day trial');
      await expect(dialog).toContainText('Services pause');
      await expect(page.locator('#continue-host')).toBeHidden();
      await page.getByRole('button', { name: 'Close', exact: true }).tap();
      await page.locator('#guest-join').tap();
      await page.waitForURL(url('/join'));
      await expect(page.locator('#setup-lede')).toContainText('computer');
      await expect(page.locator('a[href$=".zip"]:visible')).toHaveCount(0);
      await expect(page.locator('#setup')).not.toContainText(/GitHub|Cloudflare|Railway|AI setup/);
      await page.locator('#invite-code').fill('https://friend.example/join#room=ABC234DEFG');
      await page.locator('#submit-room').tap();
      await expect(page.locator('#open-host-invite')).toHaveAttribute(
        'href',
        'https://friend.example/join#room=ABC234DEFG',
      );
    } finally {
      await context.close();
    }
  }
});
