import { expect, test, type Locator, type Page } from '@playwright/test';
import { DROP_OUT_AFTER, openRoom, step, viewOf } from '../../packages/shared/src/room';
import { KEEPALIVE, type RoomView } from '../../packages/shared/src/wire';

const base = new URL(process.env['TEST_URL'] ?? 'http://127.0.0.1:8788');
const key = process.env['TEST_SERVICE_ADMIN_KEY'];
if (!['127.0.0.1', 'localhost'].includes(base.hostname))
  throw new Error('Community browser checks require an isolated loopback server.');
// Owner actions run only on isolated loopback instances.
test.beforeEach(async ({ request, page }) => {
  test.skip(process.env['TEST_COMMUNITY'] !== '1', 'Use the isolated community runner');
  const response = await request.get('/api/instance');
  const descriptor = response.ok() ? await response.json().catch(() => null) : null;
  expect(descriptor?.edition).toBe('community');
  await page.emulateMedia({ reducedMotion: 'reduce' });
});
// Keep owner keys and room invitations out of browser reports.
test.use({ screenshot: 'off', trace: 'off', video: 'off' });

/** WCAG contrast between an element's text and whatever is painted behind it. */
const contrastOf = (text: Locator) =>
  text.evaluate((el) => {
    let behind = el;
    while (getComputedStyle(behind).backgroundColor === 'rgba(0, 0, 0, 0)' && behind.parentElement)
      behind = behind.parentElement;
    const colors = [getComputedStyle(el).color, getComputedStyle(behind).backgroundColor];
    const values = colors.map((rgb) => {
      const linear = Array.from(rgb.matchAll(/\d+(?:\.\d+)?/g), ([value]) => {
        const s = Number(value) / 255;
        return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      });
      return linear[0]! * 0.2126 + linear[1]! * 0.7152 + linear[2]! * 0.0722;
    });
    return (Math.max(...values) + 0.05) / (Math.min(...values) + 0.05);
  });

for (const width of [390, 1280]) {
  test(
    'self-host and installation guidance preserves the invitation at ' + width + 'px',
    async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await page.goto('/');
      await page.locator('.host-own').click();
      await expect(page.getByRole('heading', { name: 'Host or join?' })).toBeVisible();
      await expect(page.locator('#host-description')).toHaveText(
        'This site is ready. Connect your extension, then open the host dashboard to create a room.',
      );
      await expect(page.locator('#guest-description')).toHaveText(
        'Install the WatchSesh extension, then open your host’s full invite link. No account needed.',
      );
      await expect(page.locator('#guest-join')).toHaveAttribute('href', '/join');
      await expect(page.locator('#guest-install')).toHaveAttribute('href', '/install');
      await expect(page.locator('#host')).not.toContainText('Other hosting options');
      await expect(page.locator('#continue-host')).toHaveAttribute('href', '/install#host');
      await expect(page.locator('#start-host,#copy-host-prompt,#direct-guide')).toHaveCount(0);
      await expect(
        page.locator(
          'a[href*="github.com"],a[href*="gitlab.com"],a[href*="deploy.workers.cloudflare.com"]',
        ),
      ).toHaveCount(0);
      await expect(page.getByRole('link', { name: 'Host dashboard' })).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width + 1,
      );
      await page.goto('/install#room=ABC234DEFG');
      const skip = page.getByRole('link', { name: 'Skip to content' });
      await skip.focus();
      await skip.press('Enter');
      await expect(page.locator('main')).toBeFocused();
      await page.reload();
      await expect(page.getByRole('link', { name: 'Return to my room' })).toBeVisible();
      for (const [name, disclosure] of Object.entries({
        Chrome: /manual install needs Developer mode/,
        Firefox: /temporary.*Load it again.*restart Firefox/,
        Safari: /Mac only.*temporary.*Load it again.*quit Safari.*24 hours/,
      })) {
        await page.getByRole('tab', { name }).click();
        const panel = page.getByRole('tabpanel', { name });
        const notice = panel.locator('.setup-download .muted');
        await expect(notice).toBeVisible();
        await expect(notice).toContainText(disclosure, { useInnerText: true });
        await expect(panel.getByRole('link', { name: 'Download ' + name + ' ZIP' })).toBeVisible();
        if (name === 'Chrome') {
          const update = panel
            .locator('details')
            .filter({ hasText: 'Update an existing installation' });
          await update.locator('summary').click();
          await expect(update).toContainText('Reload');
          await expect(update).toContainText('enabled');
          await expect(update).toContainText('reopen your invite');
          await update.locator('summary').click();
        }
        await panel
          .locator('details')
          .first()
          .evaluate((details) => {
            details.open = false;
          });
        await expect(page.locator('#install-next-step')).toBeVisible();
        await expect(page.locator('#install-next-step')).toContainText('Connect to host');
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width + 1,
      );
      await page.getByRole('link', { name: 'Return to my room' }).click();
      await expect(page).toHaveURL(new URL('/join#room=ABC234DEFG', base).href);
      await expect(page.getByRole('heading', { name: 'Join a sesh' })).toBeVisible();
    },
  );
}

test('a deployed host starts setup here regardless of query, fragment or clipboard access', async ({
  page,
}) => {
  await page.goto('/host?from=private-test#room=ABC234DEFG');
  const connect = page.getByRole('link', { name: 'Connect this site' });
  await expect(connect).toHaveAttribute('href', '/install#host');
  await expect(page.locator('#host')).not.toContainText(
    /Railway|Cloudflare|AI agent|private-test|ABC234DEFG/,
  );
  await expect(page.locator('#host textarea')).toHaveCount(0);
  await connect.press('Enter');
  await expect(page).toHaveURL(base.origin + '/install#host');
  await expect(page.locator('#install-title')).toContainText('first room');
  await expect(page.locator('#install')).toContainText(base.host);
  await page.reload();
  await expect(page.locator('#install-title')).toContainText('first room');
});

test('a phone on a deployed site can carry the exact host to desktop', async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 360, height: 740 },
    isMobile: true,
    hasTouch: true,
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1',
  });
  try {
    const page = await context.newPage();
    await page.goto(base.origin + '/host');
    await expect(page.locator('#host-description')).toContainText('computer');
    await expect(page.locator('#guest-description')).toContainText('chat here');
    await page.locator('#continue-host').tap();
    await expect(page).toHaveURL(base.origin + '/install#host');
    await expect(page.locator('a[href$=".zip"]:visible')).toHaveCount(0);
    await expect(page.locator('#copy-setup-link')).toBeVisible();
  } finally {
    await context.close();
  }
});

test('host setup stays usable at 320px with JavaScript off', async ({ browser }) => {
  const context = await browser.newContext({
    javaScriptEnabled: false,
    viewport: { width: 320, height: 740 },
    colorScheme: 'dark',
    reducedMotion: 'reduce',
  });
  try {
    const page = await context.newPage();
    await page.goto(new URL('/host', base).href);
    const host = page.locator('#host');
    await expect(host).toBeVisible();
    await expect(host.locator('#continue-host')).toBeHidden();
    await host.locator('#start-host').press('Enter');
    await expect(host.locator('#direct-guide')).toBeVisible();
    await expect(host.locator('#direct-guide')).toContainText('Already have a WatchSesh site?');
    await expect(host.locator('#direct-guide')).toContainText('30-day trial');
    await expect(host.locator('textarea, a[href*="railway.com/deploy/"]')).toHaveCount(0);
    await expect(host.locator('#guest-join')).toHaveAttribute('href', '/join');
    expect(await host.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  } finally {
    await context.close();
  }
});

test('public pages and extension downloads work without a room or personal credential', async ({
  page,
}) => {
  const requests: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (/^https?:$/.test(url.protocol) && url.origin !== base.origin) requests.push(url.origin);
    else if (/^\/(api|parties)\//.test(url.pathname)) requests.push(url.pathname);
  });
  for (const route of ['/#inside', '/host', '/privacy', '/install']) {
    await page.goto(route);
    await expect(
      page.locator(`body[data-view="${route === '/#inside' ? 'home' : route.slice(1)}"]`),
    ).toBeVisible();
    if (route === '/#inside') {
      await page.locator('.demo').scrollIntoViewIfNeeded();
      await expect(page.locator('.demo-status')).toBeVisible({ timeout: 15000 });
      await expect(page.locator('.demo-chat')).toHaveAttribute('src', '/demo/chat.html');
    }
  }
  expect(requests).toEqual([]);
  const downloadReady = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Download Chrome ZIP', exact: true }).click();
  expect((await downloadReady).suggestedFilename()).toBe('watchsesh-chrome.zip');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(requests).toEqual([]);
});

test('an owner creates a room and a guest joins with its code and chats', async ({
  page,
  browser,
}) => {
  if (!key) throw new Error('Use the local community server.');
  await page.goto('/');
  await page.locator('.site-header').getByRole('link', { name: 'Host dashboard' }).click();
  await expect(page.locator('#owner-site')).toHaveText(base.host);
  await page.getByLabel('Owner key').fill(key);
  await page.getByRole('button', { name: 'Unlock' }).click();
  await page.getByRole('button', { name: 'Create a room', exact: true }).click();
  await page.locator('#member-name').fill('Host');
  await page.locator('#video-url').fill('https://www.youtube.com/watch?v=aqz-KE-bpKQ');
  await page.locator('#submit-room').click();
  await expect(page.locator('#room')).toBeVisible({ timeout: 15000 });
  await expect(page.locator('#owner-tools')).toHaveJSProperty('hidden', true);
  await expect(page.locator('#video-url')).toHaveValue('');
  const invite = new URL(await page.locator('#invite-link').inputValue());
  expect(invite.origin).toBe(base.origin);
  const code = new URLSearchParams(invite.hash.slice(1)).get('room')!;
  expect(code).toHaveLength(10);
  expect(page.url()).toBe(invite.href);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: () => new Promise<void>((resolve) => setTimeout(resolve, 0)) },
    });
  });
  await page.locator('#copy-invite').click();
  await expect(page.locator('#notice')).toContainText('Invite copied');
  const persisted = await page.evaluate(() =>
    [location.href, ...Object.values(localStorage), ...Object.values(sessionStorage)].join('|'),
  );
  expect(persisted.includes(key)).toBe(false);
  const guest = await browser.newContext({
    baseURL: base.href,
    reducedMotion: 'reduce',
    hasTouch: true,
    userAgent: 'Mobile Safari/604.1',
  });
  try {
    const friend = await guest.newPage();
    await friend.setViewportSize({ width: 390, height: 600 });
    await friend.goto('/');
    await friend.locator('#hero-join-code').fill(code);
    await friend.getByRole('button', { name: 'Join', exact: true }).click();
    await expect(friend.locator('#setup-lede')).toContainText('chat here');
    await friend.locator('#member-name').fill('Guest');
    await friend.locator('#submit-room').tap();
    await expect(friend.locator('#room')).toBeVisible({ timeout: 15000 });
    await expect(friend.locator('#tab-chat')).toHaveAttribute('aria-selected', 'true');
    await expect(friend.locator('#chat-input')).toBeInViewport({ ratio: 1 });
    await expect(friend.locator('#chat-input')).not.toBeFocused();
    await friend.setViewportSize({ width: 320, height: 580 });
    await expect(friend.locator('#leave')).toBeInViewport({ ratio: 1 });
    await friend.setViewportSize({ width: 390, height: 600 });
    await friend.locator('#tab-room').click();
    await expect(friend.locator('#room-main')).toBeVisible();
    await expect(friend.locator('#extension-detail')).toContainText('on a computer');
    await expect(friend.locator('#controls-hint')).toContainText('connected computer');
    await expect(friend.locator('#playback-status')).not.toContainText('Connect your video');
    await friend.locator('#tab-chat').tap();
    await expect(friend.locator('#invite-link')).toBeHidden();
    await friend.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: () => Promise.reject(new Error('Clipboard unavailable')) },
      });
    });
    await friend.locator('#copy-invite').click();
    const manual = friend.locator('#manual-invite-link');
    await expect(manual).toBeVisible();
    await expect(friend.locator('#manual-invite-password')).toBeHidden();
    await expect(manual).toHaveValue(invite.href);
    await expect(manual).toHaveJSProperty('selectionStart', 0);
    await expect(manual).toHaveJSProperty('selectionEnd', invite.href.length);
    await friend.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(manual).toBeHidden();
    await friend.locator('#chat-input').fill('Ready to watch');
    await friend.locator('#chat-input').press('Enter');
    await expect(page.locator('#messages')).toContainText('Ready to watch');
    const send = friend.getByRole('button', { name: 'Send message' });
    await expect(send).toBeEnabled();
    const busy = await friend.locator('#chat-input').evaluate((field: HTMLInputElement) => {
      const form = field.form!;
      field.value = 'One message';
      form.requestSubmit();
      form.requestSubmit();
      // Keep typing at the caret while the first message is still in flight.
      field.setRangeText('Next draft', field.value.length, field.value.length, 'end');
      return form.querySelector('button')!.disabled;
    });
    expect(busy).toBe(true);
    await expect(send).toBeEnabled();
    await expect(friend.locator('#chat-input')).toHaveValue('Next draft');
    await send.tap();
    await expect(page.locator('#messages')).toContainText('Next draft');
    await expect(page.getByText('One message', { exact: true })).toHaveCount(1);
    await expect(friend.locator('.chat-note')).toContainText('last 50 messages');
    await friend.locator('#chat-input').fill('Private draft');
    // Opening a second invitation in this tab must not relabel the active chat.
    await friend.evaluate((current) => {
      location.hash = 'room=' + (current === 'ABC234DEFG' ? 'ABC234DEFH' : 'ABC234DEFG');
    }, code);
    await expect(friend.locator('#notice')).toContainText('Leave this room');
    expect(friend.url() === invite.href).toBe(true);
    await expect(friend.locator('#chat-input')).toHaveValue('Private draft');
    await expect(friend.locator('#messages')).toContainText('Next draft');
    await friend.locator('#leave').click();
    await expect(friend.locator('#chat-input')).toHaveValue('');
    await expect(friend.locator('#messages')).toBeEmpty();
    await expect(friend.locator('#hero-join-code')).toHaveValue('');
    await expect(friend.locator('#hero-extension')).toHaveAttribute('href', '/install');
    await expect(friend.locator('#invite-link')).toHaveValue('');
    await expect(friend.locator('#room-code')).toBeEmpty();
    await expect(friend.locator('#members')).toBeEmpty();
  } finally {
    await guest.close();
  }
});

test('a full video room offers password-protected web chat only by choice', async ({
  page,
  browser,
}) => {
  if (!key) throw new Error('Use the local community server.');
  await page.goto('/owner');
  await page.getByLabel('Owner key').fill(key);
  await page.getByRole('button', { name: 'Unlock' }).click();
  await page.getByRole('button', { name: 'Create a room', exact: true }).click();
  await page.locator('#member-name').fill('Host');
  await page.locator('#video-url').fill('https://www.youtube.com/watch?v=aqz-KE-bpKQ');
  await page.locator('#sesh-password').fill('chat-fixture');
  await page.locator('#submit-room').click();
  await expect(page.locator('#room')).toBeVisible({ timeout: 15000 });
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (link: string) => {
          if (link !== location.href) throw new Error('Unexpected invite');
        },
      },
    });
  });
  await page.locator('#copy-invite-ticket').click();
  await expect(page.locator('#notice')).toContainText('Send the room password separately');
  const guest = await browser.newContext({ reducedMotion: 'reduce' });
  try {
    const friend = await guest.newPage();
    let sockets = 0;
    friend.on('websocket', () => sockets++);
    await friend.setViewportSize({ width: 390, height: 600 });
    // Only the extension's full-video response is simulated. Chat uses the local room.
    await friend.addInitScript(() => {
      let joins = 0;
      window.addEventListener('message', (event) => {
        if (event.source !== window || event.data?.source !== 'watchsesh:site') return;
        const { command, id } = event.data;
        if (command.do === 'join') document.documentElement.dataset['joins'] = String(++joins);
        const status = { link: 'off', version: 'test', code: null, name: null, notice: null };
        const answer = command.do === 'status' ? { ok: true, status } : { ok: false, code: 'J02' };
        window.postMessage({ source: 'watchsesh:extension', id, answer }, location.origin);
      });
    });
    await friend.goto(page.url());
    const chat = friend.getByRole('button', { name: 'Join chat only' });
    await expect(chat).toBeVisible();
    expect(sockets).toBe(0);
    await friend.locator('#member-name').fill('Guest');
    await chat.click();
    const password = friend.locator('#sesh-password');
    await expect(password).toBeVisible();
    await password.fill('chat-fixture');
    await friend.locator('#password-field .reveal-button').click();
    await password.press('Enter');
    await expect(friend.locator('#chat-input')).toBeVisible();
    await expect(password).toHaveValue('');
    await expect(password).toHaveAttribute('type', 'password');
    await expect(friend.locator('html')).toHaveAttribute('data-joins', '1');
    await friend.locator('#chat-input').fill('Here for chat');
    await friend.locator('#chat-input').press('Enter');
    await expect(page.locator('#messages')).toContainText('Here for chat');
    await friend.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', { value: undefined });
    });
    await friend.locator('#copy-invite').click();
    await expect(friend.locator('#manual-invite-password')).toBeVisible();
    expect((await friend.locator('#manual-invite-link').inputValue()) === page.url()).toBe(true);
  } finally {
    await guest.close();
  }
});

test('both join fields require review before opening an invite on another host', async ({
  page,
}) => {
  const contacts: string[] = [];
  const host = 'https://another.example:8443';
  await page.route(host + '/**', async (route) => {
    const request = route.request();
    if (request.isNavigationRequest()) {
      const url = new URL(request.url());
      contacts.push(url.origin + url.pathname + url.search);
    }
    await route.fulfill({ contentType: 'text/html', body: 'Fixture host' });
  });
  page.on('websocket', () => contacts.push('room socket'));
  page.on('request', (request) => {
    if (request.url().split('#')[0]?.includes('ABC234DEFG')) contacts.push('room code sent');
  });
  for (const path of ['/', '/join']) {
    await page.goto(path);
    const field = page.locator(path === '/' ? '#hero-join-code' : '#invite-code');
    const invite = host + '/join/?room=abc23-4defg';
    await field.fill(invite);
    await field.press('Enter');
    const dialog = page.locator('#review-invite');
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('#invite-host')).toHaveText('another.example:8443');
    await expect(dialog.getByRole('button', { name: 'Stay here' })).toBeFocused();
    const link = dialog.getByRole('link', { name: 'Open invite' });
    await expect(link).toHaveAttribute('href', host + '/join#room=ABC234DEFG');
    await expect(link).toHaveAttribute('referrerpolicy', 'no-referrer');
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(page).toHaveURL(new URL(path, base).href);
    await expect(field).toHaveValue(invite);
    expect(contacts).toEqual([]);
  }
  await page.locator('#invite-code').press('Enter');
  await page.locator('#open-host-invite').click();
  await expect(page).toHaveURL(host + '/join#room=ABC234DEFG');
  expect(contacts).toEqual([host + '/join']);
});

test('invalid invite addresses stay put and a local link keeps the normal join flow', async ({
  page,
}) => {
  await page.goto('/');
  const field = page.locator('#hero-join-code');
  for (const url of [
    'http://another.example/join#room=ABC234DEFG',
    'https://user@another.example/join#room=ABC234DEFG',
    'https://another.example/other#room=ABC234DEFG',
    'https://another.example/other/../join#room=ABC234DEFG',
    'https://another.example/join?extra=1#room=ABC234DEFG',
    'https://another.example/join#room=ABC234DEFG&room=ABC234DEFG',
    'https://another.example/join#room=ABC',
  ]) {
    await field.fill(url);
    await field.press('Enter');
    await expect(field).toHaveAttribute('aria-invalid', 'true');
    await expect(page.locator('#review-invite')).toBeHidden();
  }
  await field.fill(base.origin + '/join#room=ABC234DEFG');
  await field.press('Enter');
  await expect(page.locator('#member-name')).toBeVisible();
  await expect(page.locator('#invite-code')).toHaveValue('ABC234DEFG');
  await expect(page.locator('#join-fields')).toBeHidden();
});

for (const timing of ['early', 'late'] as const) {
  test('direct room submission uses the ' + timing + ' bridge exactly once', async ({ page }) => {
    let sockets = 0;
    page.on('websocket', () => sockets++);
    // Simulate a document_start marker or a bridge that missed the first status request.
    await page.addInitScript((markerTiming) => {
      const marker = 'data-watchsesh-extension';
      if (markerTiming === 'early') {
        const mark = () => {
          if (!document.documentElement) return;
          document.documentElement.setAttribute(marker, '');
          observer.disconnect();
        };
        const observer = new MutationObserver(mark);
        observer.observe(document, { childList: true });
        mark();
      }
      const joins: string[] = [];
      window.addEventListener('message', (event) => {
        if (event.source !== window || event.data?.source !== 'watchsesh:site') return;
        const { command, id } = event.data;
        const root = document.documentElement;
        if (command.do === 'status' && !root.hasAttribute(marker)) {
          root.setAttribute(marker, '');
          return;
        }
        const status = { link: 'off', version: 'test', code: null, name: null, notice: null };
        if (command.do === 'join') {
          joins.push([command.code, command.name, command.tab].join('/'));
          root.dataset['joins'] = joins.join(' ');
        }
        const answer = command.do === 'status' ? { ok: true, status } : { ok: false, code: 'J15' };
        window.postMessage({ source: 'watchsesh:extension', id, answer }, location.origin);
      });
    }, timing);
    if (timing === 'early') {
      await page.goto('/install');
      await page.locator('#install-join-link').click();
      await expect(page).toHaveURL(new URL('/join', base).href);
    } else await page.goto('/join');
    await page.locator('#invite-code').fill('ABC234DEFG');
    await page.locator('#member-name').fill('Guest');
    await page.locator('#room-form').evaluate((form: HTMLFormElement) => {
      form.requestSubmit();
      form.requestSubmit();
    });
    await expect(page.locator('#sesh-password')).toBeVisible();
    await expect(page.locator('#submit-room')).toBeEnabled();
    await expect(page.locator('html')).toHaveAttribute('data-joins', 'ABC234DEFG/Guest/here');
    expect(sockets).toBe(0);
  });
}

test('a changed room supersedes the pending status check and both install links', async ({
  page,
}) => {
  await page.goto('/install#room=ABC234DEFG');
  await page.evaluate(() => {
    location.hash = 'room=ABC234DEFH';
  });
  for (const id of ['return-invite', 'install-join-link'])
    await expect(page.locator('#' + id)).toHaveAttribute('href', /\/join#room=ABC234DEFH$/);
  await page.evaluate(() => {
    location.hash = '';
  });
  await expect(page.locator('#return-invite')).toBeHidden();
  await expect(page.locator('#install-join-link')).toHaveAttribute('href', '/join');
  await page.goto('/install?room=ABC234DEFG#room=ABC234DEFH');
  await expect(page.locator('#return-invite')).toBeHidden();
  await expect(page.locator('#install-join-link')).toHaveAttribute('href', '/join');
  await expect(page.locator('.site-nav a[href^="/install"]')).toHaveAttribute('href', '/install');

  await page.addInitScript(() => {
    window.addEventListener('message', (event) => {
      if (event.source !== window || event.data?.source !== 'watchsesh:site') return;
      if (event.data.command.do === 'status' && location.hash === '#room=ABC234DEFG')
        location.hash = 'room=ABC234DEFH';
    });
  });
  await page.goto('/join#room=ABC234DEFG');
  await expect(page.locator('#member-name')).toBeVisible();
  await expect(page.locator('#invite-code')).toHaveValue('ABC234DEFH');
});

test('an incomplete or ambiguous replacement invite discards the previous code and password', async ({
  page,
}) => {
  await page.addInitScript(() => {
    window.addEventListener('message', (event) => {
      if (event.source !== window || event.data?.source !== 'watchsesh:site') return;
      const { command, id } = event.data;
      if (command.do === 'join') {
        const root = document.documentElement;
        root.dataset['joins'] = (root.dataset['joins'] ?? '') + command.code;
      }
      const status = { link: 'off', version: 'test', code: null, name: null, notice: null };
      const answer = command.do === 'status' ? { ok: true, status } : { ok: false, code: 'J15' };
      window.postMessage({ source: 'watchsesh:extension', id, answer }, location.origin);
    });
  });
  const password = page.locator('#sesh-password');
  const invite = page.locator('#invite-code');
  for (const replacement of ['BAD', '', 'ABC234DEFG&room=ABC234DEFH']) {
    await page.goto('/join#room=ABC234DEFG');
    await password.fill('room fixture');
    const attempts = await page.locator('html').getAttribute('data-joins');
    await page.goto('/join#room=' + replacement);
    await expect(invite).toBeFocused();
    await expect(invite).toHaveValue('');
    await expect(password).toHaveValue('');
    await expect(password).toBeHidden();
    await expect(page.locator('#form-error')).toContainText('full invite');
    await expect(page.locator('.site-nav a[href^="/install"]')).toHaveAttribute('href', '/install');
    expect(await page.locator('html').getAttribute('data-joins')).toBe(attempts);
  }
  await page.goto('/join#room=ABC234DEFG');
  await password.fill('room fixture');
  await page.evaluate(() => {
    location.hash = '';
  });
  await expect(invite).toHaveValue('');
  await expect(password).toHaveValue('');
  await expect(password).toBeHidden();
  await invite.fill('https://friend.example/join#room=ABC234DEFG');
  await invite.press('Enter');
  await expect(page.locator('#review-invite')).toBeVisible();
  await page.goto('/join#room=ABC234DEFH');
  await expect(page.locator('#review-invite')).toBeHidden();
  await expect(page.locator('#open-host-invite')).not.toHaveAttribute('href', /.+/);
  await expect(invite).toHaveValue('ABC234DEFH');
  await expect(password).toBeFocused();
});

test('a missing dashboard module leaves credentials disabled and explains recovery', async ({
  page,
}) => {
  await page.route(/\/assets\/owner-[^/]+\.js$/, (route) => route.abort());
  await page.goto('/owner');
  await expect(page.locator('#owner-status')).toContainText('refresh');
  await expect(page.locator('#owner-key')).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Unlock' })).toBeDisabled();
});

test('a late lobby admission never renders the previous invitation', async ({ page }) => {
  const room = openRoom(
    'ABC234DEFG',
    {
      service: 'youtube',
      mediaId: 'aqz-KE-bpKQ',
      title: 'Old movie',
      playing: false,
      pos: 0,
      control: 'everyone',
    },
    0,
  );
  const active = step(room, { kind: 'join', id: 'host', name: 'Previous host', key: 'host' }, 0);
  let admit: (() => void) | undefined;
  await page.routeWebSocket('**/*', (socket) => {
    socket.onMessage((message) => {
      if (message === KEEPALIVE.ping) return socket.send(KEEPALIVE.pong);
      const { id, op } = JSON.parse(String(message));
      if (op === 'watch')
        admit = () =>
          socket.send(JSON.stringify({ re: id, ok: true, value: viewOf(active, 1, 0) }));
    });
  });
  await page.goto('/join#room=' + room.code);
  await page.locator('#member-name').fill('Guest');
  await page.locator('#submit-room').click();
  await expect.poll(() => !!admit).toBe(true);
  await expect(page.locator('#loading-title')).toBeFocused();
  await page.evaluate(() => {
    location.hash = 'room=BAD';
  });
  admit!();
  await expect(page.locator('#form-error')).toContainText('full invite');
  await expect(page).not.toHaveTitle(/Old movie/);
  await expect(page.locator('#room-code')).toBeEmpty();
  await expect(page.locator('#invite-link')).toHaveValue('');
  await expect(page.locator('#watch-link')).not.toHaveAttribute('href', /aqz-KE-bpKQ/);
  await expect(page.locator('#members')).toBeEmpty();
});

test('owner sign-in waits for its handler before accepting clicks or Enter', async ({ page }) => {
  if (!key) throw new Error('Use the local community server.');
  const ownerModule = /\/assets\/owner-[^/]+\.js$/;
  let releaseModule!: () => void;
  const held = new Promise<void>((resolve) => {
    releaseModule = resolve;
  });
  await page.route(ownerModule, async (route) => {
    await held;
    await route.continue();
  });
  let navigations = 0;
  let requests = 0;
  let keyInUrl = false;
  page.on('request', (request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) navigations++;
    if (new URL(request.url()).pathname === '/api/admin/access') requests++;
    if (request.url().includes(key)) keyInUrl = true;
  });
  const keyField = page.getByLabel('Owner key');
  const unlock = page.getByRole('button', { name: 'Unlock' });
  try {
    await Promise.all([
      page.waitForRequest(ownerModule),
      page.goto('/owner', { waitUntil: 'commit' }),
    ]);
    await expect(keyField).toBeDisabled();
    await expect(unlock).toBeDisabled();
    await unlock.click({ force: true });
    expect(navigations).toBe(1);
    expect(requests).toBe(0);
  } finally {
    releaseModule();
  }
  await expect(keyField).toBeEnabled();
  await expect(unlock).toBeEnabled();
  for (const length of [31, 257]) {
    await keyField.fill('x'.repeat(length));
    await keyField.press('Enter');
    await expect(page.locator('#owner-status')).toContainText('32–256');
    await expect(keyField).toHaveValue('');
    expect(requests).toBe(0);
  }
  await keyField.fill(key);
  await keyField.press('Enter');
  await expect(page.locator('#owner-tools')).toBeVisible();
  expect(navigations).toBe(1);
  expect(requests).toBe(1);
  expect(keyInUrl).toBe(false);
});

test('an extension handoff prefills the canonical watch URL only after owner authentication', async ({
  page,
}) => {
  if (!key) throw new Error('Use the local community server.');
  const watch = 'https://www.youtube.com/watch?v=aqz-KE-bpKQ';
  await page.goto(
    '/owner#' + new URLSearchParams({ video: watch + '&list=example', pos: '10', playing: '1' }),
  );
  await expect(page.locator('#owner-key')).toBeVisible();
  await expect(page).toHaveURL(new URL('/owner', base).href);
  await page.locator('#owner-key').fill(key);
  await page.getByRole('button', { name: 'Unlock' }).click();
  await expect(page.locator('#video-url')).toHaveValue(watch);
  await expect(page.locator('#setup')).toBeVisible();
  await page.reload();
  await expect(page.locator('#owner-key')).toHaveValue('');
  await expect(page.locator('#owner-tools')).toBeHidden();
});

test('returning guest opens an invitation without forwarding an old personal credential', async ({
  page,
}) => {
  const accessRequests: string[] = [];
  page.on('request', (req) => {
    if (new URL(req.url()).pathname === '/api/access') accessRequests.push(req.method());
  });
  await page.addInitScript(() => localStorage.setItem('watchsesh:tester-pass', 'obsolete-fixture'));
  await page.goto('/?beta');
  await expect(page.locator('#hero-join')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const retiredCredential = await page.evaluate(() =>
    localStorage.getItem('watchsesh:tester-pass'),
  );
  expect(retiredCredential).toBeNull();
  await page.goto('/join#room=ABC234DEFG');
  await expect(page.locator('#member-name')).toBeVisible();
  await expect(page.locator('#join-fields')).toBeHidden();
  expect(accessRequests).toEqual([]);
});

test('the dashboard only manages rooms, even on an older host in maintenance', async ({ page }) => {
  const writes: string[] = [];
  let mode = 'private';
  let enabled = false;
  await page.route('**/api/admin/access', async (route) => {
    if (route.request().method() !== 'GET') {
      writes.push(route.request().method());
      return route.fulfill({ status: 409 });
    }
    await route.fulfill({
      json: { policy: { mode, callsEnabled: enabled }, callProviderReady: true },
    });
  });
  await page.goto('/owner');
  for (const [nextMode, callsEnabled] of [
    ['private', false],
    ['private', true],
    ['maintenance', true],
  ] as const) {
    mode = nextMode;
    enabled = callsEnabled;
    await page.getByLabel('Owner key').fill('x'.repeat(32));
    await page.getByRole('button', { name: 'Unlock' }).click();
    const tools = page.locator('#owner-tools');
    await expect(tools).toBeVisible();
    await expect(tools.locator('button')).toHaveCount(2);
    await expect(tools).not.toContainText(/calls?|voice|microphone|camera/i);
    const create = tools.getByRole('button', { name: 'Create a room' });
    if (mode === 'maintenance') {
      await expect(create).toBeDisabled();
      await expect(tools).toContainText('maintenance');
      await expect(tools.getByRole('button', { name: 'Lock owner settings' })).toBeFocused();
    } else await expect(create).toBeEnabled();
    await tools.getByRole('button', { name: 'Lock owner settings' }).click();
    await expect(page.getByLabel('Owner key')).toHaveValue('');
  }
  expect(writes).toEqual([]);
});

test('opening the host dashboard leaves the server policy and other hosts unchanged', async ({
  page,
  request,
}) => {
  const url = process.env['TEST_OTHER_URL'];
  const owner = process.env['TEST_OTHER_SERVICE_ADMIN_KEY'];
  test.skip(!url || !owner, 'Requires the second local server with synthetic provider bindings');
  const other = new URL(url!);
  if (!['localhost', '127.0.0.1'].includes(other.hostname) || other.origin === base.origin)
    throw new Error('Requires a separate isolated loopback provider fixture.');
  const capabilities = async (host: URL) =>
    (await (await request.get(new URL('/api/instance', host).href)).json()).calls;
  const setLegacyPolicy = async (enabled: boolean) => {
    const response = await request.post(new URL('/api/admin/access', other).href, {
      headers: { Authorization: 'Bearer ' + owner },
      data: { do: 'setCalls', enabled },
      maxRedirects: 0,
    });
    expect(response.ok()).toBe(true);
  };
  expect(await capabilities(other)).toBe(false);
  try {
    await setLegacyPolicy(true);
    expect(await capabilities(other)).toBe(true);
    await page.goto(new URL('/owner', other).href);
    await expect(page.locator('#owner-site')).toHaveText(other.host);
    await page.getByLabel('Owner key').fill(owner!);
    await page.getByRole('button', { name: 'Unlock' }).click();
    await expect(page.getByRole('button', { name: 'Create a room' })).toBeEnabled();
    await expect(page.locator('#owner-calls-toggle, #owner-legacy-calls')).toHaveCount(0);
    await page.getByRole('button', { name: 'Lock owner settings' }).click();
    expect(await capabilities(other)).toBe(true);
    expect(await capabilities(base)).toBe(false);
  } finally {
    await setLegacyPolicy(false);
  }
  expect(await capabilities(other)).toBe(false);
});

test('help covers the current room, chat and playback experience', async ({ page }) => {
  await page.goto('/errors');
  const lookup = page.getByRole('searchbox', { name: 'Error code' });
  const entries = page.locator('#errors-list');
  const empty = page.locator('#errors-empty');
  await expect(entries.locator('#N02')).toBeVisible();
  await expect(entries.locator('#J14')).toContainText('The host removed you');
  await expect(entries.locator('[data-code^="C"]')).toHaveCount(0);
  await expect(entries).not.toContainText(/voice|microphone|camera|\bcalls?\b/i);

  for (const input of ['c03', 'C12', 'C99']) {
    await lookup.fill(input);
    await expect(empty).toBeVisible();
    await expect(entries.locator('.error-entry:visible')).toHaveCount(0);
  }
  await page.goto('/errors#c03');
  await expect(lookup).toHaveValue('C03');
  await expect(empty).toBeVisible();
  await expect(page.locator('#errors')).not.toContainText(/older version|current extension/i);
  await page.goto('/errors#N02');
  await expect(empty).toBeHidden();
  await expect(entries.locator('#N02')).toBeVisible();
  await expect(entries.locator('.error-entry:visible')).toHaveCount(1);
  await lookup.fill('');
  await expect(entries.locator('#E04')).toBeVisible();
});

test('privacy covers current chat without retired support links or files', async ({
  page,
  request,
}) => {
  await page.goto('/privacy');
  const privacy = page.locator('#privacy');
  await expect(privacy).toContainText('Demo messages stay in this tab');
  await expect(privacy).toContainText('The host’s server can read it.');
  await expect(privacy).not.toContainText(
    /microphone|camera|voice|video calls?|joining a call|older extensions/i,
  );
  await expect(page.locator('a[href="/older-versions.txt"]')).toHaveCount(0);
  // This build serves the homepage for missing assets. The removed file must
  // behave exactly like an unknown path, never as a plain-text download.
  const removed = await request.get('/older-versions.txt');
  const missing = await request.get('/unknown-notice.txt');
  expect(removed.status()).toBe(missing.status());
  expect(removed.headers()['content-type']).toContain('text/html');
  expect(await removed.text()).toBe(await missing.text());
});

test('primary action text meets the contrast target in both themes', async ({ page }) => {
  await page.goto('/');
  await page.setViewportSize({ width: 768, height: 600 });
  const button = page.locator('.host-own');
  const contrast = () => contrastOf(button);
  for (const theme of ['light', 'dark']) {
    await page.evaluate((t) => {
      document.documentElement.dataset.theme = t;
    }, theme);
    await page.mouse.move(0, 0);
    await expect.poll(contrast).toBeGreaterThanOrEqual(4.5);
    await expect
      .poll(() => contrastOf(page.locator('.faq details[open] summary')))
      .toBeGreaterThanOrEqual(4.5);
    await button.hover();
    await expect.poll(contrast).toBeGreaterThanOrEqual(4.5);
    await button.focus();
    await expect(button).toBeFocused();
    await expect.poll(contrast).toBeGreaterThanOrEqual(4.5);
  }
});

test('the dashboard action fits landscape phones and small tablets', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => document.fonts.ready);
  for (const width of [720, 721, 740, 768, 820, 901]) {
    await page.setViewportSize({ width, height: 390 });
    await expect(page.locator('.site-header a[href="/owner"]')).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width + 1,
    );
  }
});

test('extension shortcuts review other sites and preserve the invitation before switching', async ({
  page,
}) => {
  const host = 'https://friend.example:8443';
  const visits: string[] = [];
  await page.route(host + '/**', async (route) => {
    visits.push(route.request().url());
    await route.fulfill({ contentType: 'text/html', body: 'Friend' });
  });
  for (const [path, field, link] of [
    ['/', '#hero-join-code', '#hero-extension'],
    ['/join', '#invite-code', '#get-video-setup'],
  ] as const) {
    await page.goto(path);
    await page.locator(field).fill(host + '/join#room=abc23-4defg');
    await page.locator(link).click();
    const modal = page.locator('#review-invite');
    await expect(modal).toBeVisible();
    await expect(modal.locator('#invite-host')).toHaveText('friend.example:8443');
    await modal.getByRole('button', { name: 'Stay here' }).click();
    await expect(modal).toBeHidden();
    expect(visits).toEqual([]);
    await expect(page).toHaveURL(base.origin + path);
  }
  await page.locator('#get-video-setup').click();
  await page.locator('#open-host-invite').click();
  await expect(page).toHaveURL(host + '/join#room=ABC234DEFG');
  expect(visits).toEqual([host + '/join']);
});

test('guest installation keeps only the validated local invite and stays separate from hosting', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base.origin });
  const code = 'ABC234DEFG';
  await page.goto('/');
  await expect(page.locator('#hero-invite-help')).toContainText('friend’s site');
  await page.locator('#hero-join-code').fill(code);
  await expect(page.locator('#hero-extension')).toHaveAttribute('href', '/install#room=' + code);
  await page.goto('/join');
  const guest = page.locator('#get-video-setup');
  await expect(guest).toBeVisible();
  await page.locator('#invite-code').fill(base.origin + '/join#room=' + code);
  await expect(guest).toHaveAttribute('href', '/install#room=' + code);
  await page.locator('#invite-code').fill('https://friend.example/join#room=' + code);
  await expect(guest).toHaveAttribute('href', '/install');
  await page.locator('#invite-code').clear();
  await expect(page.locator('.site-nav a[href="/install"]')).toHaveCount(1);
  await page.goto('/join#room=' + code);
  await expect(guest).toBeVisible();
  await expect(page.locator('.site-nav a[href^="/install"]')).toHaveAttribute(
    'href',
    '/install#room=' + code,
  );
  await expect(page.getByRole('link', { name: 'Host dashboard' })).toHaveCount(0);
  await guest.click();
  await expect(page).toHaveURL(base.origin + '/install#room=' + code);
  await expect(page.locator('#install-intro')).toContainText('No WatchSesh account needed');
  await expect(page.getByRole('link', { name: 'Host dashboard' })).toHaveCount(0);
  await expect(page.locator('#install-resume')).toBeHidden();
  await page.locator('#install-next-step').click();
  await page.locator('#copy-pair-link').click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    base.origin + '/install#room=' + code,
  );
  await page.reload();
  await page.locator('#return-invite').click();
  await expect(page).toHaveURL(base.origin + '/join#room=' + code);
  await expect(page.locator('#invite-code')).toHaveValue(code);
  await expect(page.locator('#member-name')).toBeVisible();
  await page.evaluate(() => navigator.clipboard.writeText(''));
});

test('host continuation is origin-only, survives a closed tab and requires a current pairing', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base.origin });
  await page.goto('/install?from=test#host');
  await expect(page.locator('#install-title')).toContainText('first room');
  await expect(page.locator('#install-chat')).toBeHidden();
  await page.locator('#copy-setup-link').click();
  const resume = await page.evaluate(() => navigator.clipboard.readText());
  expect(resume).toBe(base.origin + '/install#host');
  await page.evaluate(() => navigator.clipboard.writeText(''));
  await page.close();
  const current = await context.newPage();
  await current.goto(resume);
  await current.locator('#install-next-step').click();
  await current.locator('#check-host').click();
  await expect(current.locator('#install-status')).toContainText('No response yet');
  await expect(current.locator('#install-join-link')).toBeHidden();
  await current.evaluate(() => {
    window.addEventListener('message', (event) => {
      if (
        event.source !== window ||
        event.data?.source !== 'watchsesh:site' ||
        event.data.command.do !== 'status'
      )
        return;
      const inRoom = !!document.documentElement.dataset['activeRoom'];
      const status = {
        link: inRoom ? 'live' : 'off',
        version: 'test',
        code: inRoom ? 'ABC234DEFG' : null,
        name: null,
        notice: null,
      };
      const answer = document.documentElement.dataset['disconnected']
        ? { ok: false, code: 'E05' }
        : { ok: true, status };
      window.postMessage(
        { source: 'watchsesh:extension', id: event.data.id, answer },
        location.origin,
      );
    });
  });
  await current.evaluate(() => {
    document.documentElement.dataset['activeRoom'] = 'yes';
  });
  await current.locator('#check-host').click();
  await expect(current.locator('#install-status')).toContainText('Leave your current room');
  await expect(current.locator('#install-join-link')).toBeHidden();
  await current.evaluate(() => {
    delete document.documentElement.dataset['activeRoom'];
  });
  await current.locator('#check-host').click();
  const dashboard = current.getByRole('link', { name: 'Open Host dashboard' });
  await expect(dashboard).toHaveAttribute('href', '/owner#first-room');
  await current.evaluate(() => {
    document.documentElement.dataset['disconnected'] = 'yes';
  });
  await dashboard.click();
  await expect(current.locator('#install-connect')).toBeVisible();
  await expect(current).toHaveURL(resume);
  await current.evaluate(() => {
    delete document.documentElement.dataset['disconnected'];
  });
  await current.locator('#check-host').click();
  await current.goto('/install#room=ABC234DEFG');
  await expect(current.locator('#install-join-link')).toHaveAttribute(
    'href',
    /\/join#room=ABC234DEFG$/,
  );
  await expect(current.locator('#install-resume')).toBeHidden();
  await current.goto(resume);
  await dashboard.click();
  await expect(current).toHaveURL(base.origin + '/owner#first-room');
  await expect(current.locator('#first-room-help')).toBeVisible();
  if (!key) throw new Error('No local test owner');
  await current.locator('#owner-key').fill(key);
  await current.locator('#owner-key').press('Enter');
  await current.getByRole('button', { name: 'Create first room' }).click();
  await expect(current.locator('#video-url')).toBeVisible();
  await current.close();
});

test('phone host and guest setup offer truthful instructions and a safe manual copy', async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'userAgent', { value: 'iPhone Mobile Safari/604.1' });
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: () => Promise.reject(new Error('Denied')) },
    });
  });
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/install?ignore=something#host');
  await expect(page.locator('#install-intro')).toContainText('on a computer');
  await expect(page.locator('#install-guide')).toBeHidden();
  await expect(page.locator('#install-chat')).toBeHidden();
  await page.locator('#copy-setup-link').click();
  await expect(page.locator('#manual-setup-link')).toHaveValue(base.origin + '/install#host');
  await page.goto('/install#room=ABC234DEFG');
  await expect(page.locator('#manual-setup-link')).toBeHidden();
  await expect(page.locator('#return-invite')).toBeVisible();
  await page.locator('#copy-setup-link').click();
  await expect(page.locator('#manual-setup-link')).toHaveValue(
    base.origin + '/install#room=ABC234DEFG',
  );
  for (const width of [320, 390, 430, 540, 720]) {
    await page.setViewportSize({ width, height: 740 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
      true,
    );
  }
});

test('unsupported desktop browsers see minimum versions before downloading', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'userAgent', { value: 'Firefox/100.0' });
  });
  await page.goto('/install');
  await expect(page.locator('#tab-firefox')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#browser-hint')).toContainText('Firefox 128+');
});

test('desktop setup waits for a paired extension before offering synchronized playback', async ({
  page,
}) => {
  await page.goto('/install#room=ABC234DEFG');
  const guide = page.locator('#install-guide');
  const join = guide.getByRole('button', { name: 'Join', exact: true });
  await expect(join).toBeDisabled();
  await page.locator('#install-next-step').click();
  await expect(guide.getByRole('heading', { name: 'Connect to your host' })).toBeVisible();
  await expect(guide.locator('.setup-address')).toContainText(base.host);
  await page.getByRole('button', { name: 'Check connection' }).click();
  await expect(page.locator('#install-status')).toContainText('No response yet');
  await expect(join).toBeDisabled();

  // Only an isolated status responder. The website must never initiate pairing or joining.
  await page.evaluate(() => {
    const commands: string[] = [];
    window.addEventListener('message', (event) => {
      if (event.source !== window || event.data?.source !== 'watchsesh:site') return;
      commands.push(event.data.command.do);
      document.documentElement.dataset['setupCommands'] = commands.join(' ');
      const status = { link: 'off', version: 'test', code: null, name: null, notice: null };
      window.postMessage(
        { source: 'watchsesh:extension', id: event.data.id, answer: { ok: true, status } },
        location.origin,
      );
    });
    document.documentElement.setAttribute('data-watchsesh-extension', '');
  });
  await expect(guide.getByRole('heading', { name: 'You’re all set!' })).toBeVisible();
  await expect(guide.getByRole('link', { name: 'Return to my room' })).toHaveAttribute(
    'href',
    /\/join#room=ABC234DEFG$/,
  );
  await expect(page.locator('#install-next-step')).toBeHidden();
  await expect(page.locator('html')).toHaveAttribute('data-setup-commands', 'status');
});

test('mobile setup keeps the invitation and the chosen step through resizing', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'userAgent', { value: 'Mobile Safari/604.1' });
  });
  await page.setViewportSize({ width: 382, height: 580 });
  await page.goto('/install#room=ABC234DEFG');
  await expect(page.locator('#install-guide')).toBeHidden();
  await page.getByRole('button', { name: 'Show desktop instructions' }).click();
  await page.getByRole('tab', { name: 'Safari' }).click();
  await expect(page.locator('#panel-safari .setup-download')).toContainText('Mac only');
  const connect = page.getByRole('button', { name: 'Connect', exact: true });
  await connect.click();
  for (const width of [320, 382, 385, 594, 669, 768, 951]) {
    await page.setViewportSize({ width, height: 580 });
    await expect(connect).toHaveAttribute('aria-current', 'step');
    await expect(page.getByRole('link', { name: 'Return to my room' })).toHaveAttribute(
      'href',
      /\/join#room=ABC234DEFG$/,
    );
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width + 1,
    );
  }
  await page.reload();
  await expect(page.locator('#install-guide')).toBeHidden();
});

test('host-only lobby controls follow the paired video tab and handle a change of host', async ({
  page,
}) => {
  // Exercise role changes in an existing room. Owner authentication and
  // room creation have independent end-to-end tests on the local Worker.
  const room = openRoom(
    'ABC234DEFG',
    {
      service: 'youtube',
      mediaId: 'aqz-KE-bpKQ',
      title: 'Film',
      playing: false,
      pos: 0,
      control: 'host',
    },
    0,
  );
  const joined = step(room, { kind: 'join', id: 'host', name: 'Alex', key: 'host' }, 0);
  const active = step(joined, { kind: 'join', id: 'guest', name: 'Viewer', key: 'guest' }, 0);
  await page.routeWebSocket('**/*', (socket) => {
    socket.onMessage((message) => {
      // Coming back to the page checks the connection.
      if (message === KEEPALIVE.ping) return socket.send(KEEPALIVE.pong);
      const { id, op } = JSON.parse(String(message));
      if (op === 'watch')
        socket.send(JSON.stringify({ re: id, ok: true, value: viewOf(active, 2, 0) }));
    });
  });
  await page.goto('/join#room=' + room.code);
  await page.locator('#member-name').fill('Viewer');
  // The extension can report the old host until its next status refresh.
  await page.evaluate(() => {
    const data = document.documentElement.dataset;
    data['role'] = 'guest';
    window.addEventListener('message', (event) => {
      if (event.source !== window || event.data?.source !== 'watchsesh:site') return;
      if (document.body.dataset['view'] !== 'room') return;
      const { command, id } = event.data;
      const code = new URLSearchParams(location.hash.slice(1)).get('room');
      const role = data['role'];
      const status = {
        code: role === 'elsewhere' ? 'ABC234DEFH' : code,
        version: 'test',
        link: role === 'elsewhere' || role === 'reconnecting' ? 'reconnecting' : 'live',
        roomControls: true,
        ...(role !== 'legacy' && { isHost: role === 'host' }),
        ...(role === 'free' && { code: null, link: 'off' }),
      };
      if (command.do === 'remote') data['role'] = 'guest';
      const answer = command.do === 'remote' ? { ok: false, code: 'J12' } : { ok: true, status };
      window.postMessage({ source: 'watchsesh:extension', id, answer }, location.origin);
    });
  });
  await page.locator('#submit-room').click();
  await expect(page.locator('#room')).toBeVisible({ timeout: 15000 });
  await expect(page.locator('#controls-hint')).toContainText('Only the host');
  const toggle = page.locator('[data-control="toggle"]');
  for (const control of ['back', 'toggle', 'forward'])
    await expect(page.locator(`[data-control="${control}"]`)).toBeDisabled();
  await expect(page.locator('#leave')).toBeEnabled();
  const refresh = (role: string) =>
    page.evaluate((value) => {
      document.documentElement.dataset['role'] = value;
      document.dispatchEvent(new Event('visibilitychange'));
    }, role);
  await refresh('host');
  await expect(toggle).toBeEnabled();
  await toggle.click();
  await expect(page.locator('#notice')).toHaveAttribute('data-support-code', 'J12');
  await expect(toggle).toBeDisabled();
  // Older paired extensions still support room-scoped commands.
  await refresh('legacy');
  await expect(toggle).toBeEnabled();
  await expect(page.locator('#playback-status')).toContainText('your video tab');
  await refresh('reconnecting');
  await expect(page.locator('#extension-heading')).toContainText('Reconnecting your YouTube tab');
  await expect(page.locator('#playback-status')).not.toContainText('your video tab');
  await refresh('elsewhere');
  await expect(page.locator('#extension-heading')).toContainText('in another room');
  await expect(page.locator('#extension-detail')).toContainText('leave the other room');
  await expect(page.locator('#connect-video')).toBeHidden();
  await refresh('free');
  await expect(page.locator('#connect-video')).toBeVisible();
  await expect(page.locator('#connect-video')).toBeEnabled();
  await expect(page.locator('#connect-video')).toContainText('Open YouTube & connect');
});

async function leaveVideo(
  page: Page,
  scenario: 'pending' | 'pending-timeout' | 'pending-error' | 'connected' | 'timed-out',
): Promise<void> {
  const loseReply = scenario === 'pending-timeout' || scenario === 'timed-out';
  const settled = scenario === 'connected' || scenario === 'timed-out';
  const code = 'ABC234DEFG';
  const room = openRoom(
    code,
    {
      service: 'youtube',
      mediaId: 'aqz-KE-bpKQ',
      title: 'Film',
      playing: false,
      pos: 0,
      control: 'everyone',
    },
    0,
  );
  await page.routeWebSocket('**/*', (socket) => {
    socket.onMessage((message) => {
      if (message === KEEPALIVE.ping) return socket.send(KEEPALIVE.pong);
      const { id, op } = JSON.parse(String(message));
      if (op === 'watch')
        socket.send(JSON.stringify({ re: id, ok: true, value: viewOf(room, 1, 0) }));
    });
  });
  if (loseReply) await page.clock.install();
  await page.goto('/join#room=' + code);
  await page.locator('#member-name').fill('Viewer');
  const behavior = { loseReply, settled, bridgeError: scenario === 'pending-error' };
  await page.evaluate((mode) => {
    const root = document.documentElement;
    let seat: string | null = null;
    let delayedStatus: (() => void) | undefined;
    window.addEventListener('message', async (event) => {
      if (event.source !== window || event.data?.source !== 'watchsesh:site') return;
      if (document.body.dataset['view'] !== 'room') return;
      const { command, id } = event.data;
      const bridgeError = () =>
        window.postMessage(
          { source: 'watchsesh:extension', id, answer: { ok: false, code: 'E04' } },
          location.origin,
        );
      if (command.do === 'join') {
        root.dataset['joiningVideo'] = command.tab;
        if (!mode.loseReply && !mode.settled) {
          await new Promise<void>((resolve) => {
            window.addEventListener('fixture:finish-join', () => resolve(), { once: true });
          });
        }
        seat = command.code;
        if (mode.loseReply) return;
        if (mode.bridgeError) return bridgeError();
      } else if (command.do === 'leave' && command.code === seat) {
        root.dataset['leftVideo'] = command.code;
        seat = null;
      } else if (command.do === 'status' && !seat && (mode.settled || mode.bridgeError)) {
        root.setAttribute('data-watchsesh-extension', '');
      } else if (command.do === 'status' && seat && (mode.loseReply || mode.settled)) {
        if (mode.settled) bridgeError();
        return;
      }
      const status = {
        code: seat,
        version: 'test',
        link: seat ? 'live' : 'off',
        roomControls: true,
        name: null,
        notice: null,
      };
      const reply = () =>
        window.postMessage(
          { source: 'watchsesh:extension', id, answer: { ok: true, status } },
          location.origin,
        );
      if (command.do === 'status' && root.dataset['delayStatus'] === 'next') {
        root.dataset['delayStatus'] = 'waiting';
        delayedStatus = () => {
          window.addEventListener('message', function delivered(message) {
            if (message.data?.source !== 'watchsesh:extension' || message.data.id !== id) return;
            window.removeEventListener('message', delivered);
            root.dataset['delayStatus'] = 'delivered';
          });
          reply();
        };
        return;
      }
      reply();
      if (command.do === 'join') delayedStatus?.();
    });
  }, behavior);

  await page.locator('#submit-room').click();
  const connection = page.locator('#connect-panel');
  await expect(connection).toHaveAttribute('data-state', 'found', { timeout: 15000 });
  if (scenario === 'connected') {
    // A probe started before the join can answer just after it.
    await page.evaluate(() => {
      document.documentElement.dataset['delayStatus'] = 'next';
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await expect(page.locator('html')).toHaveAttribute('data-delay-status', 'waiting');
  }
  await page.locator('#connect-video').click();
  await expect(page.locator('html')).toHaveAttribute('data-joining-video', 'new');
  if (scenario === 'connected') {
    await expect(page.locator('html')).toHaveAttribute('data-delay-status', 'delivered');
    await expect(connection).toHaveAttribute('data-state', 'connected');
  }
  if (scenario === 'timed-out') {
    await page.clock.fastForward(15000);
    await expect(page.locator('#notice')).toHaveAttribute('data-support-code', 'E05');
  }
  if (loseReply || settled) {
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect(connection).toHaveAttribute('data-state', 'missing');
    await expect(page.locator('[data-control]:disabled')).toHaveCount(3);
  }
  const leave = page.locator('#leave');
  await leave.click();
  if (!settled) {
    await expect(leave).toHaveText('Leaving…');
    if (loseReply) await page.clock.fastForward(15000);
    else await page.evaluate(() => window.dispatchEvent(new Event('fixture:finish-join')));
  }
  await expect(page.locator('html')).toHaveAttribute('data-left-video', code);
  await expect(page.locator('#room')).toBeHidden();
}

test('leaving a lobby also leaves a video that is still joining', ({ page }) => {
  return leaveVideo(page, 'pending');
});

test('leaving cleans up a lost video join reply after extension status is lost', ({ page }) => {
  return leaveVideo(page, 'pending-timeout');
});

test('leaving during a join releases the seat if the extension bridge loses its reply', ({
  page,
}) => {
  return leaveVideo(page, 'pending-error');
});

test('leaving after a failed status check releases a connected video seat', ({ page }) => {
  return leaveVideo(page, 'connected');
});

test('leaving after the video join already timed out still releases the seat', ({ page }) => {
  return leaveVideo(page, 'timed-out');
});

test('a wide mobile invite leads to chat and keeps playback on desktop', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'platform', { value: 'MacIntel' });
    Object.defineProperty(navigator, 'maxTouchPoints', { value: 5 });
  });
  const room = openRoom(
    'ABC234DEFG',
    {
      service: 'youtube',
      mediaId: 'aqz-KE-bpKQ',
      title: 'Film',
      playing: true,
      pos: 80,
      control: 'everyone',
    },
    0,
  );
  const active = step(room, { kind: 'join', id: 'host', name: 'Alex', key: 'host' }, 0);
  await page.routeWebSocket('**/*', (socket) => {
    socket.onMessage((message) => {
      const { id, op } = JSON.parse(String(message));
      if (op === 'watch')
        socket.send(JSON.stringify({ re: id, ok: true, value: viewOf(active, 1, 0) }));
    });
  });
  await page.setViewportSize({ width: 951, height: 580 });
  await page.goto('/join#room=' + room.code);
  await expect(page.locator('#setup-lede')).toContainText('chat here');
  await page.locator('#member-name').fill('Guest');
  await page.locator('#submit-room').click();
  await expect(page.locator('#chat-input')).toBeVisible();
  await expect(page.locator('#playback-status')).toHaveText('YouTube');
  await expect(page.locator('#connect-video')).toContainText('Desktop setup');
  await expect(page.locator('[data-control]:disabled')).toHaveCount(3);
  await page.setViewportSize({ width: 390, height: 680 });
  await page.locator('#tab-chat').click();
  await expect(page.locator('#chat-input')).toBeInViewport({ ratio: 1 });
  await page.locator('#leave').click();
  await expect(page.locator('#room')).toBeHidden();
});

test('room chat keeps names readable in both themes and long ones inside its column', async ({
  page,
}) => {
  const name = 'W'.repeat(64);
  const video = { service: 'youtube', mediaId: 'aqz-KE-bpKQ', title: 'Film' } as const;
  let room = openRoom('ABC234DEFG', { ...video, playing: true, pos: 0, control: 'everyone' }, 0);
  room = step(room, { kind: 'join', id: 'long', name, key: 'long' }, 0);
  await page.routeWebSocket('**/*', (socket) => {
    socket.onMessage((message) => {
      const { id, op } = JSON.parse(String(message));
      if (op !== 'watch') return;
      socket.send(JSON.stringify({ re: id, ok: true, value: viewOf(room, 1, 0) }));
      const line = { id: 'one', from: 'long', name, text: 'Ready when you are', at: Date.now() };
      socket.send(JSON.stringify({ ev: 'chat', line }));
    });
  });
  await page.goto('/join#room=' + room.code);
  await page.locator('#member-name').fill('Guest');
  await page.locator('#submit-room').click();
  const message = page.locator('.message');
  await expect(message).toContainText('Ready when you are');
  expect((await page.locator('#chat-panel').boundingBox())!.width).toBeLessThanOrEqual(380);
  // The time stays on one line beside the name.
  expect((await message.locator('time').boundingBox())!.height).toBeLessThan(28);
  for (const theme of ['light', 'dark']) {
    await page.evaluate((t) => {
      document.documentElement.dataset.theme = t;
    }, theme);
    for (const text of ['.message-meta strong', '.avatar'])
      await expect.poll(() => contrastOf(message.locator(text))).toBeGreaterThanOrEqual(4.5);
  }
});

test('the lobby distinguishes automatic restarts from play presses', async ({ page }) => {
  const code = 'ABC234DEFG';
  let room = openRoom(
    code,
    {
      service: 'youtube',
      mediaId: 'aqz-KE-bpKQ',
      title: 'Film',
      playing: true,
      pos: 40,
      control: 'everyone',
    },
    0,
  );
  for (const id of ['Alex', 'Sam', 'Jo'])
    room = step(room, { kind: 'join', id, name: id, key: id }, 0);
  room = step(room, { kind: 'lost', id: 'Jo' }, 100);
  const at = 100 + DROP_OUT_AFTER;
  room = step(room, { kind: 'tick' }, at);
  let publish!: (view: RoomView) => void;
  await page.routeWebSocket('**/*', (socket) => {
    publish = (view) => socket.send(JSON.stringify({ ev: 'room', room: view }));
    socket.onMessage((message) => {
      const { id, op } = JSON.parse(String(message));
      if (op === 'watch')
        socket.send(JSON.stringify({ re: id, ok: true, value: viewOf(room, 1, at) }));
    });
  });
  await page.goto('/join#room=' + code);
  await page.locator('#member-name').fill('Guest');
  await page.locator('#submit-room').click();
  await expect(page.locator('#playback-label')).toHaveText('Playing');
  room = step(room, { kind: 'wait', id: 'Sam', wait: 'ad' }, at + 1);
  publish(viewOf(room, 2, at + 1));
  const status = page.locator('#playback-status');
  await expect(status).toHaveText('Waiting for Sam’s ad to end.');
  room = step(room, { kind: 'wait', id: 'Sam', wait: null }, at + 2);
  publish(viewOf(room, 3, at + 2));
  await expect(page.locator('#messages')).toContainText('Playback resumed');
  await expect(page.locator('#messages')).not.toContainText('Sam pressed play');
  await expect(status).toHaveText('YouTube');
});
