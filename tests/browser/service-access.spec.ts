import { test, expect } from '@playwright/test';

const base = process.env['TEST_URL'] ?? 'http://127.0.0.1:8788';
if (!['127.0.0.1', 'localhost'].includes(new URL(base).hostname))
  throw new Error('Browser service controls only run locally');
async function control(body: unknown) {
  const key = process.env['TEST_SERVICE_ADMIN_KEY'];
  if (!key) throw new Error('Use pnpm test:server for an isolated browser/backend run');
  const response = await fetch(`${base}/api/admin/access`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`Local service control failed (${response.status})`);
  return response.json();
}

for (const width of [1280, 390]) {
  test(`public demo stays available and downloads ask for access at ${width}px`, async ({
    page,
  }) => {
    // Admission/layout checks do not need the hero's continuously rendered 3D scene.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/');
    await expect(
      page.getByRole('heading', { name: 'Movies, shows, videos together.' }),
    ).toBeVisible();
    await expect(page.locator('dialog')).toHaveCount(0);
    await expect(page.getByText('Watching with friends?')).toBeVisible();
    await expect(page.locator('.hero-actions')).toBeHidden();
    await page
      .locator('.beta-callout')
      .getByRole('button', { name: 'Enter my access pass' })
      .click();
    await expect(page.getByRole('heading', { name: 'Enter your access pass' })).toBeVisible();
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.locator('dialog')).toHaveCount(0);
    await page.goto('/install');
    await page.getByRole('link', { name: 'Download the Chrome build', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Enter your access pass' })).toBeVisible();
    const bounds = await page.locator('dialog').boundingBox();
    expect(bounds).not.toBeNull();
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width);
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.locator('dialog')).toHaveCount(0);
    expect((await page.request.get('/downloads/not-prepared.zip')).status()).toBe(401);
  });
}

test('first approval authorizes the website and the installed extension before proceeding', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const tester = await control({ do: 'issue', label: 'Browser approval test', days: 1 });
  try {
    // A delayed extension bridge reproduces the first-visit discovery race. Like
    // the real bridge, it marks the page before any page script runs.
    await page.addInitScript(() => {
      document.addEventListener(
        'readystatechange',
        () => document.documentElement.setAttribute('data-watchsesh-extension', ''),
        { once: true },
      );
      window.addEventListener('message', (event) => {
        if (event.source !== window || event.data?.source !== 'watchsesh:site') return;
        const { id, command } = event.data;
        if (command.do !== 'status' && command.do !== 'access') return;
        setTimeout(
          () => {
            if (command.do === 'access')
              document.documentElement.dataset.extensionAuthorized = 'true';
            window.postMessage(
              {
                source: 'watchsesh:extension',
                id,
                answer: {
                  ok: true,
                  status: {
                    version: 'test',
                    link: 'off',
                    code: null,
                    notice: null,
                    name: 'Tester',
                  },
                },
              },
              window.origin,
            );
          },
          command.do === 'status' ? 300 : 0,
        );
      });
    });
    await page.goto('/?beta');
    await page.getByLabel('Access pass', { exact: true }).fill(tester.pass);
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await expect(page.locator('dialog')).toHaveCount(0);
    await expect(page.locator('html')).toHaveAttribute('data-extension-authorized', 'true');
    expect((await (await page.request.get('/api/access')).json()).allowed).toBe(true);
    await control({ do: 'revoke', id: tester.id });
    await expect(page).toHaveURL(new URL('/?beta', base).href);
    const recheck = page.waitForResponse(
      (response) => new URL(response.url()).pathname === '/api/access',
    );
    await page.reload({ waitUntil: 'domcontentloaded' });
    const revoked = await recheck;
    expect(revoked.status()).toBe(200);
    expect((await revoked.json()).allowed).toBe(false);
    await expect(page.getByRole('heading', { name: 'Enter your access pass' })).toBeVisible();
    await page.getByLabel('Access pass', { exact: true }).fill(tester.pass);
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await expect(
      page.getByText('This pass is invalid, expired or revoked.', { exact: true }),
    ).toBeVisible();
  } finally {
    await control({ do: 'revoke', id: tester.id });
  }
});

test('the simulated showcase plays real footage while room UI remains local', async ({ page }) => {
  // The waits below allow 20 s for the film and 25 s for the scripted call, on
  // top of loading the page; the test's own limit must cover all of them.
  test.setTimeout(75_000);
  const serviceRequests: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.startsWith('/parties/'))
      serviceRequests.push(request.method());
  });
  // The demo runs the extension's own modules over stand-ins; anything they
  // reach for that has no stand-in shows up as an uncaught error on the page.
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.goto('/#inside');
  await page.locator('.demo').scrollIntoViewIfNeeded();
  await expect
    .poll(
      () => page.locator('.demo-show').evaluate((video: HTMLVideoElement) => video.currentTime),
      { timeout: 20_000 },
    )
    .toBeGreaterThan(1);
  await expect(page.locator('.demo-chat')).toBeVisible();
  // The demo must answer the incoming call using the actual production control.
  try {
    await expect(page.frameLocator('.demo-chat').locator('iframe[src*="call.html"]')).toBeVisible({
      timeout: 25_000,
    });
  } catch (error) {
    // Say where the demo got to, not only that the call never showed.
    const state = await page
      .locator('.demo')
      .evaluate((demo) => ({
        classes: demo.className,
        status: demo.querySelector('.demo-status')?.textContent,
        film: (demo.querySelector('.demo-show') as HTMLVideoElement | null)?.currentTime,
        chat: (
          demo.querySelector('.demo-chat') as HTMLIFrameElement | null
        )?.contentDocument?.body?.innerText
          .replace(/\s+/g, ' ')
          .slice(0, 400),
      }))
      .catch(() => null);
    throw new Error(`${String(error)}\nDemo state: ${JSON.stringify(state)}`, { cause: error });
  }
  expect(serviceRequests).toHaveLength(0);
  expect(pageErrors).toEqual([]);
});

test('the showcase waits for a tap when the browser refuses to autoplay', async ({ page }) => {
  // iOS in Low Power Mode refuses muted autoplay and allows play() only after
  // a tap. Stand in for that: the page's play() is refused until a click.
  await page.addInitScript(() => {
    if (window !== window.top) return;
    let tapped = false;
    addEventListener('click', () => (tapped = true), true);
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) {
      if (tapped) return play.call(this);
      return Promise.reject(new DOMException('Autoplay refused', 'NotAllowedError'));
    };
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#inside');
  await page.locator('.demo').scrollIntoViewIfNeeded();
  const tap = page.getByRole('button', { name: 'Play the demo' });
  await expect(tap).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('.demo-status')).toBeHidden();
  await tap.click();
  await expect(tap).toBeHidden();
  await expect
    .poll(
      () => page.locator('.demo-show').evaluate((video: HTMLVideoElement) => video.currentTime),
      { timeout: 15_000 },
    )
    .toBeGreaterThan(1);
  await expect(page.locator('.demo-status')).toBeHidden();
});
