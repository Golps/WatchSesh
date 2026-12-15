import { expect, test, type Page } from '@playwright/test';

const official = 'https://watchsesh.com';
const invite = official + '/join#room=ABC234DEFG';
const other = 'ABD234DEFG';

test.use({
  serviceWorkers: 'block',
  reducedMotion: 'reduce',
  screenshot: 'off',
  trace: 'off',
  video: 'off',
});

// Exercise the community build under its official origin without ever contacting
// that origin. An unpaired visitor must never open a lobby socket or call an API.
const unexpected = new WeakMap<Page, string[]>();
test.beforeEach(async ({ page, context }) => {
  test.skip(process.env['TEST_COMMUNITY'] !== '1', 'Use the isolated community runner');
  const base = new URL(process.env['TEST_URL']!);
  if (!['localhost', '127.0.0.1', '[::1]'].includes(base.hostname))
    throw new Error('Expected loopback');
  const calls: string[] = [];
  unexpected.set(page, calls);
  await context.routeWebSocket(/.*/, (socket) => {
    calls.push('room socket');
    void socket.close();
  });
  await context.route('**/*', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (
      url.origin !== official ||
      req.method() !== 'GET' ||
      /^\/(api|parties)\//.test(url.pathname)
    ) {
      calls.push(req.method() + ' ' + url.pathname);
      return route.abort();
    }
    const response = await context.request.get(base.origin + url.pathname, { maxRedirects: 0 });
    await route.fulfill({ response });
  });
});
test.afterEach(async ({ page }) => {
  expect(unexpected.get(page) ?? []).toEqual([]);
});

// A site-side contract fixture only. Native approval has its own installed-browser check.
async function bridge(page: Page, replies: string[] = [], seated: string | null = null) {
  await page.evaluate(
    ({ replies: queue, seated: initialSeat }) => {
      const root = document.documentElement;
      const joins: string[] = [];
      root.dataset['seat'] = initialSeat ?? '';
      window.addEventListener('message', (event) => {
        if (
          event.source !== window ||
          event.origin !== location.origin ||
          event.data?.source !== 'watchsesh:site'
        )
          return;
        const { command, id } = event.data;
        let error: string | undefined;
        if (command.do === 'join') {
          const password =
            command.password === 'movie' ? 'correct' : command.password ? 'wrong' : 'none';
          joins.push([command.code, command.tab, command.name ?? '-', password].join('/'));
          root.dataset['joins'] = joins.join(' ');
          error = queue.shift();
          if (!error) root.dataset['seat'] = command.code;
        }
        const status = {
          version: '1.4.0',
          code: root.dataset['seat'] || null,
          link: 'live',
          name: null,
          notice: null,
        };
        window.postMessage(
          {
            source: 'watchsesh:extension',
            id,
            answer: error ? { ok: false, code: error } : { ok: true, status },
          },
          location.origin,
        );
      });
      root.setAttribute('data-watchsesh-extension', '');
    },
    { replies, seated },
  );
}

test('official entry offers hosting and download, with no standalone guest form', async ({
  page,
}) => {
  await page.goto(official + '/');
  await expect(page.locator('#hero-join-code')).toHaveCount(0);
  await expect(page.locator('.hero-links .host-own')).toHaveAttribute('href', '/host');
  await expect(page.locator('#hero-secondary')).toHaveAttribute('href', '/install');
  await expect(page.locator('#extension-answer')).toContainText('computer');
  await page.locator('.hero-links .host-own').click();
  await expect(page.locator('#guest-description')).toContainText(
    'full invite link. No account needed.',
  );
  await page.locator('#start-host').press('Enter');
  await expect(page.locator('#host-address')).toBeVisible();
  await expect(page.locator('#finish-host')).toBeVisible();
  await expect(page.locator('#continue-host')).toBeHidden();
  await page.keyboard.press('Escape');
  await page.locator('#start-check').press('Enter');
  await expect(page.locator('#direct-title')).toHaveText('Check the release locally');
  await page.keyboard.press('Escape');
  await expect(page.locator('#guest-join')).toHaveAccessibleName('Get the extension');
  await page.locator('#guest-join').press('Enter');
  await expect(page).toHaveURL(official + '/install');
  await expect(page.locator('#install-browser')).toBeVisible();
  await page.goto(official + '/join');
  await expect(page.locator('#install-browser')).toBeVisible();
  await expect(page.locator('#invite-code')).toBeHidden();
  await expect(page.locator('#install-chat')).toBeHidden();
  await expect(page.locator('#member-name')).toBeHidden();
});

test('the host opens only a reviewed setup link on their own site', async ({ page, context }) => {
  const site = 'https://movie-night.example:9443';
  const expected = site + '/install#host';
  const visits: string[] = [];
  const requests: string[] = [];
  const local = new URL(process.env['TEST_URL']!);
  await context.route(site + '/**', async (route) => {
    const url = new URL(route.request().url());
    requests.push(url.pathname);
    if (route.request().isNavigationRequest()) visits.push(url.pathname + url.search);
    const response = await context.request.get(local.origin + url.pathname, { maxRedirects: 0 });
    await route.fulfill({ response });
  });
  await page.goto(official + '/');
  await page.locator('.host-own').click();
  await page.locator('#start-host').click();
  const address = page.locator('#host-url');
  const link = page.locator('#host-link');
  for (const input of [
    official,
    invite,
    'http://movie-night.example',
    site + '/owner',
    site + '/?room=ABC234DEFG',
    site + '/join#room=ABC234DEFG',
  ]) {
    await address.fill(input);
    await address.press('Enter');
    await expect(address).toHaveAttribute('aria-invalid', 'true');
    await expect(link).not.toHaveAttribute('href', /.+/);
    await expect(link).toBeHidden();
  }
  for (const input of [expected, site + '/']) {
    await address.fill(input);
    await expect(link).toBeHidden();
    await address.press('Enter');
    await expect(link).toBeFocused();
    await expect(link).toHaveAttribute('href', expected);
    await expect(link).toContainText(expected);
    await expect(page).toHaveURL(official + '/host');
  }
  await page.keyboard.press('Escape');
  await page.locator('#start-host').click();
  await expect(address).toHaveValue('');
  await expect(link).toBeHidden();
  await address.fill(site);
  await page.locator('#host-address button').click();
  expect(requests).toEqual([]);
  await link.press('Enter');
  await expect(page).toHaveURL(expected);
  await expect(page.locator('#install-title')).toContainText('first room');
  await expect(page.locator('#install-resume')).toBeVisible();
  await page.reload();
  await expect(page).toHaveURL(expected);
  await expect(page.locator('#install-title')).toContainText('first room');
  expect(visits).toEqual(['/install', '/install']);
});

test('a desktop download, reload and unanswered connection preserve the invite until a late bridge arrives', async ({
  page,
}) => {
  await page.goto(invite);
  await expect(page.locator('.site-nav a[href^="/install"]')).toHaveAttribute(
    'href',
    '/install#room=ABC234DEFG',
  );
  const done = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Download Chrome ZIP' }).click();
  expect((await done).suggestedFilename()).toBe('watchsesh-chrome.zip');
  await expect(page).toHaveURL(invite);
  await page.reload();
  await page.locator('#install-next-step').press('Enter');
  await expect(page.locator('#pair-heading')).toBeFocused();
  await expect(page.locator('#pair-action')).toContainText('full invite');
  await page.locator('#check-host').click();
  await expect(page.locator('#install-status')).toContainText('No response');
  await expect(page.locator('#install-chat')).toBeHidden();
  await expect(page).toHaveURL(invite);
  await bridge(page);
  await expect(page.locator('#invite-heading')).toHaveText('You’re in this room');
  await expect(page.locator('html')).toHaveAttribute('data-joins', 'ABC234DEFG/here/-/none');
});

test('paired setup preserves update access, the selected browser and keyboard focus', async ({
  page,
}) => {
  await page.goto(official + '/install#firefox');
  await bridge(page);
  await expect(page.locator('#install-intro')).toContainText('connected');
  await expect(page.locator('#panel-firefox')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Download Firefox ZIP' })).toBeVisible();
  await page.goto(official + '/install#room=ABC234DEFG');
  await expect(page.locator('#install-join-link')).toHaveAttribute('href', '/join#room=ABC234DEFG');
  await expect(page.locator('#install-join-link')).toBeVisible();
  await expect(page.locator('html')).not.toHaveAttribute('data-joins', /.+/);
  await page.reload();
  await page.locator('#install-next-step').press('Enter');
  await bridge(page);
  await expect(page.locator('#setup-done-title')).toBeFocused();
  await page.locator('button[aria-controls="install-connect"]').click();
  await page.locator('#check-host').click();
  await expect(page.locator('#setup-done-title')).toBeFocused();
  await page.locator('#install-join-link').click();
  await expect(page).toHaveURL(invite);
  await page.goto(official + '/install#host');
  await bridge(page);
  await expect(page.locator('#install-join-link')).toHaveAttribute('href', '/owner#first-room');
});

test('an open or stale invite cannot evict someone or silently rejoin after Leave', async ({
  page,
}) => {
  await page.goto(invite);
  await bridge(page, [], other);
  await expect(page.locator('#invite-heading')).toContainText('another room');
  await expect(page.locator('html')).not.toHaveAttribute('data-joins', /.+/);
  const leave = () =>
    page.evaluate(() => {
      document.documentElement.dataset['seat'] = '';
    });
  await leave();
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-joins', 'ABC234DEFG/here/-/none');
  await leave();
  await page.getByRole('button', { name: 'Return to video' }).click();
  await expect(page.locator('#invite-heading')).toContainText('left this room');
  await expect(page.locator('html')).toHaveAttribute('data-joins', 'ABC234DEFG/here/-/none');
  await page.getByRole('button', { name: 'Join again' }).click();
  await expect(page.locator('html')).toHaveAttribute(
    'data-joins',
    'ABC234DEFG/here/-/none ABC234DEFG/here/-/none',
  );
});

test('a delayed password request cannot replace a newer invite or carry over to it', async ({
  page,
}) => {
  await page.goto(invite);
  await page.evaluate(() => {
    const root = document.documentElement;
    function hold(event: MessageEvent) {
      if (
        event.source !== window ||
        event.origin !== location.origin ||
        event.data?.source !== 'watchsesh:site' ||
        event.data.command?.do !== 'join'
      )
        return;
      event.stopImmediatePropagation();
      window.removeEventListener('message', hold, true);
      root.dataset['pending'] = event.data.command.code;
      window.addEventListener(
        'finish-old-join',
        () => {
          window.postMessage(
            {
              source: 'watchsesh:extension',
              id: event.data.id,
              answer: { ok: false, code: 'J15' },
            },
            location.origin,
          );
        },
        { once: true },
      );
    }
    window.addEventListener('message', hold, true);
  });
  await bridge(page);
  const root = page.locator('html');
  await expect(root).toHaveAttribute('data-pending', 'ABC234DEFG');
  await page.goto(official + '/join#room=' + other);
  await expect(page.locator('.site-nav a[href^="/install"]')).toHaveAttribute(
    'href',
    '/install#room=' + other,
  );
  await page.evaluate(() => window.dispatchEvent(new Event('finish-old-join')));
  await expect(page.locator('#invite-heading')).toHaveText('You’re in this room');
  await expect(page.locator('#invite-password')).toBeHidden();
  await expect(root).toHaveAttribute('data-joins', other + '/here/-/none');
  await expect(page).toHaveURL(official + '/join#room=' + other);
});

test('a protected room requests only its password and clears each attempt', async ({ page }) => {
  await page.goto(invite);
  await bridge(page, ['J15', 'J15']);
  const password = page.getByLabel('Room password', { exact: true });
  await expect(password).toBeFocused();
  await expect(page.locator('#member-name')).toBeHidden();
  await password.fill('test');
  await password.press('Enter');
  await expect(page.locator('#invite-detail')).toContainText('didn’t work');
  await expect(password).toHaveValue('');
  await password.fill('movie');
  await page.getByRole('button', { name: 'Join room' }).click();
  await expect(page.locator('html')).toHaveAttribute(
    'data-joins',
    'ABC234DEFG/here/-/none ABC234DEFG/here/-/wrong ABC234DEFG/here/-/correct',
  );
  await expect(password).toHaveValue('');
  await expect(page).toHaveURL(invite);
});

test('old root links and replacement invitations distinguish expired, missing, full and invalid rooms', async ({
  page,
}) => {
  await page.goto(official + '/#room=abc23-4defg');
  await bridge(page, ['J08', 'J01', 'J02', 'J15']);
  await expect(page.locator('#invite-heading')).toContainText('ended');
  await page.goto(official + '/#room=' + other);
  await expect(page.locator('#invite-heading')).toContainText('couldn’t find');
  await page.goto(official + '/#room=XYZ234DEFG');
  await expect(page.locator('#invite-heading')).toContainText('full');
  await page.getByRole('button', { name: 'Try again' }).click();
  await page.locator('#invite-password').fill('old password');
  for (const value of ['BAD', 'ABC234DEFG&room=' + other, '']) {
    await page.goto(official + '/#room=' + value);
    await expect(page.locator('#invite-heading')).toContainText('incomplete');
    await expect(page.locator('#invite-password')).toHaveValue('');
    await expect(page.locator('#member-name')).toBeHidden();
    await expect(page.locator('#install-chat')).toBeHidden();
  }
  await expect(page.locator('html')).toHaveAttribute(
    'data-joins',
    'ABC234DEFG/here/-/none ABD234DEFG/here/-/none XYZ234DEFG/here/-/none XYZ234DEFG/here/-/none',
  );
});

test.describe('phone handoff', () => {
  test.use({
    viewport: { width: 375, height: 667 },
    hasTouch: true,
    isMobile: true,
    userAgent: 'Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1',
  });
  test('copy and manual fallback carry only the active invite, never a password or stale link', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: official });
    await page.goto(invite);
    await expect(page.locator('#install-guide')).toBeHidden();
    await expect(page.getByRole('link', { name: /Download/ })).toHaveCount(0);
    await expect(page.locator('#member-name')).toBeHidden();
    const copy = page.getByRole('button', { name: 'Copy invite link', exact: true });
    await copy.tap();
    await expect(page.locator('#setup-copy-result')).toHaveText('Invite copied.');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(invite);
    await page.evaluate(() => navigator.clipboard.writeText(''));
    await page.evaluate(() =>
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText() {
            throw Error('Unavailable');
          },
        },
      }),
    );
    await copy.tap();
    const manual = page.locator('#manual-setup-link');
    await expect(manual).toHaveValue(invite);
    await page.goto(invite.replace('ABC234DEFG', other) + '&password=ignored');
    await expect(manual).toHaveValue('');
    await expect(manual).toBeHidden();
    await copy.tap();
    await expect(manual).toHaveValue(official + '/join#room=' + other);
    await page.goto(official + '/join#room=bad');
    await expect(copy).toHaveCount(0);
    await expect(page.locator('#invite-heading')).toContainText('incomplete');
  });
});
