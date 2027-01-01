import { test, expect } from '@playwright/test';
import { withInterruptions, expectNoScenarios, expectChatOnly } from './showcase-fixture';

test('Try the demo plays the film with local chat and no simulated call', async ({ page }) => {
  test.setTimeout(45_000);
  // Copy into memory only. A preview cannot invite viewers to the real service.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        async writeText(link: string) {
          document.documentElement.dataset['copied'] = link;
        },
      },
    });
  });
  const external: string[] = [];
  const clips = new Set<string>();
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.pathname.endsWith('.mp4')) clips.add(url.pathname);
    if (
      url.pathname.startsWith('/api/instance') ||
      url.pathname.startsWith('/parties/') ||
      url.pathname === '/demo/call.html'
    )
      external.push(url.href);
  });
  page.on('websocket', (socket) => external.push(socket.url()));
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.goto('/');
  await page.locator('.hero a[href="#inside"]:visible').click();
  await expect(page.locator('.demo-chat')).toBeVisible();
  await expectNoScenarios(page);
  const install = page.locator('.demo').getByRole('link', { name: 'Get the extension' });
  await expect(install).toHaveAttribute('href', '/install');
  await expect(install).toBeVisible();
  const panel = page.frameLocator('.demo-chat');
  await expect(panel.locator('.summary')).toContainText('4 watching together');
  await expect(panel.locator('.avatars')).toHaveAttribute('aria-label', /Maya, Alex, Emma, Ravi/);
  // Wait past the old auto-answer and the first movie cue.
  await expect
    .poll(
      () => page.locator('.demo-show').evaluate((video: HTMLVideoElement) => video.currentTime),
      { timeout: 20_000 },
    )
    .toBeGreaterThan(6);
  await expectChatOnly(page);
  await panel.getByRole('button', { name: 'Invite', exact: true }).click();
  await panel.getByRole('button', { name: 'Copy invite link' }).click();
  await expect(page.locator('html')).toHaveAttribute(
    'data-copied',
    new URL('/#inside', page.url()).href,
  );
  await panel.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('button', { name: 'Restart demo' }).click();
  await expect(page.getByRole('button', { name: 'Restart demo' })).toBeEnabled();
  await expect(panel.locator('.messages')).toContainText('I’ve got the remote!');
  await expectChatOnly(page);
  expect([...clips]).toEqual(['/media/tears-of-steel-e21563e57d4d.mp4']);
  expect(external).toEqual([]);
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

test('pause and resume control the film and pending chat replies together', async ({ page }) => {
  await page.goto('/#inside');
  const film = page.locator('.demo-show');
  await film.scrollIntoViewIfNeeded();
  const position = () => film.evaluate((v: HTMLVideoElement) => v.currentTime);
  await expect.poll(position, { timeout: 20000 }).toBeGreaterThan(0.2);
  const panel = page.frameLocator('.demo-chat');
  const chat = panel.locator('.messages');
  const input = panel.getByRole('textbox', { name: 'Message', exact: true });
  await input.fill('What film is this?');
  await input.press('Enter');
  await expect(chat).toContainText('What film is this?');
  const pause = page.getByRole('button', { name: 'Pause demo' });
  await pause.focus();
  await pause.press('Space');
  const resume = page.getByRole('button', { name: 'Resume demo' });
  await expect(resume).toBeFocused();
  const stoppedAt = await position();
  // Exceed even the longest reply delay. The demo clock must stay stopped.
  await page.waitForTimeout(2100);
  expect(await position()).toBe(stoppedAt);
  await expect(chat).not.toContainText('Tears of Steel.');
  await resume.press('Enter');
  await expect.poll(position).toBeGreaterThan(stoppedAt + 0.2);
  await expect(chat).toContainText('Tears of Steel.');
  await expectChatOnly(page);
});

test('asking a friend to pause, rewind or play moves the movie', async ({ page }) => {
  await page.goto('/#inside');
  const film = page.locator('.demo-show');
  await film.scrollIntoViewIfNeeded();
  const position = () => film.evaluate((v: HTMLVideoElement) => v.currentTime);
  const paused = () => film.evaluate((v: HTMLVideoElement) => v.paused);
  await expect.poll(position, { timeout: 20_000 }).toBeGreaterThan(1);
  const panel = page.frameLocator('.demo-chat');
  const chat = panel.locator('.messages');
  const input = panel.getByRole('textbox', { name: 'Message', exact: true });
  const send = async (text: string) => {
    await input.fill(text);
    await input.press('Enter');
  };
  await send('hey can u pause it for a sec?');
  await expect(chat).toContainText(/(Alex|Emma|Ravi) paused at 0:0/);
  await expect.poll(paused).toBe(true);
  await send('start it over');
  await expect(chat).toContainText(/(Alex|Emma|Ravi) went back to 0:00/);
  await expect.poll(paused).toBe(false);
  await send('this looks like a mid movie');
  await expect(chat).toContainText(/Mid\?!|Mid with a rope|Harsh but fair|Okay, critic/);
  // Two requests in a row are both carried out.
  await send('pause');
  await send('ok unpause');
  await expect(chat).toContainText(/(Alex|Emma|Ravi) pressed play/);
  await expect.poll(paused).toBe(false);
});

test('overlapping interruptions respect the last deliberate movie pause', async ({ page }) => {
  const interrupt = await withInterruptions(page);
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
  await interrupt('buffering');
  await expect(status).toContainText('Waiting for video');
  await expect.poll(paused).toBe(true);
  await interrupt('ad');
  await expect(status).toContainText('Ravi’s watching an ad');
  await interrupt('buffering');
  await expect(status).toContainText('Ravi’s watching an ad');
  await button('Pause movie').click();
  await interrupt('ad');
  await expect(status).toContainText('4 watching together');
  await expect(button('Play movie')).toBeVisible();
  expect(await paused()).toBe(true);
  await button('Play movie').click();
  await page.clock.resume();
  await expect.poll(paused).toBe(false);
});

test('the demo loop preserves chat without reporting a viewer rewind', async ({ page }) => {
  await page.goto('/#inside');
  await page.locator('.demo').scrollIntoViewIfNeeded();
  const film = page.locator('.demo-show');
  const chat = page.frameLocator('.demo-chat');
  const activity = chat.locator('body');
  const draft = chat.getByRole('textbox', { name: 'Message', exact: true });
  const position = () => film.evaluate((video: HTMLVideoElement) => video.currentTime);
  await expect.poll(position, { timeout: 20_000 }).toBeGreaterThan(1);
  await draft.fill('Still here');
  const scrub = (seconds: number) =>
    page.locator('.demo-track').evaluate((track: HTMLInputElement, target) => {
      track.valueAsNumber = target;
      track.dispatchEvent(new Event('change'));
    }, seconds);
  const end = await film.evaluate((video: HTMLVideoElement) => video.duration);
  await scrub(end - 1.5);
  await expect(activity).toContainText('You skipped ahead');
  await expect.poll(position, { timeout: 10_000 }).toBeLessThan(5);
  await expect.poll(position).toBeGreaterThan(0.3);
  await expect(activity).not.toContainText('You went back');
  await expect(draft).toHaveValue('Still here');
  await scrub(10);
  await expect(activity).toContainText('You skipped ahead to 0:10');
  await scrub(1);
  await expect(activity).toContainText('You went back to 0:01');
});

test('a disconnect preserves the seat before dropping and rejoining', async ({ page }) => {
  test.setTimeout(55_000);
  const interrupt = await withInterruptions(page);
  await page.goto('/#inside');
  const status = page.frameLocator('.demo-chat').locator('.summary');
  await expect(page.locator('.demo-show')).toHaveJSProperty('paused', false, { timeout: 20_000 });
  await interrupt('lost');
  await expect(page.locator('.demo-event')).toContainText('Alex lost connection.');
  await expect(status).toContainText('4 watching together');
  await expect(status).toContainText('3 watching together', { timeout: 22_000 });
  await expect(page.locator('.demo-event')).toContainText('Everyone is back', { timeout: 10_000 });
  await expect(status).toContainText('4 watching together');
});

test('the same chat panel and draft survive folding, rotation and narrow screens', async ({
  page,
}) => {
  test.setTimeout(55_000);
  await page.setViewportSize({ width: 382, height: 580 });
  await page.goto('/#inside');
  const panel = page.frameLocator('.demo-chat');
  await expectChatOnly(page);
  const frame = await panel.locator('.panel').elementHandle();
  const draft = panel.getByRole('textbox', { name: 'Message', exact: true });
  await draft.fill('Save my seat');
  for (const [width, height] of [
    // Folded, unfolded and rotated viewport sizes, with browser bars at both heights.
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
    [430, 932],
    [719, 900],
    [720, 900],
    [844, 390],
    [932, 430],
    [959, 680],
    [960, 680],
    [1280, 800],
    [466, 678],
  ] as const) {
    await page.setViewportSize({ width, height });
    await expect(draft).toHaveValue('Save my seat');
    expect(await frame.evaluate((node) => node.isConnected)).toBe(true);
    const layout = await page.evaluate(() => {
      const player = document.querySelector('.demo-player')!.getBoundingClientRect();
      const bounds = document.querySelector('.demo-chat')!.getBoundingClientRect();
      const stacked = bounds.top >= player.bottom - 1;
      return {
        stacked,
        gap: stacked ? bounds.top - player.bottom : bounds.left - player.right,
        overflow: document.documentElement.scrollWidth - window.innerWidth,
      };
    });
    expect(layout.stacked).toBe(width < 720);
    expect(Math.abs(layout.gap)).toBeLessThanOrEqual(1);
    expect(layout.overflow).toBeLessThanOrEqual(1);
    const compact = width < 960 || height <= 480;
    await expectNoScenarios(page);
    if (compact) {
      await expect
        .poll(() =>
          panel.locator('body').evaluate((body) => {
            const root = body.ownerDocument.documentElement;
            return root.scrollHeight - root.clientHeight;
          }),
        )
        .toBeLessThanOrEqual(1);
    }
  }
});

test('touch controls and the chat launcher work together on a phone', async ({ browser }) => {
  const context = await browser.newContext({
    baseURL: process.env['TEST_URL'] ?? 'http://127.0.0.1:8788',
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    reducedMotion: 'reduce',
  });
  try {
    const page = await context.newPage();
    await page.goto('/#inside');
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const panel = page.frameLocator('.demo-chat');
    await button('Play the demo').tap();
    const film = page.locator('.demo-show');
    const time = () => film.evaluate((video: HTMLVideoElement) => video.currentTime);
    await expect.poll(time, { timeout: 20_000 }).toBeGreaterThan(0.2);
    await button('Pause movie').tap();
    const paused = await time();
    await page.locator('.demo-forward').tap();
    await expect.poll(time).toBeGreaterThan(paused + 4.5);
    await page.locator('.demo-back').tap();
    await expect.poll(time).toBeLessThan(paused + 0.5);
    await panel.getByRole('button', { name: 'Hide chat' }).tap();
    await button('Show chat').tap();
    await expect(panel.getByRole('textbox', { name: 'Message', exact: true })).toBeVisible();
    await button('Play movie').tap();
    await expect.poll(time).toBeGreaterThan(paused + 0.5);
  } finally {
    await context.close();
  }
});

test('reduced motion keeps chat available without loading the movie before opting in', async ({
  page,
}) => {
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
  await expectChatOnly(page);
  expect(clips).toEqual([]);
});

test('switching to reduced motion during the film download waits for a play gesture', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const clip = '**/media/tears-of-steel-*.mp4';
  const download = Promise.withResolvers<void>();
  await page.route(clip, async (route) => {
    await download.promise;
    await route.continue();
  });
  const play = page.getByRole('button', { name: 'Play the demo' });
  try {
    await Promise.all([page.waitForRequest(clip), page.goto('/#inside')]);
    // The wall can request this same film before the chat frame has initialized.
    await expect(page.frameLocator('.demo-chat').locator('html')).toHaveAttribute('data-phone', '');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect(play).toBeVisible();
  } finally {
    download.resolve();
  }
  const movie = page.locator('.demo-show');
  await expect(movie).toHaveAttribute('src', /^blob:/);
  await expect(movie).toHaveJSProperty('paused', true);
  await play.click();
  await expect(movie).toHaveJSProperty('paused', false);
});

test('reduced motion enabled during restart keeps the demo paused until resumed', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/#inside');
  const film = page.locator('.demo-show');
  await film.scrollIntoViewIfNeeded();
  const position = () => film.evaluate((video: HTMLVideoElement) => video.currentTime);
  await expect.poll(position, { timeout: 20_000 }).toBeGreaterThan(0.2);
  await film.evaluate((video: HTMLVideoElement) => {
    // Hold the seek notification until the motion change reaches the demo.
    video.addEventListener(
      'seeked',
      (event) => {
        event.stopImmediatePropagation();
        video.dataset['seek'] = 'held';
        matchMedia('(prefers-reduced-motion: reduce)').addEventListener(
          'change',
          () => {
            requestAnimationFrame(() => video.dispatchEvent(new Event('seeked')));
          },
          { once: true },
        );
      },
      { capture: true, once: true },
    );
  });
  const restart = page.getByRole('button', { name: 'Restart demo' });
  await restart.click();
  await expect(film).toHaveAttribute('data-seek', 'held');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(restart).toBeEnabled();
  await expect(film).toHaveJSProperty('paused', true);
  await page.getByRole('button', { name: 'Resume demo' }).click();
  await expect.poll(position).toBeGreaterThan(0.2);
  await restart.click();
  await expect(restart).toBeEnabled();
  await expect(film).toHaveJSProperty('paused', false);
});

test('the phone hero starts each sentence on a fresh line without clipping', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await page.evaluate(() => document.fonts.ready);
  for (const width of [320, 360, 390, 420, 430]) {
    await page.setViewportSize({ width, height: 800 });
    const layout = await page.locator('.hero-pitch .lede').evaluate((copy) => {
      const rect = copy.getBoundingClientRect();
      const first = copy.firstElementChild!.getBoundingClientRect();
      const second = copy.lastElementChild!.getBoundingClientRect();
      const line = parseFloat(getComputedStyle(copy).lineHeight);
      return {
        separate: second.top >= first.bottom - 1,
        lines: [first.height, second.height].map((height) => Math.round(height / line)),
        fits: copy.scrollWidth <= copy.clientWidth && rect.left >= 0 && rect.right <= innerWidth,
      };
    });
    expect(layout).toEqual({ separate: true, lines: [1, 1], fits: true });
  }
});

test('the title accent stays beside the first line and inside the hero', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await page.evaluate(() => document.fonts.ready);
  const title = page.locator('#home-title');
  await expect(title.locator('svg')).toHaveAttribute('aria-hidden', 'true');
  for (const width of [320, 390, 420, 720, 721, 768, 844, 951, 1024, 1280, 1600]) {
    await page.setViewportSize({ width, height: width > 720 && width < 1024 ? 430 : 800 });
    const layout = await title.evaluate((heading) => {
      const text = heading.querySelector('.hero-first span')!.getBoundingClientRect();
      const accent = heading.querySelector('svg')!.getBoundingClientRect();
      const next = heading.lastElementChild!.getBoundingClientRect();
      const bounds = heading.getBoundingClientRect();
      const em = parseFloat(getComputedStyle(heading).fontSize);
      return {
        gap: (accent.left - text.right) / em,
        size: accent.width / em,
        inside:
          accent.top >= bounds.top - 1 &&
          accent.bottom <= next.top &&
          accent.right <= Math.min(bounds.right + 1, innerWidth),
        offset: Math.abs((text.left + accent.right - next.left - next.right) / 2),
      };
    });
    expect(layout.gap).toBeCloseTo(0.12, 2);
    expect(layout.size).toBeCloseTo(0.62, 2);
    expect(layout.inside).toBe(true);
    if (width <= 720) expect(layout.offset).toBeLessThan(1);
  }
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
  await expect(bots.getByRole('button')).toHaveCount(4);
  const tv = button('Change TV scene');
  await expect(tv).toHaveAccessibleDescription('Press P to pause or resume the robots.');
  await tv.press('p');
  await expect(tv).toBeFocused();
  await expect(bots.getByRole('status')).toHaveText('Robots paused');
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
  await tv.press('p');
  await expect.poll(async () => (await samples()).length).toBeGreaterThan(frames.length);
  await expect(bots.getByRole('status')).toHaveText('Robots playing');
  await tv.press('p');
  await button('Tap Pip').press('Enter');
  await expect(bots.getByRole('status')).toContainText('Pip says');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(bots).not.toHaveClass(/\bis-live\b/);
  await expect(bots.getByRole('button')).toHaveCount(0);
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
  const fits = () =>
    profile.evaluate((dialog) => {
      const height = dialog.ownerDocument.documentElement.clientHeight;
      const fields = dialog.querySelector('.profile-fields')!;
      return {
        visible: dialog.getBoundingClientRect().bottom <= height,
        fits: fields.scrollHeight <= fields.clientHeight + 1,
        height,
        bottom: dialog.getBoundingClientRect().bottom,
      };
    });
  await expect.poll(fits).toMatchObject({ visible: true, fits: true });
  const name = profile.getByLabel('Display name');
  await name.fill('Taylor');
  await profile.getByRole('button', { name: 'Your initial' }).click();
  await profile.getByRole('button', { name: 'Choose color' }).click();
  await expect.poll(fits).toMatchObject({ visible: true, fits: true });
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

test('replying to your own message names you, not your profile name', async ({ page }) => {
  await page.goto('/#inside');
  const panel = page.frameLocator('.demo-chat');
  const input = panel.getByRole('textbox', { name: 'Message', exact: true });
  await input.fill('Grabbing snacks');
  await input.press('Enter');
  await panel.getByRole('button', { name: 'Reply to your message: Grabbing snacks' }).click();
  await expect(panel.locator('.reply-preview')).toContainText('Replying to yourself');
  await input.fill('Back now');
  await input.press('Enter');
  const quote = panel.locator('.quoted-message', { hasText: 'Grabbing snacks' });
  await expect(quote.locator('strong')).toHaveText('You');
});

test('any friend’s remote pauses, moves and resumes every screen', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/#together');
  const wall = page.locator('.wall');
  const times = wall.locator('.screen-time');
  await expect(wall.locator('.screen')).toHaveCount(4);
  // Reduced motion starts on a still picture and leaves the first press to the visitor.
  await expect(wall.getByRole('button', { name: /^Play on/ })).toHaveCount(4);
  await wall.getByRole('button', { name: 'Play on Priya’s screen' }).click();
  await expect(wall.getByRole('button', { name: /^Pause on/ })).toHaveCount(4);
  await expect(page.locator('.wall-status')).toContainText('Priya pressed play');
  await wall.getByRole('button', { name: 'Pause on Kenji’s screen' }).press('Enter');
  await expect(wall.getByRole('button', { name: /^Play on/ })).toHaveCount(4);
  await expect(page.locator('.wall-status')).toContainText('Kenji paused');
  await wall.getByLabel('Seek on Jo’s screen').fill('21');
  await expect(times).toHaveText(['0:21', '0:21', '0:21', '0:21']);
  // A phone shows two balanced rows, and all four pictures fit on it together.
  await page.setViewportSize({ width: 390, height: 844 });
  const boxes = await wall
    .locator('.screen-picture')
    .evaluateAll((pictures) => pictures.map((picture) => picture.getBoundingClientRect().toJSON()));
  const widths = boxes.map((box) => box.width);
  expect(Math.max(...widths) / Math.min(...widths)).toBeLessThan(1.2);
  expect(boxes[1].left).toBeGreaterThan(boxes[0].right);
  expect(boxes[3].left).toBeGreaterThan(boxes[2].right);
  expect(boxes[3].bottom - boxes[0].top).toBeLessThan(500);
  await page.setViewportSize({ width: 320, height: 640 });
  for (const button of await wall.locator('.screen-toggle').all())
    expect((await button.boundingBox())!.width).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(321);
});

test('all four screens and their heading fit in one window', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await page.evaluate(() => document.fonts.ready);
  for (const [width, height, hero] of [
    // Laptops and desktops: the section starts before the first scroll.
    [1280, 640, 1],
    [1440, 730, 0.9],
    [1470, 800, 0.9],
    [1920, 950, 0.9],
    [2560, 1300, 0.9],
    // Tablets both ways up.
    [1024, 698, 0.9],
    [820, 1106, 1],
    // A folding phone, open and closed, then ordinary phones.
    [951, 585, 1],
    [669, 867, 1.1],
    [594, 368, 1.2],
    [382, 580, 1.3],
    [390, 664, 1.2],
    [844, 390, 1.2],
  ] as const) {
    await page.setViewportSize({ width, height });
    const layout = await page.evaluate(() => {
      // WatchSesh.com has no invite form here. Other hosts show it above this section.
      document.querySelector<HTMLElement>('.hero-cta')?.style.setProperty('display', 'none');
      const [band, title, wall] = ['#together', '#together-title', '.wall'].map((selector) =>
        document.querySelector(selector)!.getBoundingClientRect(),
      );
      const header = document.querySelector('.site-header')!;
      const covered = getComputedStyle(header).position === 'sticky' ? header.clientHeight : 0;
      const tags = [...document.querySelectorAll('.screen-tag')].map((tag) =>
        tag.getBoundingClientRect(),
      );
      const cases = [...document.querySelectorAll('.screen-case')].map((part) =>
        part.getBoundingClientRect(),
      );
      const stands = [...document.querySelectorAll('.screen-stand')].map((part) =>
        part.getBoundingClientRect(),
      );
      return {
        start: (band!.top + scrollY) / innerHeight,
        height: wall!.bottom - title!.top,
        room: innerHeight - covered,
        overflow: document.documentElement.scrollWidth - innerWidth,
        // Same width, same columns, same top and bottom lines.
        crooked: Math.max(
          ...cases.map((part) => Math.abs(part.width - cases[0]!.width)),
          ...[0, 1].map((column) => Math.abs(cases[column]!.left - cases[column + 2]!.left)),
          ...[0, 2].map((row) => Math.abs(cases[row]!.top - cases[row + 1]!.top)),
          ...[0, 2].map((row) => Math.abs(stands[row]!.bottom - stands[row + 1]!.bottom)),
        ),
        apart: tags[0]!.right <= tags[1]!.left && tags[2]!.right <= tags[3]!.left,
        inside: tags.every((tag) => tag.left >= 0 && tag.right <= innerWidth),
      };
    });
    const size = `${width}x${height}`;
    expect(layout.start, size).toBeLessThan(hero);
    expect(layout.height, size).toBeLessThanOrEqual(layout.room);
    expect(layout.overflow, size).toBeLessThanOrEqual(0);
    expect(layout.crooked, size).toBeLessThan(1);
    expect(layout.apart, size).toBe(true);
    expect(layout.inside, size).toBe(true);
  }
});

test('the service card shows one service’s fine print at a time', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  // The logos at the top only say what works. Pressing one goes nowhere.
  const logos = page.locator('.hero-services li');
  await expect(logos).toHaveCount(8);
  await expect(page.locator('.hero-services').locator('a, button')).toHaveCount(0);
  const youtube = logos.filter({ hasText: 'YouTube' });
  await youtube.scrollIntoViewIfNeeded();
  const before = await page.evaluate(() => scrollY);
  await youtube.click();
  expect(await page.evaluate(() => scrollY)).toBe(before);

  const note = page.locator('.service-note:visible');
  const tab = (name: string) => page.getByRole('tab', { name });
  await expect(note).toHaveCount(1);
  await expect(note).toContainText('Watching Netflix together');
  // Netflix ads aren't detected, so the card must not promise that the sesh waits for them.
  await expect(note).toContainText('Ad-free plans work best');
  await expect(note).not.toContainText('The sesh waits for ads');
  await expect(
    page.locator('.service-note').filter({
      hasText: 'WatchSesh can miss ads. When it spots one, the sesh waits up to five minutes.',
    }),
  ).toHaveCount(6);
  await tab('Prime Video').click();
  await expect(tab('Prime Video')).toHaveAttribute('aria-selected', 'true');
  await expect(tab('Netflix')).toHaveAttribute('aria-selected', 'false');
  await expect(note).toHaveCount(1);
  await expect(note).toContainText('only two screens');
  // Arrow keys follow the two columns.
  await tab('Prime Video').press('ArrowUp');
  await expect(tab('HBO Max')).toBeFocused();
  await expect(note).toContainText('Watching HBO Max together');
  await tab('HBO Max').press('Home');
  await tab('Netflix').press('ArrowRight');
  await expect(tab('YouTube')).toBeFocused();
  await expect(note).toContainText('No account needed');
});
