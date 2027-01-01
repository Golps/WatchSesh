import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import { rm, readFile, mkdtemp, mkdir } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { media, PLAYERS, servePlayer } from './players';
import { fixtureOrigin, hostCurrentVideo, openExtension, roomKey, saveSettings } from './extension';

// The private dashboard and invitation must stay out of browser failure artifacts.
test.use({ screenshot: 'off', trace: 'off', video: 'off' });

// Render the exact static build at the public origin while DNS is blocked.
// Never send a room code or any request to a real site.
async function website(page: Page) {
  const base = new URL(process.env['TEST_STATIC_SITE'] ?? '');
  if (!['localhost', '127.0.0.1'].includes(base.hostname))
    throw new Error('Local static site required');
  await page.route('https://watchsesh.com/**', async (route) => {
    const { pathname } = new URL(route.request().url());
    if (/^\/(api|parties)\//.test(pathname))
      throw new Error('Unexpected public site backend dependency');
    const response = await page.request.get(base.origin + pathname, { maxRedirects: 0 });
    await route.fulfill({ response });
  });
}

test.describe('first use', () => {
  test('the downloaded Chrome package starts in a new profile without host permission', async ({
    page,
  }) => {
    await website(page);
    await page.goto('https://watchsesh.com/install');
    const ready = page.waitForEvent('download');
    await page.getByRole('link', { name: 'Download Chrome ZIP', exact: true }).click();
    const download = await ready;
    const path = await download.path();
    expect(
      (await readFile(path)).equals(await readFile('apps/web/dist/downloads/watchsesh-chrome.zip')),
    ).toBe(true);
    await mkdir(resolve('.private/integration'), { recursive: true });
    const extracted = await mkdtemp(resolve('.private/integration/exact-'));
    try {
      execFileSync('unzip', ['-q', path, '-d', extracted]);
      const { profile, context, id } = await openExtension({
        extensionDir: extracted,
        manualPairing: true,
      });
      try {
        const popup = await context.newPage();
        await popup.goto('chrome-extension://' + id + '/popup.html');
        await popup.getByLabel('Host or invite link').fill(fixtureOrigin() + '/install#host');
        await expect(popup.getByRole('button', { name: 'Connect to host' })).toBeEnabled();
        const origins = await popup.evaluate(async () => {
          const { permissions } = (
            globalThis as unknown as {
              chrome: { permissions: { getAll(): Promise<{ origins: string[] }> } };
            }
          ).chrome;
          return (await permissions.getAll()).origins;
        });
        expect(origins).not.toContain('https://bravo.localhost/*');
        expect(origins).not.toContain('https://*/*');
      } finally {
        await context.close();
        await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
      }
    } finally {
      await rm(extracted, { recursive: true, force: true });
    }
  });
  test('host setup, existing pairing and a guest invite use the installed extension on the same site', async () => {
    test.setTimeout(90000);
    const origin = fixtureOrigin();
    const key = process.env['TEST_SERVICE_ADMIN_KEY'];
    if (!key) throw new Error('Isolated Worker required');
    const player = PLAYERS.find((p) => p.id === 'youtube')!;
    const profiles: Awaited<ReturnType<typeof openExtension>>[] = [];
    const launch = async (profile?: string) => {
      const client = await openExtension({
        manualPairing: true,
        ...(profile && { profile }),
        ...(!profiles.length && process.env['TEST_LEGACY_EXTENSION']
          ? { extensionDir: process.env['TEST_LEGACY_EXTENSION'] }
          : {}),
        args: ['--autoplay-policy=no-user-gesture-required'],
      });
      profiles.push(client);
      const { context, id } = client;
      await servePlayer(context, player);
      await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin });
      const site = await context.newPage();
      async function pair() {
        await site.locator('#install-next-step').click();
        await expect(site.locator('#install-join-link')).toBeHidden();
        await site.locator('#copy-pair-link').click();
        await expect(site.locator('#install-status')).toContainText('Link copied');
        const link = await site.evaluate(() => navigator.clipboard.readText());
        expect(link === site.url() && new URL(link).origin === origin).toBe(true);
        await site.evaluate(() => navigator.clipboard.writeText(''));
        const popup = await context.newPage();
        await popup.goto('chrome-extension://' + id + '/popup.html');
        await popup.getByLabel('Host or invite link').fill(link);
        const connected = context.waitForEvent('page');
        await popup.getByRole('button', { name: 'Connect to host' }).click();
        const next = await connected;
        await next.waitForURL(link);
        await expect(next.locator('#install-join-link')).toBeVisible({ timeout: 15000 });
        await popup.close();
        await site.close();
        return next;
      }
      return { context, site, pair, profile: client.profile };
    };
    // A browser-native permission dialog is outside Playwright. Only the local
    // test origins are pre-granted by the parent runner. The actual popup and
    // the origin validation, reload and bridge are exercised here.
    try {
      const host = await launch();
      const resume = origin + '/install#host';
      await host.site.goto(resume);
      await expect(host.site.locator('#install-browser')).toBeVisible();
      const dashboard = await host.pair();
      await expect(dashboard.locator('#install-join-link')).toHaveAttribute(
        'href',
        '/owner#first-room',
      );
      await dashboard.reload();
      await expect(dashboard.locator('#install-join-link')).toBeVisible();
      await expect(dashboard.locator('#install-browser')).toBeHidden();
      await dashboard.getByRole('link', { name: 'Open Host dashboard' }).click();
      await dashboard.waitForURL(origin + '/owner#first-room');
      await dashboard.locator('#owner-key').fill(key);
      await dashboard.getByRole('button', { name: 'Unlock' }).click();
      await dashboard.getByRole('button', { name: 'Create first room' }).click();
      await dashboard.locator('#member-name').fill('Host');
      await dashboard.locator('#video-url').fill(player.watchUrl);
      await dashboard.locator('#submit-room').click();
      await expect(dashboard.locator('#connect-panel')).toHaveAttribute('data-state', 'found');
      const ticket = dashboard.locator('#invite-panel');
      await expect(ticket).toContainText('Connect your video first');
      const videoTab = host.context.waitForEvent('page');
      await dashboard.locator('#connect-video').click();
      const hostVideo = await videoTab;
      await hostVideo.waitForURL(player.watchUrl);
      await expect(dashboard.locator('#connect-panel')).toHaveAttribute('data-state', 'connected', {
        timeout: 15000,
      });
      await dashboard.bringToFront();
      await expect(ticket).not.toContainText('Connect your video first');
      await expect(ticket).toContainText('Share this link');
      await dashboard.locator('#copy-invite-ticket').click();
      await expect(dashboard.locator('#notice')).toContainText('Invite copied');
      const invite = await dashboard.evaluate(() => navigator.clipboard.readText());
      await dashboard.evaluate(() => navigator.clipboard.writeText(''));
      expect(
        invite === dashboard.url() && !invite.includes(key) && new URL(invite).origin === origin,
      ).toBe(true);
      const guest = await launch();
      await website(guest.site);
      await guest.site.goto('https://watchsesh.com/');
      await guest.site.locator('#hero-join-code').fill(invite);
      await guest.site.locator('#hero-join-code').press('Enter');
      await expect(guest.site.locator('#invite-host')).toHaveText(new URL(origin).host);
      await guest.site.locator('#open-host-invite').click();
      await guest.site.waitForURL(invite);
      await guest.site.locator('#get-video-setup').click();
      await expect(guest.site.locator('#install-resume')).toBeHidden();
      await expect(guest.site.getByRole('link', { name: 'Host dashboard' })).toHaveCount(0);
      const guestVideo = await guest.pair();
      const link = await guestVideo
        .locator('#install-join-link')
        .evaluate((el: HTMLAnchorElement) => el.href);
      expect(link === invite).toBe(true);
      await guestVideo.locator('#install-join-link').click();
      await guestVideo.waitForURL(player.watchUrl, { timeout: 20000 });
      await expect(dashboard.locator('#members li')).toHaveCount(2);
      const composer = guestVideo
        .frameLocator('iframe[src*="chat.html"]')
        .getByPlaceholder('Message the sesh');
      await composer.fill('Here for the movie');
      await composer.press('Enter');
      await expect(dashboard.locator('#messages')).toContainText('Here for the movie');
      const direct = await guest.context.newPage();
      await direct.goto(invite);
      await expect(direct.locator('#notice')).toContainText('already in this sesh');
      await expect(dashboard.locator('#members li')).toHaveCount(2);
      async function follow(video: Page) {
        const toggle = dashboard.locator('[data-control="toggle"]');
        await dashboard.bringToFront();
        await expect(toggle).toHaveAccessibleName('Play for everyone', { timeout: 15000 });
        await toggle.click();
        const start = (await media(hostVideo)).pos;
        await expect
          .poll(
            async () => {
              const both = await Promise.all([media(hostVideo), media(video)]);
              return both.every((v) => v.playable && !v.paused && v.pos > start + 0.5);
            },
            { timeout: 15000 },
          )
          .toBe(true);
        await expect(toggle).toHaveAccessibleName('Pause for everyone');
        await toggle.click();
        await expect
          .poll(
            async () => {
              const both = await Promise.all([media(hostVideo), media(video)]);
              return both.every((v) => v.playable && v.paused && v.pos > start + 0.4);
            },
            { timeout: 15000 },
          )
          .toBe(true);
        const [a, b] = await Promise.all([media(hostVideo), media(video)]);
        const gap = Math.round(Math.abs(a.pos - b.pos) * 1000);
        console.log('First-room paused media difference (ms) = ' + gap);
        expect(gap).toBeLessThanOrEqual(400);
      }
      await follow(guestVideo);
      await guest.context.close();
      const rejoined = await launch(guest.profile);
      await rejoined.site.goto(invite);
      await rejoined.site.waitForURL(player.watchUrl, { timeout: 20000 });
      await expect(dashboard.locator('#members li')).toHaveCount(2);
      await follow(rejoined.site);
      await expect(
        dashboard.locator('#messages').getByText('Here for the movie', { exact: true }),
      ).toHaveCount(1);
      await dashboard.locator('#leave').click();
      await expect(dashboard.locator('#home')).toBeVisible();
    } finally {
      for (const { context, profile } of profiles) {
        await context.close();
        await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
      }
    }
  });
});

test('an expired invite explains the first failed rejoin without opening a player', async () => {
  const { context, profile, id } = await openExtension();
  try {
    // A browser can retain a seat after its watch tab and the room are gone.
    const code = 'QA234DEFGH';
    const invite = fixtureOrigin() + '/join#room=' + code;
    const site = await context.newPage();
    await saveSettings(context, id, {
      name: 'Returning viewer',
      sesh: {
        membership: { code, memberId: 'viewer', token: 'expired-fixture' },
        room: null,
        tabId: null,
        link: 'live',
        notice: null,
        ended: null,
        rejoin: null,
      },
    });
    const pages = context.pages().length;
    await site.goto(invite);
    await expect(site.locator('#form-error')).toHaveAttribute('data-support-code', /^J0[18]$/);
    await expect(site.locator('#form-error')).toContainText('Ask your host for a fresh invite.');
    await expect(site.locator('#form-error')).toBeVisible();
    await expect(site).toHaveURL(invite);
    expect(context.pages()).toHaveLength(pages);
  } finally {
    await context.close();
    await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('installed extension preserves join errors across the background boundary', async () => {
  const { profile, context, id } = await openExtension();
  try {
    const page = await context.newPage();
    await page.goto(`chrome-extension://${id}/popup.html`);
    const join = (site: string) =>
      page.evaluate(async (origin) => {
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
        const tabs = await api.tabs.query({ active: true });
        return api.runtime.sendMessage({
          id: 1,
          type: 'popup:join',
          timestamp: Date.now(),
          data: { origin, code: 'QA234DEFGH', name: 'Test viewer', tabId: tabs[0]!.id },
        });
      }, site);
    expect((await join('https://other.test')).err).toMatchObject({ code: 'E01' });
    const result = await join(fixtureOrigin());
    expect(
      result.err,
      'A nonexistent room must return a catalogued error, never an uncaught exception',
    ).toMatchObject({ code: 'J01' });
  } finally {
    await context.close();
    await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

const CHAT_FRAME_SELECTOR = 'iframe[src*="chat.html"]';

test('three installed viewers create, join, seek and recover from an ad', async () => {
  test.setTimeout(120_000);
  const profiles: string[] = [];
  const contexts: BrowserContext[] = [];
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
                members: Array<{ wait: string | null }>;
                control: 'host' | 'everyone';
                timeline: { hold: boolean; pos: number; seq: number; rate: number };
              };
            }
          >
        >;
      };
    };
    tabs: {
      query(data: Record<string, unknown>): Promise<{ id: number }[]>;
      sendMessage(id: number, data: unknown): Promise<{ res?: unknown }>;
    };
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
      const { profile, context, id } = await openExtension({
        args: [
          '--autoplay-policy=no-user-gesture-required',
          ...(i === 2 ? ['--user-agent=WatchSesh-Delayed-Viewer'] : []),
        ],
      });
      profiles.push(profile);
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
            body: `<!doctype html>
              <html>
                <head>
                  <title>Playback fixture - YouTube</title>
                  <style>
                    body { margin: 0; background: #111 }
                    #movie_player { position: relative; width: 800px; height: 450px }
                    video { width: 100%; height: 100% }
                    .ytp-chrome-bottom { position: absolute; bottom: 0; height: 48px; width: 100% }
                    .ytp-right-controls { position: absolute; right: 0; bottom: 0; width: 200px; height: 48px }
                  </style>
                </head>
                <body><ytd-app><ytd-watch-flexy video-id="aqz-KE-bpKQ">
                  <div id="movie_player">
                    <video class="html5-main-video" src="/fixture.mp4" muted preload="auto"></video>
                    <div class="ytp-chrome-bottom">
                      <span class="ytp-time-duration"></span>
                      <button class="fixture-play" onclick="document.querySelector('video').play()">Play</button>
                      <button class="fixture-pause" onclick="document.querySelector('video').pause()">Pause</button>
                      <button class="ytp-progress-bar" data-seek="20"
                        onclick="document.querySelector('video').currentTime=Number(this.dataset.seek)">Seek to 20</button>
                      <div class="ytp-right-controls"></div>
                    </div>
                  </div>
                  <ytd-watch-metadata><div id="top-row"><div id="owner">Test channel</div></div></ytd-watch-metadata>
                </ytd-watch-flexy></ytd-app></body>
              </html>`,
          });
        }
      });
      const popup = await context.newPage();
      await popup.goto(`chrome-extension://${id}/popup.html`);
      await saveSettings(context, id, { name: `Viewer ${i + 1}`, theme: 'dark' });
      const video = await context.newPage();
      video.on('pageerror', (error) => console.log('fixture error', error.message));
      const watchUrl = 'https://www.youtube.com/watch?v=aqz-KE-bpKQ';
      await video.goto(i === 0 ? 'https://www.youtube.com/' : watchUrl);
      if (i === 0) {
        // Start the real content script on the catalog before using YouTube's
        // in-page URL change. Its browser sender can still name the catalog.
        await expect
          .poll(() =>
            popup.evaluate(async () => {
              try {
                const api = (globalThis as unknown as { chrome: Api }).chrome;
                const [tab] = await api.tabs.query({ url: 'https://www.youtube.com/*' });
                if (!tab) return false;
                const answer = await api.tabs.sendMessage(tab.id, {
                  id: Date.now(),
                  timestamp: Date.now(),
                  type: 'sync:read',
                });
                return answer?.res === null;
              } catch {
                return false;
              }
            }),
          )
          .toBe(true);
        await video.evaluate((url) => {
          history.pushState(null, '', url);
          document.querySelector('video')!.src = '/fixture.mp4?watch=1';
          window.dispatchEvent(new Event('yt-navigate-finish'));
        }, watchUrl);
      }
      await expect
        .poll(() => video.locator('video').evaluate((v) => (v as HTMLVideoElement).readyState))
        .toBeGreaterThanOrEqual(3);
      viewers.push({ popup, video, releaseMedia });
    }
    // The 30-second host clip can end while the other profiles start and pair.
    for (const { video } of viewers) {
      await video.locator('video').evaluate(async (v: HTMLVideoElement) => {
        const duration = Math.floor(v.duration);
        document.querySelector('.ytp-time-duration')!.textContent =
          Math.floor(duration / 60) + ':' + String(duration % 60).padStart(2, '0');
        await v.play();
      });
    }
    const send = async (index: number, type: string, data: Record<string, unknown> | 'host') => {
      const result = await viewers[index]!.popup.evaluate(
        async (request) => {
          const api = (globalThis as unknown as { chrome: Api }).chrome;
          const tabs = await api.tabs.query({ url: 'https://www.youtube.com/*' });
          return api.runtime.sendMessage({
            id: Date.now(),
            timestamp: Date.now(),
            type: request.type,
            data:
              typeof request.data === 'object'
                ? { ...request.data, tabId: tabs[0]!.id }
                : request.data,
          });
        },
        { type, data },
      );
      expect(result.err, `${type} must succeed through real extension messaging`).toBeUndefined();
    };
    const room = (index: number) =>
      viewers[index]!.popup.evaluate(async (key) => {
        const api = (globalThis as unknown as { chrome: Api }).chrome;
        return (await api.storage.local.get(key))[key]?.room;
      }, roomKey());
    await viewers[0]!.video
      .getByRole('button', { name: 'Watch together', exact: true })
      .click({ timeout: 10_000 });
    const lobby = await hostCurrentVideo(viewers[0]!.video, 'Viewer 1');
    await expect.poll(async () => (await room(0))?.code, { timeout: 40_000 }).toBeTruthy();
    const code = (await room(0))!.code;
    // A solo host can play through their own ad. The second viewer must wait
    // rather than starting the show while the host still sees the ad.
    await expect.poll(async () => (await room(0))?.timeline.rate).toBe(1);
    const hostAd = viewers[0]!.video.locator('#movie_player');
    await hostAd.evaluate((el) => el.classList.add('ad-showing'));
    await expect.poll(async () => (await room(0))?.members[0]?.wait).toBe('ad');
    await send(1, 'popup:join', { origin: fixtureOrigin(), code, name: 'Viewer 2' });
    await expect.poll(async () => (await room(1))?.timeline.hold).toBe(true);
    await expect
      .poll(() => viewers[1]!.video.locator('video').evaluate((v: HTMLVideoElement) => v.paused))
      .toBe(true);
    await hostAd.evaluate((el) => el.classList.remove('ad-showing'));
    await expect.poll(async () => (await room(1))?.timeline.hold, { timeout: 15000 }).toBe(false);
    // The third person follows the real website invite, through its content-script
    // bridge and back into the same tab's player. Popup-only tests miss this path.
    const base = fixtureOrigin();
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
    const playerSpread = async () => {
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
      return Math.round((Math.max(...positions) - Math.min(...positions)) * 1000);
    };
    const checkSpread = async (stage: string, limit: number, timeout: number) => {
      let spread = Infinity;
      await expect
        .poll(async () => (spread = await playerSpread()), { timeout, message: stage })
        .toBeLessThan(limit);
      console.log(`Three-player media clock spread at ${stage} (ms) = ${spread}`);
    };
    await checkSpread('admission', 500, 5000);
    // Watch two seconds of actual media advancement after convergence. Count
    // native player interventions, independent of frame rate or CPU speed.
    const interventions = await Promise.all(
      viewers.map(({ video }) =>
        video.locator('video').evaluate(
          (el: HTMLVideoElement) =>
            new Promise<{
              pauses: number;
              seeks: number;
              rateChanges: number;
            }>((done, reject) => {
              const start = el.currentTime;
              const counts = { pauses: 0, seeks: 0, rateChanges: 0 };
              const events = new AbortController();
              const listen = { signal: events.signal };
              const timeout = setTimeout(() => {
                events.abort();
                reject(new Error('Steady playback did not advance on the decoder.'));
              }, 20000);
              el.addEventListener('pause', () => counts.pauses++, listen);
              el.addEventListener('seeking', () => counts.seeks++, listen);
              el.addEventListener('ratechange', () => counts.rateChanges++, listen);
              el.addEventListener(
                'timeupdate',
                () => {
                  if (el.currentTime - start < 2) return;
                  clearTimeout(timeout);
                  events.abort();
                  done(counts);
                },
                listen,
              );
            }),
        ),
      ),
    );
    console.log('Settled decoder events', JSON.stringify(interventions));
    for (const counts of interventions) {
      expect(counts.pauses, 'a settled viewer must not pause the room').toBe(0);
      expect(counts.seeks, 'a settled viewer must not repeatedly reposition').toBeLessThan(2);
      expect(counts.rateChanges, 'drift corrections must not churn the playback rate').toBeLessThan(
        5,
      );
    }
    await checkSpread('steady playback', 500, 5000);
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
    await checkSpread('before ad', 400, 15_000);
    const otherAd = viewers[1]!.video.locator('#movie_player');
    const returning = viewers[2]!.video.locator('video');
    const waits = async () => (await room(0))!.members.map((m) => m.wait ?? '').toSorted();
    await otherAd.evaluate((el) => el.classList.add('ad-showing'));
    await viewers[2]!.video.locator('#movie_player').evaluate((p) => p.classList.add('ad-showing'));
    await expect.poll(waits, { timeout: 10_000 }).toEqual(['', 'ad', 'ad']);
    const held = (await room(0))!.timeline;
    expect(held.hold).toBe(true);
    expect(held.pos).toBeGreaterThanOrEqual(19);
    // The ad marker disappears before the old clock does. The second ad
    // keeps the room held through both the stale clock and movie autoplay.
    await returning.evaluate(async (v: HTMLVideoElement) => {
      v.pause();
      const landed = new Promise<void>((resolveSeek) => {
        v.addEventListener('seeked', () => resolveSeek(), { once: true });
      });
      v.currentTime = 1;
      await landed;
      document.querySelector('#movie_player')!.classList.remove('ad-showing');
    });
    await expect.poll(waits, { timeout: 10_000 }).toEqual(['', 'ad', 'buffering']);
    expect((await room(0))!.timeline).toEqual(held);
    await returning.evaluate((v: HTMLVideoElement) => {
      v.addEventListener(
        'canplay',
        () => {
          void v.play().catch(() => undefined);
        },
        { once: true },
      );
      v.addEventListener(
        'play',
        () => {
          v.dataset['autoplayed'] = 'yes';
        },
        { once: true },
      );
      v.src = '/content-return.mp4';
    });
    await expect(returning).toHaveAttribute('data-autoplayed', 'yes');
    await expect
      .poll(() =>
        returning.evaluate(
          (v: HTMLVideoElement, pos) => ({
            paused: v.paused,
            seeking: v.seeking,
            playable: v.readyState >= 3,
            aligned: Math.abs(v.currentTime - pos) <= 0.1,
          }),
          held.pos,
        ),
      )
      .toEqual({ paused: true, seeking: false, playable: true, aligned: true });
    await expect.poll(waits).toEqual(['', '', 'ad']);
    expect((await room(0))!.timeline).toEqual(held);
    await otherAd.evaluate((el) => el.classList.remove('ad-showing'));
    await expect.poll(async () => (await room(0))?.timeline.hold, { timeout: 15_000 }).toBe(false);
    await checkSpread('ad recovery', 400, 15_000);
    expect((await room(0))!.timeline).toMatchObject({ seq: held.seq + 1, rate: 1 });
    // The clip lasts 30 seconds. Rewind it so the ad checks below cannot reach its end.
    await viewers[0]!.video
      .locator('.ytp-progress-bar')
      .evaluate((b) => b.setAttribute('data-seek', '5'));
    await viewers[0]!.video.locator('.ytp-progress-bar').click();
    await expect.poll(async () => (await room(1))?.timeline.pos).toBeLessThan(7);
    await checkSpread('rewind before the ads', 400, 15_000);
    // A marker-only ad can reuse the already decoded content and its duration.
    const summary = typingChat.locator('header .summary');
    const chatPosition = () =>
      typingChat.locator('.messages').evaluate((el) => [el.offsetTop, el.clientHeight]);
    await expect(summary).toContainText('3 watching together');
    const beforeHold = await chatPosition();
    const adPlayer = viewers[2]!.video.locator('#movie_player');
    await adPlayer.evaluate((element) => element.classList.add('ad-showing'));
    await expect.poll(async () => (await room(0))?.timeline.hold, { timeout: 10000 }).toBe(true);
    await expect(summary).toContainText('watching an ad');
    const playOn = typingChat.getByRole('button', { name: /^Continue without / });
    await expect(playOn).toBeVisible();
    expect(await chatPosition()).toEqual(beforeHold);
    await adPlayer.evaluate((element) => element.classList.remove('ad-showing'));
    await expect.poll(async () => (await room(0))?.timeline.hold, { timeout: 15000 }).toBe(false);
    await expect(summary).toContainText('3 watching together');
    expect(await chatPosition()).toEqual(beforeHold);
    // Playing on leaves the ad viewer behind until their own ad ends.
    await adPlayer.evaluate((element) => element.classList.add('ad-showing'));
    await expect(playOn).toBeVisible({ timeout: 10_000 });
    await playOn.click({ timeout: 10_000 });
    await expect.poll(async () => (await room(0))?.timeline.hold).toBe(false);
    expect((await room(0))!.members[2]).toMatchObject({ wait: null, behind: true });
    await expect(playOn).toBeHidden();
    expect(await chatPosition()).toEqual(beforeHold);
    await adPlayer.evaluate((element) => element.classList.remove('ad-showing'));
    await expect.poll(async () => (await room(0))?.members[2]?.behind ?? false).toBe(false);
    await checkSpread('playing on past an ad', 400, 15_000);
    // Rewind from a different viewer, then recover a real pending media response.
    await viewers[0]!.video
      .locator('.ytp-progress-bar')
      .evaluate((b) => b.setAttribute('data-seek', '5'));
    await viewers[0]!.video.locator('.ytp-progress-bar').click();
    await expect.poll(async () => (await room(1))?.timeline.pos).toBeLessThan(7);
    await viewers[1]!.video.bringToFront();
    // A newly joined/positioning decoder is allowed to catch up by itself.
    // Wait until the guest is actually advancing before stalling its media.
    const guestDecoder = viewers[1]!.video.locator('video');
    await expect
      .poll(
        () =>
          guestDecoder.evaluate(
            (video: HTMLVideoElement) =>
              !video.seeking && !video.paused && video.currentTime > 6.5 && video.currentTime < 12,
          ),
        { timeout: 12000 },
      )
      .toBe(true);
    // A clean departure during playback must not hold the remaining viewers.
    await send(2, 'sesh:leave', {});
    await expect.poll(async () => (await room(0))?.members.length).toBe(2);
    expect((await room(0))?.timeline.hold).toBe(false);
    expect((await room(0))?.timeline.rate).toBe(1);
    await viewers[1]!.video.locator('video').evaluate((v) => {
      (v as HTMLVideoElement).src = '/buffer.mp4';
    });
    await expect.poll(async () => (await room(0))?.timeline.hold, { timeout: 15000 }).toBe(true);
    // A guest rejoining over the delayed connection must inherit this hold.
    // Their arrival cannot release the other viewer's outstanding media request.
    await send(2, 'popup:join', { origin: fixtureOrigin(), code, name: 'Viewer 3' });
    await expect.poll(async () => (await room(0))?.members.length).toBe(3);
    await expect.poll(async () => (await room(2))?.timeline.hold).toBe(true);
    await expect
      .poll(() => viewers[2]!.video.locator('video').evaluate((v: HTMLVideoElement) => v.paused))
      .toBe(true);
    expect((await room(0))!.members.some((m) => m.wait === 'buffering')).toBe(true);
    // The lobby still offers Pause while the movie waits to restart automatically.
    const toggle = lobby.locator('[data-control="toggle"]');
    await expect(lobby.locator('#playback-label')).toHaveText('Waiting');
    await expect(toggle).toHaveAccessibleName('Pause for everyone');
    await expect(toggle.locator('.when-playing')).toHaveCSS('opacity', '1');
    // Start the recovery clock when the delayed movie can actually play.
    await guestDecoder.evaluate((video: HTMLVideoElement) => {
      video.addEventListener(
        'canplay',
        () => {
          video.dataset['playable'] = String(Date.now());
        },
        { once: true },
      );
    });
    viewers[1]!.releaseMedia();
    await expect.poll(async () => (await room(0))?.timeline.hold, { timeout: 15_000 }).toBe(false);
    await checkSpread('buffer recovery', 400, 15_000);
    const playable = Number(await guestDecoder.getAttribute('data-playable'));
    expect(playable).toBeGreaterThan(0);
    const samples: number[] = [];
    const elapsed: number[] = [];
    for (let i = 0; i < 10; i++) {
      samples.push(await playerSpread());
      elapsed.push(Date.now() - playable);
      if (i < 9) await viewers[0]!.video.waitForTimeout(200);
    }
    console.log('Recovery samples (ms)', JSON.stringify({ elapsed, samples }));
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
    const invite = chat.getByRole('button', { name: 'Invite', exact: true });
    await expect(chat.locator('.room-code')).toHaveCount(0);
    await invite.click();
    const dialog = chat.getByRole('dialog', { name: 'Invite friends' });
    await expect(dialog.locator('.room-code strong')).toHaveText(code);
    await expect(dialog.getByRole('button', { name: 'Copy invite link' })).toBeVisible();
    await dialog.press('Escape');
    await expect(invite).toBeFocused();
    await expect(chat.locator('.room-code')).toHaveCount(0);

    const settings = chat.getByRole('button', { name: 'Session settings' });
    await settings.click();
    await expect(chat.getByRole('button', { name: 'Leave sesh' })).toBeVisible();
    await expect(chat.getByText('Chat ping', { exact: false })).toBeVisible();
    await chat.getByRole('dialog', { name: 'Session settings' }).press('Escape');
    await expect(settings).toBeFocused();

    // A narrow chat (docked beside a small player) still shows that others are here.
    await viewers[0]!.video
      .locator(CHAT_FRAME_SELECTOR)
      .evaluate((frame) => ((frame as HTMLElement).style.width = '270px'));
    const everyone = chat.getByRole('button', { name: /Show everyone in this sesh/ });
    await expect(everyone).toHaveText('+2');
    const fits = await chat.locator('header').evaluate((el) => el.scrollWidth <= el.clientWidth);
    expect(fits).toBe(true);
    await everyone.click();
    const people = chat.getByRole('dialog', { name: 'People in this sesh' });
    await expect(people.getByRole('listitem')).toHaveCount(3);
    await viewers[0]!.video.screenshot({ path: '.private/integration/chat-people.png' });
    await people.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(people).toHaveCount(0);
    // In a paused host-only room, a rejected guest scrub must put their
    // decoder back even after it has already aligned once to this sequence.
    await send(0, 'sesh:control', 'host');
    await expect.poll(async () => (await room(1))?.control).toBe('host');
    await viewers[0]!.video.locator('.fixture-pause').click();
    await expect.poll(async () => (await room(0))?.timeline.rate).toBe(0);
    const hostSeek = viewers[0]!.video.locator('.ytp-progress-bar');
    await hostSeek.evaluate((button) => button.setAttribute('data-seek', '3'));
    await hostSeek.click();
    await expect.poll(async () => (await room(0))?.timeline.pos).toBeCloseTo(3, 0);
    const guestClock = () => guestDecoder.evaluate((el: HTMLVideoElement) => el.currentTime);
    await expect.poll(guestClock).toBeCloseTo(3, 0);
    const paused = (await room(1))!.timeline;
    const requested = guestDecoder.evaluate(
      (el: HTMLVideoElement) =>
        new Promise<number>((done) => {
          el.addEventListener('seeking', () => done(el.currentTime), { once: true });
        }),
    );
    await viewers[1]!.video.locator('.ytp-progress-bar').click();
    expect(await requested).toBeCloseTo(20, 0);
    await expect.poll(guestClock).toBeCloseTo(3, 0);
    expect((await room(0))!.timeline.seq).toBe(paused.seq);
    await viewers[0]!.video.bringToFront();
    await viewers[0]!.video.getByRole('button', { name: 'Play', exact: true }).click();
    await expect.poll(async () => (await room(1))?.timeline.rate).toBe(1);
    await expect.poll(guestClock, { timeout: 10_000 }).toBeGreaterThan(3.5);
    // This time the host cancels an automatic restart through the actual lobby.
    // Clearing the ad must leave the held position paused until an explicit Play.
    await otherAd.evaluate((el) => el.classList.add('ad-showing'));
    await expect.poll(waits, { timeout: 10_000 }).toEqual(['', '', 'ad']);
    const pending = (await room(0))!.timeline;
    expect(pending.hold).toBe(true);
    await lobby.bringToFront();
    await expect(lobby.locator('#playback-label')).toHaveText('Waiting');
    await lobby.getByRole('button', { name: 'Pause for everyone' }).click();
    await expect
      .poll(async () => (await room(0))!.timeline)
      .toMatchObject({
        seq: pending.seq + 1,
        pos: pending.pos,
        hold: false,
        rate: 0,
      });
    await otherAd.evaluate((el) => el.classList.remove('ad-showing'));
    await expect.poll(waits, { timeout: 10_000 }).toEqual(['', '', '']);
    await expect(lobby.locator('#playback-label')).toHaveText('Paused');
    await expect(toggle).toHaveAccessibleName('Play for everyone');
    await expect(toggle.locator('.when-paused')).toHaveCSS('opacity', '1');
    expect((await room(0))!.timeline.seq).toBe(pending.seq + 1);
    await toggle.click();
    await checkSpread('explicit resume after ad', 400, 15_000);
    // On an unrelated page there is no content script to clear the guest's ad.
    await otherAd.evaluate((el) => el.classList.add('ad-showing'));
    await expect.poll(waits, { timeout: 10_000 }).toEqual(['', '', 'ad']);
    const guest = viewers[1]!.video;
    const watch = guest.url();
    await guest.goto('about:blank');
    await expect.poll(waits, { timeout: 10_000 }).toEqual(['', '', '']);
    await expect.poll(async () => (await room(0))?.timeline.rate).toBe(1);
    await expect(guest).toHaveURL('about:blank');
    await guest.goto(watch);
    await expect.poll(guestClock, { timeout: 10_000 }).toBeGreaterThan(3);
    await viewers[0]!.video.bringToFront();
    for (const index of [2, 1]) {
      await send(index, 'sesh:leave', {});
      await expect.poll(async () => (await room(0))?.members.length).toBe(index);
    }
    await settings.click();
    await chat.getByRole('button', { name: 'Leave sesh' }).click();
    const leave = chat.getByRole('dialog', { name: 'Leave this sesh?' });
    await expect(leave).toHaveAccessibleDescription(/Only you will leave.*can keep watching/);
    for (const dismiss of ['Stay', 'Escape']) {
      if (dismiss === 'Stay') await leave.getByRole('button', { name: 'Stay' }).click();
      else await leave.press('Escape');
      await expect(leave).toHaveCount(0);
      await expect(settings).toBeFocused();
      expect((await room(0))?.code).toBe(code);
      await settings.click();
      await chat.getByRole('button', { name: 'Leave sesh' }).click();
    }
    await leave.getByRole('button', { name: 'Leave sesh' }).click();
    await expect.poll(() => room(0)).toBeFalsy();
    const traffic = await viewers[2]!.popup.request.get(fixtureOrigin() + '/__fixture/traffic');
    expect(traffic.ok()).toBe(true);
    const { uplink, downlink } = await traffic.json();
    expect(
      Math.min(uplink, downlink),
      'the delayed guest used the shaped room connection',
    ).toBeGreaterThan(0);
  } finally {
    for (const context of contexts) await context.close();
    for (const profile of profiles)
      await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
