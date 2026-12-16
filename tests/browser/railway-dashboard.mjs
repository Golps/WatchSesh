import { expect } from '@playwright/test';

// The harness maps this generated hostname to its local HTTPS server. No real
// Railway account, workspace access, remote room, or payment data is involved.
export async function railwayDashboard(browser, pop, origin, owner) {
  const popup = await pop();
  await popup.getByRole('button', { name: /Change host/ }).click();
  const target = origin + '/owner#first-room';
  await popup.getByLabel('Host or invite link').fill(target);
  const opened = browser.waitForEvent('page', { timeout: 15000 });
  await popup.getByRole('button', { name: 'Connect to host' }).click();
  const page = await opened;
  await page.waitForURL(target, { timeout: 15000 });
  const marker = page.locator('html');
  const paired = () => expect(marker).toHaveAttribute('data-watchsesh-extension', '');
  const usage = page.getByRole('link', { name: 'Check Railway usage' });
  await paired();
  await expect(usage).toHaveCount(0);
  const admin = origin + '/api/admin/access';
  await page.route(admin, fail(429));
  const unlock = async () => {
    await page.getByLabel('Owner key').fill(owner);
    await page.getByRole('button', { name: 'Unlock' }).click();
  };
  await unlock();
  await expect(page.locator('#owner-status')).toContainText('Couldn’t complete');
  await expect(usage).toHaveCount(0);
  await page.unroute(admin);
  await page.route(admin, fail(503));
  await unlock();
  await expect(usage).toBeVisible({ timeout: 10000 });
  await expect(usage).toHaveAttribute('href', 'https://railway.com/workspace/usage');
  await expect(usage).toHaveAttribute('rel', 'noopener noreferrer');
  await page.unroute(admin);
  await page.route(admin, fail(401));
  await unlock();
  await expect(page.locator('#owner-status')).toContainText('owner key');
  await expect(usage).toHaveCount(0);
  await page.unroute(admin);
  await page.route(admin, (route) => route.abort());
  await unlock();
  await expect(usage).toBeVisible();
  await page.unroute(admin);
  await unlock();
  await expect(usage).toHaveCount(0);
  await page.locator('#owner-create').click();
  await page.locator('#member-name').fill('Host');
  await page.locator('#video-url').fill('https://www.youtube.com/watch?v=aqz-KE-bpKQ');
  let creates = 0;
  await page.route(admin, async (route) => {
    expect(route.request().method()).toBe('POST');
    creates++;
    return fail(502)(route);
  });
  await page.locator('#submit-room').click();
  await expect(usage).toBeVisible();
  await expect(page.locator('#member-name')).toHaveValue('Host');
  expect(creates).toBe(1);
  await page.unroute(admin);
  // A subsequent rate limit must not inherit the preceding gateway failure.
  await page.route(admin, fail(429));
  await page.locator('#submit-room').click();
  await expect(page.locator('#form-error')).toContainText('Couldn’t complete');
  await expect(usage).toHaveCount(0);
  await page.unroute(admin);
  // The dashboard can switch back to /owner without reloading. A fragment-only
  // navigation would keep the old document instead of testing a gateway response.
  await page.goto(target);
  for (const status of [402, 404, 502, 503, 504]) {
    await page.route(origin + '/owner', fail(status));
    const response = await page.reload();
    expect(response.status()).toBe(status);
    await paired();
    await expect(usage).toBeVisible();
    await expect(page.getByText('Test response')).toBeVisible();
    expect(page.url()).toBe(target);
    await page.unroute(origin + '/owner');
  }
  await page.reload();
  await paired();
  await expect(usage).toHaveCount(0);
  await page.route(origin + '/join', fail(404));
  await page.goto(origin + '/join');
  await paired();
  await expect(usage).toHaveCount(0);
  await page.close();
  console.log(
    'PASS: installed extension handles paired Railway dashboard errors, recovery and guest isolation.',
  );
}

const fail = (status) => (route) =>
  route.fulfill({
    status,
    contentType: 'text/html',
    body: '<!doctype html><p>Test response</p>',
  });
