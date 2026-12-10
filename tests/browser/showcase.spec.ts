import { test, expect } from '@playwright/test';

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

test('pause and resume control the film, cameras and chat script together', async ({ page }) => {
  await page.addInitScript(() => {
    const cameras = new Set<HTMLMediaElement>();
    Object.defineProperty(window, 'demoCameraElements', { value: cameras });
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      if (this.loop) cameras.add(this);
      return play.call(this);
    };
  });
  await page.goto('/#inside');
  const film = page.locator('.demo-show');
  await film.scrollIntoViewIfNeeded();
  const position = () => film.evaluate((v: HTMLVideoElement) => v.currentTime);
  await expect.poll(position, { timeout: 20000 }).toBeGreaterThan(0.2);
  const pause = page.getByRole('button', { name: 'Pause demo' });
  await pause.focus();
  await pause.press('Space');
  const resume = page.getByRole('button', { name: 'Resume demo' });
  await expect(resume).toBeFocused();
  const cameraStates = () =>
    page.evaluate(() =>
      [
        ...(window as Window & { demoCameraElements: Set<HTMLMediaElement> }).demoCameraElements,
      ].map((v) => v.paused),
    );
  await expect.poll(cameraStates).toEqual([true, true, true, true]);
  const stoppedAt = await position();
  const chat = page.frameLocator('.demo-chat').locator('body');
  const pausedChat = await chat.innerText();
  // Cross a scripted chat cue while paused, then resume from the same scene.
  await page.waitForTimeout(1800);
  expect(await position()).toBe(stoppedAt);
  expect(await chat.innerText()).toBe(pausedChat);
  await resume.press('Enter');
  await expect.poll(position).toBeGreaterThan(stoppedAt + 0.2);
  await expect.poll(cameraStates).toEqual([false, false, false, false]);
});
