import { expect, test } from '@playwright/test';
import { DROP_OUT_AFTER, openRoom, step, viewOf } from '../../packages/shared/src/room';
import type { RoomView } from '../../packages/shared/src/wire';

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

for (const width of [390, 1280]) {
  test(
    'self-host and installation guidance preserves the invitation at ' + width + 'px',
    async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await page.goto('/');
      await page.locator('.host-own').click();
      await expect(page.getByRole('heading', { name: 'Host your own.' })).toBeVisible();
      await expect(page.locator('.host-welcome .lede')).toHaveText(
        'Only the host needs a Cloudflare account. Guests join with your link.',
      );
      await expect(page.getByRole('button', { name: 'Copy AI setup prompt' })).toBeVisible();
      await expect(page.locator('#host')).toContainText('coding agent');
      await expect(page.locator('.host-steps li')).toHaveCount(3);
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
      for (const name of ['Chrome', 'Firefox', 'Safari']) {
        await page.getByRole('tab', { name }).click();
        const panel = page.getByRole('tabpanel', { name });
        await expect(panel.getByRole('link', { name: 'Download ' + name + ' ZIP' })).toBeVisible();
        await panel.locator('details').evaluate((details) => {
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

test('hosts can preview and copy the exact setup by keyboard without moving the illustration', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base.origin });
  await page.goto('/host?from=private-test#room=ABC234DEFG');
  await page.evaluate(() => document.fonts.ready);
  const copy = page.getByRole('button', { name: 'Copy AI setup prompt' });
  const read = page.getByRole('link', { name: 'Read the prompt' });
  const dialog = page.getByRole('dialog', { name: 'AI setup prompt' });
  const prompt = page.locator('#host-prompt');
  const approvalStep = page
    .getByRole('list', { name: 'How setup works' })
    .getByRole('listitem')
    .first();
  await expect(approvalStep).toContainText('workers.dev address');
  await expect(approvalStep).toContainText('Workers & Pages');
  const content = await prompt.inputValue();
  expect(content).toContain('https://dash.cloudflare.com/?to=/:account/workers-and-pages');
  expect(content).toContain('Never register or change an account address for me');
  expect(content).toContain('repeat all read-only checks on the same account');
  expect(content).toContain('6e3a93e89e79b2ef852507357cc8099228331a06');
  expect(content).not.toMatch(/private-test|ABC234DEFG|127\.0\.0\.1|localhost|github|gitlab/i);
  for (const [width, height] of [
    [320, 740],
    [390, 844],
    [430, 932],
    [540, 720],
    [720, 540],
    [860, 820],
    [1280, 844],
  ]) {
    await page.setViewportSize({ width, height });
    const art = page.locator('.host-art');
    const before = await art.boundingBox();
    expect(before?.width).toBeGreaterThan(0);
    await expect(copy).toBeInViewport();
    await copy.focus();
    await page.keyboard.press('Tab');
    await expect(read).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(dialog).toBeVisible();
    await expect(page.locator('#host-prompt-title')).toBeFocused();
    expect(await art.boundingBox()).toEqual(before);
    expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await dialog.getByRole('button', { name: 'Copy prompt' }).press('Enter');
    await expect(dialog.getByRole('status')).toContainText('Prompt copied');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(content);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(read).toBeFocused();
    await page.evaluate(() => navigator.clipboard.writeText(''));
    await copy.press('Enter');
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(content);
    expect(await art.boundingBox()).toEqual(before);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width + 1,
    );
  }
});

test('clipboard denial opens a selected, read-only fallback and keeps the return focus', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto('/host');
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        async writeText() {
          throw new Error('Denied');
        },
      },
    });
  });
  const copy = page.getByRole('button', { name: 'Copy AI setup prompt' });
  const prompt = page.locator('#host-prompt');
  await copy.press('Enter');
  await expect(prompt).toBeFocused();
  await expect(prompt).toHaveJSProperty('readOnly', true);
  await expect(prompt).toHaveJSProperty('selectionStart', 0);
  await expect(prompt).toHaveJSProperty('selectionEnd', (await prompt.inputValue()).length);
  const dialog = page.getByRole('dialog', { name: 'AI setup prompt' });
  await expect(dialog.getByRole('status')).toContainText('Copy the selected text');
  await dialog.getByRole('button', { name: 'Close' }).press('Enter');
  await expect(dialog).toBeHidden();
  await expect(copy).toBeFocused();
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
    await expect(host.locator('#copy-host-prompt')).toBeHidden();
    await host.getByRole('link', { name: 'Read the prompt' }).press('Enter');
    const prompt = host.getByRole('textbox', { name: 'AI setup prompt' });
    await expect(prompt).toBeInViewport();
    await expect(prompt).toHaveValue(/SERVICE_ADMIN_KEY/);
    await expect(host.getByRole('link', { name: 'free allowance' })).toBeVisible();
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
    await friend.locator('#leave').click();
    await expect(friend.locator('#chat-input')).toHaveValue('');
    await expect(friend.locator('#messages')).toBeEmpty();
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
    await password.press('Enter');
    await expect(friend.locator('#chat-input')).toBeVisible();
    await expect(friend.locator('html')).toHaveAttribute('data-joins', '1');
    await friend.locator('#chat-input').fill('Here for chat');
    await friend.locator('#chat-input').press('Enter');
    await expect(page.locator('#messages')).toContainText('Here for chat');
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

test('owners see the current provider and calling policy before changing it', async ({ page }) => {
  // Exercise every owner UI state without requiring a paid provider or credentials.
  let ready = false;
  let mode = 'private';
  let enabled = false;
  const changes: unknown[] = [];
  let conflict = false;
  await page.route('**/api/admin/access', async (route) => {
    if (route.request().method() === 'POST') {
      const command = route.request().postDataJSON();
      changes.push(command);
      if (conflict) {
        mode = 'maintenance';
        return route.fulfill({ status: 409 });
      }
      enabled = command.enabled;
    }
    await route.fulfill({
      json: { policy: { mode, callsEnabled: enabled }, callProviderReady: ready },
    });
  });
  async function unlock() {
    await page.goto('/owner');
    await page.getByLabel('Owner key').fill('x'.repeat(32));
    await page.getByRole('button', { name: 'Unlock' }).click();
    await expect(page.locator('#owner-tools')).toBeVisible();
  }
  await unlock();
  await expect(page.locator('#owner-calls-help')).toContainText('configure Cloudflare Realtime');
  const toggle = page.locator('#owner-calls-toggle');
  await expect(toggle).toBeHidden();
  ready = true;
  await unlock();
  await expect(toggle).toHaveText('Enable calls');
  await toggle.click();
  await expect(toggle).toHaveText('Disable calls');
  await toggle.click();
  await expect(toggle).toHaveText('Enable calls');
  expect(changes).toEqual([
    { do: 'setCalls', enabled: true },
    { do: 'setCalls', enabled: false },
  ]);
  conflict = true;
  await toggle.click();
  await expect(toggle).toBeDisabled();
  await expect(page.locator('#owner-calls-help')).toContainText('maintenance');
  await expect(page.locator('#owner-status')).toContainText('Settings changed');
});

test('an owner toggle updates the calling capability of its own server', async ({
  page,
  request,
}) => {
  const url = process.env['TEST_OTHER_URL'];
  const owner = process.env['TEST_OTHER_SERVICE_ADMIN_KEY'];
  test.skip(!url || !owner, 'Requires the second local server with synthetic provider bindings');
  const other = new URL(url!);
  if (!['localhost', '127.0.0.1'].includes(other.hostname) || other.origin === base.origin)
    throw new Error('Requires a separate isolated loopback provider fixture.');
  await page.goto(new URL('/owner', other).href);
  await expect(page.locator('#owner-site')).toHaveText(other.host);
  await page.getByLabel('Owner key').fill(owner!);
  await page.getByRole('button', { name: 'Unlock' }).click();
  const toggle = page.locator('#owner-calls-toggle');
  await expect(toggle).toHaveText('Enable calls');
  await toggle.click();
  await expect(toggle).toHaveText('Disable calls');
  const capabilities = async (host: URL) =>
    (await (await request.get(new URL('/api/instance', host).href)).json()).calls;
  expect(await capabilities(other)).toBe(true);
  expect(await capabilities(base)).toBe(false);
  await toggle.click();
  await expect(toggle).toHaveText('Enable calls');
  expect(await capabilities(other)).toBe(false);
});

test('primary action text meets the contrast target in both themes', async ({ page }) => {
  await page.goto('/');
  const button = page.locator('.host-own');
  const contrast = () =>
    button.evaluate((el) => {
      const style = getComputedStyle(el);
      const values = [style.color, style.backgroundColor].map((rgb) => {
        const linear = Array.from(rgb.matchAll(/\d+(?:\.\d+)?/g), ([value]) => {
          const s = Number(value) / 255;
          return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
        });
        return linear[0]! * 0.2126 + linear[1]! * 0.7152 + linear[2]! * 0.0722;
      });
      return (Math.max(...values) + 0.05) / (Math.min(...values) + 0.05);
    });
  for (const theme of ['light', 'dark']) {
    await page.evaluate((t) => {
      document.documentElement.dataset.theme = t;
    }, theme);
    await page.mouse.move(0, 0);
    await expect.poll(contrast).toBeGreaterThanOrEqual(4.5);
    await button.hover();
    await expect.poll(contrast).toBeGreaterThanOrEqual(4.5);
    await button.focus();
    await expect(button).toBeFocused();
    await expect.poll(contrast).toBeGreaterThanOrEqual(4.5);
  }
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
  await expect(page.getByRole('tab', { name: 'Safari' })).toBeVisible();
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
      const status = {
        code,
        version: 'test',
        link: 'live',
        roomControls: true,
        ...(data['role'] !== 'legacy' && { isHost: data['role'] === 'host' }),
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
  await expect(status).toHaveText('Watch in your video tab.');
});
