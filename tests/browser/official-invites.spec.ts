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
        if (command.do === 'status' && root.dataset['missStatus']) {
          delete root.dataset['missStatus'];
          error = 'E04';
        }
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

async function reconnect(page: Page) {
  await page.evaluate(() => {
    document.documentElement.dataset['missStatus'] = 'once';
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(page.locator('#install-intro')).toContainText('isn’t connected');
  await page.locator('#check-host').click();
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

test('the official host guide opens by keyboard and uses only the reviewed Railway template', async ({
  page,
}) => {
  await page.goto(official + '/host');
  await page.evaluate(() => document.fonts.ready);
  const deploy = page.getByRole('link', { name: 'Deploy on Railway (opens in a new tab)' });
  const open = page.getByRole('link', { name: 'Setup guide' });
  const guide = page.getByRole('dialog', { name: 'Your first movie night' });
  await expect(deploy).toHaveAttribute('href', 'https://railway.com/new/template/NZHDGX');
  await expect(deploy).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(deploy).toHaveAttribute('target', '_blank');
  await expect(page.locator('.guest-start')).not.toContainText(/Railway|Cloudflare/);
  await expect(page.locator('#guest-join')).toHaveAttribute('href', '/install');
  const description = page.locator('#host-description');
  await expect(description).toContainText('Railway account');
  await expect(description).toContainText(/reuse/i);
  await expect(description).toContainText('Free plan limits');
  await expect(description).toContainText(/computer/i);
  await expect(page.locator('#host')).not.toContainText('$5', { useInnerText: true });
  await expect(page.locator('#host')).not.toContainText(/Cloudflare|AI agent|install a token/);
  await expect(
    page.locator(
      '#host-prompt, #host a[href*="railway.com/deploy"], #host a[href*="railway.com/new/template"]:not(#deploy-host)',
    ),
  ).toHaveCount(0);
  await expect(page.locator('#continue-host')).toBeHidden();
  await expect(page.locator('#guest-description')).toContainText('full invite link');
  for (const [width, height] of [
    [320, 568],
    [390, 844],
    [1320, 820],
  ] as const) {
    await page.setViewportSize({ width, height });
    const art = page.locator('.host-art');
    await open.focus();
    const before = await art.boundingBox();
    await open.press('Enter');
    await expect(guide).toBeVisible();
    await expect(page.locator('#direct-title')).toBeFocused();
    await expect(guide.locator('.hosting-steps li')).toHaveCount(4);
    await expect(guide).toContainText('Already hosting?');
    await expect(guide).toContainText('Connect this site');
    await expect(guide).toContainText('Copy invite link');
    const steps = guide.locator('.hosting-steps details');
    const visible = guide.locator('.hosting-steps details[open]');
    const limits = guide.locator('.railway-limits summary');
    await expect(guide.locator('#direct-limits')).toBeHidden();
    await expect(visible).toContainText('Sign in to Railway');
    for (const [index, instruction] of [
      'SERVICE_ADMIN_KEY',
      'Connect this site',
      'Copy invite link',
    ].entries()) {
      const step = steps.nth(index + 1).locator('summary');
      expect((await step.boundingBox())?.height).toBeGreaterThanOrEqual(44);
      await step.press('Space');
      await expect(visible).toHaveCount(1);
      await expect(visible).toContainText(instruction);
      await expect(step).toBeFocused();
    }
    await limits.press('Enter');
    await expect(visible).toHaveCount(0);
    await expect(guide.locator('#direct-limits')).toBeVisible();
    await expect(guide.locator('#direct-limits')).toContainText('$5');
    await expect(guide.locator('#direct-limits')).toContainText('up to 12 hours');
    await expect(guide.locator('#direct-limits')).toContainText('watch in sync and chat by text');
    await expect(guide).not.toContainText(/voice|video calls?|microphone|camera|call hours/i);
    await expect(guide.locator('#direct-limits')).not.toContainText(
      /monthly (?:watch time|movie hours)|hours? estimate/i,
    );
    await expect(guide).toContainText('30-day trial');
    await expect(guide.locator('#direct-limits')).toContainText(
      'Railway deletes Trial volumes 30 days after credits expire.',
    );
    await expect(guide).toContainText('Services pause');
    await expect(guide.getByRole('link')).toHaveAttribute(
      'href',
      'https://docs.railway.com/pricing/free-plan',
    );
    expect(await guide.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await steps.first().locator('summary').press('Enter');
    await expect(guide.locator('#direct-limits')).toBeHidden();
    await page.keyboard.press('Escape');
    await expect(guide).toBeHidden();
    await expect(open).toBeFocused();
    expect(await art.boundingBox()).toEqual(before);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width + 1,
    );
  }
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
  await reconnect(page);
  await expect(page.getByRole('button', { name: 'Join again' })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-joins', 'ABC234DEFG/here/-/none');
  await page.getByRole('button', { name: 'Join again' }).click();
  await expect(page.locator('html')).toHaveAttribute(
    'data-joins',
    'ABC234DEFG/here/-/none ABC234DEFG/here/-/none',
  );
});

test('a status failure while returning to the video cannot rejoin a vacated seat', async ({
  page,
}) => {
  await page.goto(invite);
  await bridge(page, [], 'ABC234DEFG');
  await expect(page.locator('#invite-heading')).toHaveText('You’re in this room');
  await page.evaluate(() => {
    document.documentElement.dataset['seat'] = '';
    document.documentElement.dataset['missStatus'] = 'once';
  });
  await page.getByRole('button', { name: 'Return to video' }).click();
  await page.locator('#check-host').click();
  await expect(page.getByRole('button', { name: 'Join again' })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-joins', 'ABC234DEFG/here/-/none');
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
  await password.fill('unfinished');
  await reconnect(page);
  await expect(password).toBeFocused();
  await expect(password).toHaveValue('');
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
  test('the mobile introduction fits two lines and the invite hint fits one', async ({ page }) => {
    await page.goto(official + '/');
    await expect(page.locator('#official-note')).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    for (const width of [320, 352, 359, 360, 375, 379, 380, 390, 408, 430, 540]) {
      await page.setViewportSize({ width, height: 780 });
      const lines = await page
        .locator('.hero-pitch .lede, #official-note span')
        .evaluateAll((elements) =>
          elements.map((el) =>
            Math.round(
              el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight),
            ),
          ),
        );
      expect(lines, 'intro and invite at ' + width + 'px').toEqual([2, 1]);
      const buttons = await page.locator('.hero-links .button').evaluateAll((elements) =>
        elements.map((button) => {
          // A line can have multiple text runs, including the decorative arrow.
          const range = document.createRange();
          range.selectNodeContents(button);
          const text = range.getBoundingClientRect();
          const bounds = button.getBoundingClientRect();
          const line = parseFloat(getComputedStyle(button).lineHeight);
          return {
            label: button.textContent,
            height: text.height,
            line,
            contained: text.left >= bounds.left && text.right <= bounds.right,
          };
        }),
      );
      expect(buttons).toHaveLength(2);
      for (const button of buttons) {
        const message = button.label + ' at ' + width + 'px';
        expect(button.height, message).toBeGreaterThan(0);
        expect(button.height, message).toBeLessThanOrEqual(button.line + 1);
        expect(button.contained, message).toBe(true);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width + 1,
      );
    }
    await page.setViewportSize({ width: 360, height: 740 });
    await page.locator('.host-own').tap();
    await page.getByRole('link', { name: 'Setup guide' }).tap();
    const guide = page.getByRole('dialog');
    await expect(guide.locator('.hosting-steps details[open]')).toHaveCount(1);
    await guide.getByText('Save your key', { exact: true }).tap();
    await expect(guide.locator('code')).toBeVisible();
    await expect(guide.locator('#direct-limits')).toBeHidden();
    await guide.locator('.railway-limits summary').tap();
    await expect(guide.locator('#direct-limits')).toBeVisible();
    await expect(guide.locator('code')).toBeHidden();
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
