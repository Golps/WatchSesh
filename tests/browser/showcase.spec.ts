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
  const restart = page.getByRole('button', { name: 'Restart demo' });
  await restart.click();
  await expect(restart).toBeEnabled();
  await expect(tap).toBeVisible();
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
  // The decoders stay asleep until the call is on screen.
  await expect
    .poll(
      () =>
        page.evaluate(
          () =>
            (window as Window & { demoCameraElements: Set<HTMLMediaElement> }).demoCameraElements
              .size,
        ),
      { timeout: 20_000 },
    )
    .toBe(4);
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
  // Deliberate, independent rests mean the four cameras needn't move at once.
  const resumed = new Set<number>();
  await expect
    .poll(
      async () => {
        (await cameraStates()).forEach((paused, index) => {
          if (!paused) resumed.add(index);
        });
        return resumed.size;
      },
      { timeout: 10_000, intervals: [100, 200] },
    )
    .toBe(4);
});

test('overlapping interruptions respect the last deliberate movie pause', async ({ page }) => {
  await page.clock.install();
  await page.goto('/#inside');
  const movie = page.locator('.demo-show');
  const paused = () => movie.evaluate((video: HTMLVideoElement) => video.paused);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const status = page.frameLocator('.demo-chat').locator('.summary');
  await expect.poll(paused, { timeout: 20_000 }).toBe(false);
  // Hold the demo clock still while Playwright drives several real controls.
  // Slow CI mustn't auto-recover Emma in the middle of the sequence.
  await page.clock.pauseAt(new Date((await page.evaluate(() => Date.now())) + 500));
  await button('Buffering').click();
  await expect(status).toContainText('Waiting for video');
  await expect.poll(paused).toBe(true);
  await button('Ad break').click();
  await expect(status).toContainText('Ravi’s watching an ad');
  await button('Recover Emma').click();
  await expect(status).toContainText('Ravi’s watching an ad');
  await button('Pause movie').click();
  await button('End Ravi’s ad').click();
  await expect(status).toContainText('4 watching together');
  await expect(button('Play movie')).toBeVisible();
  expect(await paused()).toBe(true);
  await button('Play movie').click();
  await page.clock.resume();
  await expect.poll(paused).toBe(false);
});

test('a disconnect preserves the seat before dropping and rejoining', async ({ page }) => {
  test.setTimeout(55_000);
  await page.goto('/#inside');
  const status = page.frameLocator('.demo-chat').locator('.summary');
  const loss = page.locator('[data-case="lost"]');
  await expect(loss).toBeVisible({ timeout: 20_000 });
  await loss.click();
  await expect(status).toContainText('4 watching together');
  await expect(status).toContainText('3 watching together', { timeout: 22_000 });
  await expect(loss).toHaveAttribute('aria-pressed', 'false', { timeout: 10_000 });
  await expect(status).toContainText('4 watching together');
});

test('the same live call and draft survive folding, rotation and narrow screens', async ({
  page,
}) => {
  test.setTimeout(55_000);
  await page.setViewportSize({ width: 382, height: 580 });
  await page.goto('/#inside');
  const panel = page.frameLocator('.demo-chat');
  const call = panel.locator('iframe[src*="call.html"]');
  await expect(call).toBeVisible({ timeout: 25_000 });
  const frame = await call.elementHandle();
  const draft = panel.getByRole('textbox', { name: 'Message', exact: true });
  await draft.fill('Save my seat');
  for (const [width, height] of [
    // Safari 27.1 on iPhone Duo, with the browser bars expanded and collapsed.
    [382, 618],
    [594, 368],
    [594, 406],
    [669, 867],
    [669, 902],
    [951, 585],
    [951, 620],
    [385, 571],
    [385, 609],
    [382, 580],
    [890, 626],
    [626, 890],
    [320, 640],
    [390, 844],
    [466, 678],
  ] as const) {
    await page.setViewportSize({ width, height });
    await expect(draft).toHaveValue('Save my seat');
    expect(await frame.evaluate((node) => node.isConnected)).toBe(true);
    const layout = await page.evaluate(() => {
      const player = document.querySelector('.demo-player')!.getBoundingClientRect();
      const bounds = document.querySelector('.demo-chat')!.getBoundingClientRect();
      const tools = document.querySelector('.demo-tools')!.getBoundingClientRect();
      return {
        closeToPlayer: tools.top >= player.bottom - 1 && tools.bottom <= bounds.top + 1,
        stacked: bounds.top >= player.bottom - 1,
        overflow: document.documentElement.scrollWidth - window.innerWidth,
      };
    });
    expect(layout.stacked).toBe(width < 800);
    if (width < 800) expect(layout.closeToPlayer).toBe(true);
    expect(layout.overflow).toBeLessThanOrEqual(1);
  }
});

test('reduced motion loads no film or camera footage before opting in', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const clips: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.endsWith('.mp4')) clips.push(request.url());
  });
  await page.goto('/#inside');
  await expect(page.locator('.demo-status')).toContainText('Reduced motion');
  await expect(page.frameLocator('.demo-chat').locator('.summary')).toContainText('4 watching');
  const status = await page.locator('.demo-status').boundingBox();
  const tap = await page.locator('.demo-tap').boundingBox();
  expect(status!.y + status!.height).toBeLessThanOrEqual(tap!.y);
  const panel = page.frameLocator('.demo-chat');
  await panel.getByRole('button', { name: 'Hide chat' }).click();
  await page.getByRole('button', { name: 'Show chat' }).click();
  await expect(panel.getByRole('textbox', { name: 'Message' })).toBeVisible();
  expect(clips).toEqual([]);
});

test('reduced motion keeps the homepage robots on their still poster', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  const bots = page.locator('.bots');
  await expect(bots).toBeVisible();
  await expect(bots).not.toHaveClass(/\bis-live\b/);
  await expect(bots.getByRole('button')).toHaveCount(0);
  await expect(bots.locator('.bot-bubble')).toHaveCount(0);
});

test('homepage robots share one reply, change TV scenes and pause', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.addInitScript(() => {
    if (window !== window.top || !window.WebGL2RenderingContext) return;
    const gl = WebGL2RenderingContext.prototype;
    const draw = gl.drawElements;
    const samples: { at: number; draws: number }[] = [];
    Object.defineProperty(window, 'robotFrames', { value: samples });
    gl.drawElements = function (...args) {
      if (this.canvas instanceof HTMLCanvasElement && this.canvas.closest('.bots')) {
        const at = Number(document.timeline.currentTime);
        const last = samples.at(-1);
        if (last && last.at === at) last.draws++;
        else samples.push({ at, draws: 1 });
      }
      return draw.apply(this, args);
    };
  });
  await page.goto('/');
  const bots = page.locator('.bots');
  await bots.scrollIntoViewIfNeeded();
  const webgl = await page.evaluate(() => !!document.createElement('canvas').getContext('webgl2'));
  test.skip(!webgl, 'The animated robots require WebGL 2.');
  await expect(bots).toHaveClass(/\bis-live\b/, { timeout: 15_000 });
  const button = (name: string) => bots.getByRole('button', { name, exact: true });
  for (const name of ['Tap Pip', 'Tap Bun', 'Tap Mo']) await button(name).click();
  await expect(bots.locator('.bot-bubble.is-on')).toHaveCount(1);
  await button('Change TV scene').click();
  await expect(bots).toHaveAttribute('data-sighting', /\S/);
  const samples = () =>
    page.evaluate(
      () => (window as Window & { robotFrames: { at: number; draws: number }[] }).robotFrames,
    );
  await expect.poll(async () => (await samples()).length).toBeGreaterThan(6);
  await button('Pause robots').click();
  const frames = await samples();
  const recent = frames.slice(2);
  const calls = recent.map((frame) => frame.draws).toSorted((a, b) => a - b);
  const typical = calls[Math.floor(calls.length / 2)]!;
  const duration = recent.at(-1)!.at - recent[0]!.at;
  console.log('Robot scene', { typical, frames: recent.length, duration });
  expect(typical).toBeLessThan(100);
  expect(typical).toBeGreaterThan(20);
  await page.waitForTimeout(250);
  expect(await samples()).toHaveLength(frames.length);
  await button('Resume robots').click();
  await expect.poll(async () => (await samples()).length).toBeGreaterThan(frames.length);
  await expect(button('Pause robots')).toBeVisible();
});

test('a failed film download offers a working way back to the demo', async ({ page }) => {
  await page.route('**/media/tears-of-steel-*.mp4', (route) => route.abort(), { times: 1 });
  await page.goto('/#inside');
  const film = page.locator('.demo-show');
  await film.scrollIntoViewIfNeeded();
  await expect(page.locator('.demo-status')).toContainText('Playback unavailable');
  await Promise.all([
    page.waitForEvent('domcontentloaded'),
    page.getByRole('button', { name: 'Reload page' }).click(),
  ]);
  await film.scrollIntoViewIfNeeded();
  await expect
    .poll(() => film.evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 20_000 })
    .toBeGreaterThan(0);
  await expect(page.locator('.demo-status')).toBeHidden();
});

test('the mobile preview saves avatar choices locally and discards cancelled edits', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/#inside');
  await page.locator('.demo').scrollIntoViewIfNeeded();
  const chat = page.frameLocator('.demo-chat');
  const edit = chat.locator('header').getByRole('button', { name: 'Edit your profile' });
  await page.locator('.demo-chat').scrollIntoViewIfNeeded();
  await edit.click();
  const profile = chat.getByRole('dialog', { name: 'Your profile' });
  const name = profile.getByLabel('Display name');
  await name.fill('Taylor');
  await profile.getByRole('button', { name: 'Your initial' }).click();
  await profile.getByRole('button', { name: 'Choose color' }).click();
  const color = profile.getByLabel('Hex color');
  await color.fill('#00f000');
  const initial = profile.locator('.preview .art');
  await expect(initial).toHaveText('T');
  await expect(initial).toHaveCSS('color', 'rgb(28, 23, 18)');
  await profile.getByRole('button', { name: 'Save' }).click();
  await expect(edit.locator('.art')).toHaveText('T');
  await edit.click();
  const robot = profile.getByRole('button', { name: 'Robot', exact: true });
  await robot.click();
  await expect(robot).toHaveAttribute('aria-pressed', 'true');
  await profile.getByRole('button', { name: 'Cancel' }).click();
  await expect(edit.locator('.art')).toHaveText('T');
  await edit.click();
  await expect(name).toHaveValue('Taylor');
  await expect(robot).toHaveAttribute('aria-pressed', 'false');
  await profile.press('Escape');
});
