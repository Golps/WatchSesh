import { test, expect, chromium } from '@playwright/test';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { extension, TEST_PASS } from './extension';

// TEST_CHROMIUM points at a Chromium binary where Playwright's own isn't installed.
const browserChoice = process.env['TEST_CHROMIUM']
  ? { executablePath: process.env['TEST_CHROMIUM'] }
  : { channel: 'chromium' };

// Exercise the built extension's real background and messaging boundary, not
// the website demo's stand-ins. Run with the local-origin build and test server.
test('installed extension preserves join errors across the background boundary', async () => {
  test.skip(!process.env['TEST_EXTENSION'], 'Requires the local-origin extension build');
  const profile = await mkdtemp(resolve('.private/integration/browser-'));
  const context = await chromium.launchPersistentContext(profile, {
    ...browserChoice,
    headless: true,
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  });
  try {
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    const id = new URL(worker.url()).host;
    const page = await context.newPage();
    await page.goto(`chrome-extension://${id}/popup.html`);
    const result = await page.evaluate(async (pass) => {
      const api = (
        globalThis as unknown as {
          chrome: {
            storage: { local: { set(data: Record<string, unknown>): Promise<void> } };
            tabs: { query(data: Record<string, unknown>): Promise<{ id: number }[]> };
            runtime: {
              sendMessage(
                data: unknown,
              ): Promise<{ err?: { code?: string; message?: string }; res?: unknown }>;
            };
          };
        }
      ).chrome;
      await api.storage.local.set({ 'tester-pass': pass, name: 'Test viewer' });
      const tabs = await api.tabs.query({ active: true });
      return api.runtime.sendMessage({
        id: 1,
        type: 'popup:join',
        timestamp: Date.now(),
        data: { code: 'QA234DEFGH', name: 'Test viewer', tabId: tabs[0]!.id },
      });
    }, TEST_PASS);
    expect(
      result.err,
      'A nonexistent room must return a catalogued error, never an uncaught exception',
    ).toMatchObject({ code: 'J01' });
  } finally {
    await context.close();
    await rm(profile, { recursive: true, force: true });
  }
});

const CHAT_FRAME_SELECTOR = 'iframe[src*="chat.html"]';

test('three installed viewers create, join, seek and recover from an ad', async () => {
  test.skip(!process.env['TEST_EXTENSION'], 'Requires the local-origin extension build');
  test.setTimeout(120_000);
  const profiles: string[] = [];
  const contexts: Awaited<ReturnType<typeof chromium.launchPersistentContext>>[] = [];
  type Api = {
    storage: {
      local: {
        set(data: Record<string, unknown>): Promise<void>;
        get(key: string): Promise<
          Record<
            string,
            {
              room?: {
                code: string;
                members: unknown[];
                timeline: { hold: boolean; pos: number; seq: number; rate: number };
              };
            }
          >
        >;
      };
    };
    tabs: { query(data: Record<string, unknown>): Promise<{ id: number }[]> };
    runtime: {
      sendMessage(
        data: unknown,
      ): Promise<{ err?: { code?: string; message?: string }; res?: unknown }>;
    };
  };
  try {
    const viewers = [];
    const footage = await readFile(
      resolve('apps/web/public/media/tears-of-steel-e21563e57d4d.mp4'),
    );
    for (let i = 0; i < 3; i++) {
      const profile = await mkdtemp(resolve('.private/integration/browser-'));
      profiles.push(profile);
      const context = await chromium.launchPersistentContext(profile, {
        ...browserChoice,
        headless: true,
        args: [
          `--disable-extensions-except=${extension}`,
          `--load-extension=${extension}`,
          '--autoplay-policy=no-user-gesture-required',
        ],
      });
      contexts.push(context);
      let releaseMedia!: () => void;
      const blockedMedia = new Promise<void>((resolveMedia) => {
        releaseMedia = resolveMedia;
      });
      await context.route('https://www.youtube.com/**', async (route) => {
        if (new URL(route.request().url()).pathname.endsWith('.mp4')) {
          if (new URL(route.request().url()).pathname === '/buffer.mp4') await blockedMedia;
          const range = /bytes=(\d+)-(\d*)/.exec(route.request().headers()['range'] ?? '');
          const start = range ? Number(range[1]) : 0;
          const end = range?.[2]
            ? Math.min(Number(range[2]), footage.length - 1)
            : footage.length - 1;
          await route.fulfill({
            status: range ? 206 : 200,
            body: footage.subarray(start, end + 1),
            contentType: 'video/mp4',
            headers: {
              'Accept-Ranges': 'bytes',
              ...(range ? { 'Content-Range': `bytes ${start}-${end}/${footage.length}` } : {}),
            },
          });
        } else {
          await route.fulfill({
            contentType: 'text/html',
            body: `<!doctype html><html><head><title>Playback fixture - YouTube</title><style>body{margin:0;background:#111}#movie_player{position:relative;width:800px;height:450px}video{width:100%;height:100%}.ytp-chrome-bottom{position:absolute;bottom:0;height:48px;width:100%}.ytp-right-controls{position:absolute;right:0;bottom:0;width:200px;height:48px}</style></head><body><ytd-app><ytd-watch-flexy video-id="aqz-KE-bpKQ"><div id="movie_player"><video class="html5-main-video" src="/fixture.mp4" muted preload="auto"></video><div class="ytp-chrome-bottom"><button class="ytp-progress-bar" data-seek="20" onclick="document.querySelector('video').currentTime=Number(this.dataset.seek)">Seek to 20</button><div class="ytp-right-controls"></div></div></div><ytd-watch-metadata><div id="top-row"><div id="owner">Test channel</div></div></ytd-watch-metadata></ytd-watch-flexy></ytd-app></body></html>`,
          });
        }
      });
      const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
      const id = new URL(worker.url()).host;
      const popup = await context.newPage();
      await popup.goto(`chrome-extension://${id}/popup.html`);
      await popup.evaluate(
        async ({ name, pass }) => {
          const api = (globalThis as unknown as { chrome: Api }).chrome;
          await api.storage.local.set({ 'tester-pass': pass, name, theme: 'dark' });
        },
        { name: `Viewer ${i + 1}`, pass: TEST_PASS },
      );
      const video = await context.newPage();
      video.on('pageerror', (error) => console.log('fixture error', error.message));
      await video.goto('https://www.youtube.com/watch?v=aqz-KE-bpKQ');
      await expect
        .poll(() => video.locator('video').evaluate((v) => (v as HTMLVideoElement).readyState))
        .toBeGreaterThanOrEqual(3);
      await video.locator('video').evaluate((v) => (v as HTMLVideoElement).play());
      viewers.push({ popup, video, releaseMedia });
    }
    const send = async (index: number, type: string, data: Record<string, unknown>) => {
      const result = await viewers[index]!.popup.evaluate(
        async (request) => {
          const api = (globalThis as unknown as { chrome: Api }).chrome;
          const tabs = await api.tabs.query({ url: 'https://www.youtube.com/*' });
          return api.runtime.sendMessage({
            id: Date.now(),
            timestamp: Date.now(),
            type: request.type,
            data: { ...request.data, tabId: tabs[0]!.id },
          });
        },
        { type, data },
      );
      expect(result.err, `${type} must succeed through real extension messaging`).toBeUndefined();
    };
    const room = (index: number) =>
      viewers[index]!.popup.evaluate(async () => {
        const api = (globalThis as unknown as { chrome: Api }).chrome;
        return (await api.storage.local.get('sesh'))['sesh']?.room;
      });
    await viewers[0]!.video
      .getByRole('button', { name: 'Watch together', exact: true })
      .click({ timeout: 10_000 });
    await expect.poll(async () => (await room(0))?.code, { timeout: 40_000 }).toBeTruthy();
    const code = (await room(0))!.code;
    await send(1, 'popup:join', { code, name: 'Viewer 2' });
    // The third person follows the real website invite, through its content-script
    // bridge and back into the same tab's player. Popup-only tests miss this path.
    const base = process.env['TEST_URL'] ?? 'http://127.0.0.1:8788';
    await viewers[2]!.video.addInitScript(
      ({ origin, pass }) => {
        if (location.origin === origin) localStorage.setItem('watchsesh:tester-pass', pass);
      },
      { origin: new URL(base).origin, pass: TEST_PASS },
    );
    await viewers[2]!.video.goto(`${base}/join#room=${code}`);
    await expect(viewers[2]!.video).toHaveURL('https://www.youtube.com/watch?v=aqz-KE-bpKQ', {
      timeout: 30_000,
    });
    await expect.poll(async () => (await room(0))?.members.length).toBe(3);
    await expect
      .poll(() =>
        viewers[1]!.video.locator('video').evaluate((v) => {
          const ranges = (v as HTMLVideoElement).seekable;
          return ranges.length ? ranges.end(ranges.length - 1) : 0;
        }),
      )
      .toBeGreaterThan(25);
    // Enter belongs to the chat composer, including its keyup/default activation.
    await expect.poll(async () => (await room(0))?.timeline.rate).toBe(1);
    // Compare decoded movie clocks at the same wall time. A room showing
    // "playing" in storage alone does not prove the three players agree.
    await expect
      .poll(
        async () => {
          const readings = await Promise.all(
            viewers.map(({ video }) =>
              video.locator('video').evaluate((el: HTMLVideoElement) => ({
                pos: el.currentTime,
                rate: el.playbackRate,
                at: Date.now(),
                running: !el.paused && !el.seeking && el.readyState >= 2,
              })),
            ),
          );
          if (readings.some((r) => !r.running)) return Infinity;
          const at = Math.max(...readings.map((r) => r.at));
          const positions = readings.map((r) => r.pos + ((at - r.at) * r.rate) / 1000);
          return Math.max(...positions) - Math.min(...positions);
        },
        { timeout: 5000, message: 'Three decoded players converge after admission' },
      )
      .toBeLessThan(0.5);
    const beforeChat = (await room(0))!.timeline.seq;
    const typingChat = viewers[0]!.video.frameLocator('iframe[src*="chat.html"]');
    const composer = typingChat.getByRole('textbox', { name: 'Message', exact: true });
    await composer.fill('Enter must only send chat');
    await composer.press('Enter');
    await expect(composer).toHaveValue('');
    await expect(typingChat.getByText('Enter must only send chat', { exact: true })).toBeVisible();
    expect((await room(0))!.timeline.seq).toBe(beforeChat);
    expect((await room(0))!.timeline.rate).toBe(1);
    // If delivery fails, a draft edited before the reply must survive. Going
    // one character over the input limit gives a deterministic server refusal.
    await composer.evaluate((field: HTMLInputElement) => {
      field.value = 'x'.repeat(field.maxLength + 1);
      field.dispatchEvent(new Event('input', { bubbles: true }));
      field.form!.requestSubmit();
      field.value = 'Edited before the reply';
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await expect(typingChat.getByRole('alert')).toBeVisible();
    await expect(composer).toHaveValue('Edited before the reply');
    await composer.press('Enter');
    await expect(composer).toHaveValue('');
    await expect(typingChat.getByText('Edited before the reply', { exact: true })).toBeVisible();
    // A guest's seek must become the shared position, rather than snapping back.
    await viewers[1]!.video.locator('.ytp-progress-bar').click();

    await expect
      .poll(async () => (await room(0))?.timeline.pos, { timeout: 5_000 })
      .toBeGreaterThanOrEqual(19);
    for (const viewer of viewers) {
      await viewer.video.bringToFront();
      await expect
        .poll(
          () => viewer.video.locator('video').evaluate((v) => (v as HTMLVideoElement).currentTime),
          { timeout: 15_000 },
        )
        .toBeGreaterThanOrEqual(19);
    }
    await viewers[2]!.video.locator('#movie_player').evaluate((p) => p.classList.add('ad-showing'));
    await expect.poll(async () => (await room(0))?.timeline.hold, { timeout: 10_000 }).toBe(true);
    await viewers[2]!.video.locator('video').evaluate((v) => {
      document.querySelector('#movie_player')!.classList.remove('ad-showing');
      (v as HTMLVideoElement).src = '/content-return.mp4';
    });
    await expect
      .poll(() =>
        viewers[2]!.video.locator('video').evaluate((v) => (v as HTMLVideoElement).readyState),
      )
      .toBeGreaterThanOrEqual(3);
    await viewers[2]!.video
      .locator('#movie_player')
      .evaluate((p) => p.classList.remove('ad-showing'));
    await viewers[2]!.video.locator('video').evaluate((v) => {
      v.dispatchEvent(new Event('loadedmetadata'));
      v.dispatchEvent(new Event('canplay'));
    });
    await expect.poll(async () => (await room(0))?.timeline.hold, { timeout: 15_000 }).toBe(false);
    // Rewind from a different viewer, then recover a real pending media response.
    await viewers[0]!.video
      .locator('.ytp-progress-bar')
      .evaluate((b) => b.setAttribute('data-seek', '5'));
    await viewers[0]!.video.locator('.ytp-progress-bar').click();
    await expect.poll(async () => (await room(1))?.timeline.pos).toBeLessThan(7);
    await viewers[1]!.video.bringToFront();
    await viewers[1]!.video.locator('video').evaluate((v) => {
      (v as HTMLVideoElement).src = '/buffer.mp4';
    });
    await expect.poll(async () => (await room(0))?.timeline.hold).toBe(true);
    viewers[1]!.releaseMedia();
    await expect.poll(async () => (await room(0))?.timeline.hold, { timeout: 15_000 }).toBe(false);
    await expect
      .poll(
        async () => {
          const positions = await Promise.all(
            viewers.map((viewer) =>
              viewer.video.locator('video').evaluate((v) => (v as HTMLVideoElement).currentTime),
            ),
          );
          return Math.max(...positions) - Math.min(...positions);
        },
        { timeout: 15_000 },
      )
      .toBeLessThan(0.4);
    // Reloading a watch page must retain membership instead of creating a fourth viewer.
    await viewers[2]!.video.reload();
    await expect.poll(async () => (await room(2))?.members.length).toBe(3);
    await expect
      .poll(
        () => viewers[2]!.video.locator('video').evaluate((v) => (v as HTMLVideoElement).paused),
        { timeout: 15_000 },
      )
      .toBe(false);
    // The dark-themed chat document must never paint an opaque canvas around its controls.
    const chat = viewers[0]!.video.frameLocator('iframe[src*="chat.html"]');
    await expect(chat.locator('html')).toHaveCSS('color-scheme', 'light');
    await expect(chat.locator('html')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(chat.locator('.watch-status')).toHaveCount(0);
    await chat.locator('header').screenshot({ path: '.private/integration/chat-header.png' });
    // A narrow chat (docked beside a small player) still shows that others are here.
    await viewers[0]!.video
      .locator(CHAT_FRAME_SELECTOR)
      .evaluate((frame) => ((frame as HTMLElement).style.width = '270px'));
    const everyone = chat.getByRole('button', { name: /Show everyone in this sesh/ });
    await expect(everyone).toHaveText('+2');
    await everyone.click();
    const people = chat.getByRole('dialog', { name: 'People in this sesh' });
    await expect(people.getByRole('listitem')).toHaveCount(3);
    await viewers[0]!.video.screenshot({ path: '.private/integration/chat-people.png' });
    await people.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(people).toHaveCount(0);
    for (const index of [2, 1]) {
      await send(index, 'sesh:leave', {});
      await expect.poll(async () => (await room(0))?.members.length).toBe(index);
    }
    await send(0, 'sesh:leave', {});
  } finally {
    for (const context of contexts) await context.close();
    for (const profile of profiles) await rm(profile, { recursive: true, force: true });
  }
});
