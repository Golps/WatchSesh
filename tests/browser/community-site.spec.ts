import { expect, test } from '@playwright/test';

const base = new URL(process.env['TEST_URL'] ?? 'http://127.0.0.1:8788');
const key = process.env['TEST_SERVICE_ADMIN_KEY'];
if (!['127.0.0.1', 'localhost'].includes(base.hostname))
  throw new Error('Community browser checks require an isolated loopback server.');
// The hosted test runner also discovers this file. Its controls and deployed
// build are a different edition. Never issue a credential on a hosted server.
test.beforeEach(async ({ request, page }) => {
  test.skip(process.env['TEST_COMMUNITY'] !== '1', 'Use the isolated community runner');
  const response = await request.get('/api/instance');
  const descriptor = response.ok() ? await response.json().catch(() => null) : null;
  expect(descriptor?.edition).toBe('community');
  await page.emulateMedia({ reducedMotion: 'reduce' });
});
// One-time pass fields must never end up in a report when an assertion fails.
test.use({ screenshot: 'off', trace: 'off', video: 'off' });

for (const width of [390, 1280]) {
  test(
    'self-host and installation guidance preserves the invitation at ' + width + 'px',
    async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await page.goto('/');
      await page.locator('.host-own').click();
      await expect(page.getByRole('heading', { name: 'Host your own.' })).toBeVisible();
      await expect(page.locator('#host-local summary')).toBeVisible();
      const deploy = page.getByRole('link', { name: 'Deploy to Cloudflare' });
      if (await deploy.count())
        await expect(deploy).toHaveAttribute(
          'href',
          /^https:\/\/deploy\.workers\.cloudflare\.com\/\?url=https%3A%2F%2F/,
        );
      await page.goto('/install#room=ABC234DEFG');
      for (const name of ['Chrome', 'Firefox', 'Safari']) {
        await page.getByRole('tab', { name }).click();
        const panel = page.getByRole('tabpanel', { name });
        await expect(
          panel.getByRole('link', { name: 'Download the ' + name + ' build' }),
        ).toBeVisible();
        await expect(panel.locator('[data-pair-step]')).toContainText('toolbar');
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

test('public community pages browse locally and protected actions check the host', async ({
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
  await page.getByRole('link', { name: 'Download the Chrome build', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  expect(requests).toContain('/api/access');
});

test('an owner can issue and revoke access, and members can create a room and chat', async ({
  page,
  browser,
  request,
}) => {
  if (!key) throw new Error('Run the community test server with --browser.');
  const issuedLabel = 'Room member ' + crypto.randomUUID().slice(0, 8);
  const guest = await browser.newContext({ baseURL: base.href, reducedMotion: 'reduce' });
  await page.goto('/owner');
  await page.getByLabel('Owner key').fill(key);
  await page.getByRole('button', { name: 'Unlock' }).click();
  await page.getByLabel('Member name').fill(issuedLabel);
  await page.getByRole('button', { name: 'Create pass' }).click();
  const field = page.getByLabel('New access pass');
  await expect(field).toBeVisible();
  const pass = await field.inputValue();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  const saved = await page.evaluate(() => Object.values(localStorage).join('|'));
  expect(saved.includes(key) || saved.includes(pass)).toBe(false);
  await page.getByRole('button', { name: 'Lock owner settings' }).click();
  await expect(page.getByLabel('Owner key')).toHaveValue('');
  try {
    await page.goto('/?access');
    await page.getByLabel('Access pass', { exact: true }).fill(pass);
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await page.locator('.hero-actions button[data-action="start"]').click();
    await page.locator('#member-name').fill('Host');
    await page.locator('#video-url').fill('https://www.youtube.com/watch?v=aqz-KE-bpKQ');
    await page.locator('#submit-room').click();
    await expect(page.locator('#room')).toBeVisible({ timeout: 15000 });
    const friend = await guest.newPage();
    await friend.goto(page.url());
    await friend.locator('#member-name').fill('Guest');
    await friend.locator('#submit-room').click();
    await friend.getByLabel('Access pass', { exact: true }).fill(pass);
    await friend.getByRole('button', { name: 'Continue', exact: true }).click();
    await expect(friend.locator('#room')).toBeVisible({ timeout: 15000 });
    await friend.locator('#chat-input').fill('Ready to watch');
    await friend.locator('#chat-input').press('Enter');
    await expect(page.locator('#messages')).toContainText('Ready to watch');
    await page.goto('/owner');
    await page.getByLabel('Owner key').fill(key);
    await page.getByRole('button', { name: 'Unlock' }).click();
    page.once('dialog', (d) => d.accept());
    const revoke = page.getByRole('button', { name: 'Revoke access for ' + issuedLabel });
    await revoke.click();
    await expect(revoke).toHaveCount(0);
    const revoked = await request.post('/api/access', { data: { pass }, maxRedirects: 0 });
    expect((await revoked.json()).allowed).toBe(false);
  } finally {
    await guest.close();
  }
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
      json: { policy: { mode, callsEnabled: enabled }, callProviderReady: ready, testers: [] },
    });
  });
  async function unlock() {
    await page.goto('/owner');
    await page.getByLabel('Owner key').fill('synthetic browser fixture');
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
