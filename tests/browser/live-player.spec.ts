import { test, expect, type Page, type Locator } from '@playwright/test';
import { rm } from 'node:fs/promises';
import { servicePage } from '../../packages/shared/src/services';
import { fixtureOrigin, openExtension, hostCurrentVideo, roomKey } from './extension';
import { PLAYERS } from './players';
import { PLAYERS as HTML5_PLAYERS } from '../../apps/extension/src/player/players';

const watchUrl =
  process.env['WATCHSESH_TEST_WATCH_URL'] ?? 'https://www.youtube.com/watch?v=aqz-KE-bpKQ';
const target = servicePage(watchUrl);
const fixture = PLAYERS.find((entry) => entry.id === target?.service.id);

/** Compare both controls in the same paint, normalizing each to its visible styling. */
async function sampleFade(chat: Locator, native: Locator, duration: number) {
  const ref = await native.elementHandle();
  if (!ref) throw new Error('The neighboring player control is missing.');
  try {
    return await chat.evaluate(
      async (control, { neighbour, ms }) => {
        function opacity(which: 'chat' | 'native') {
          let value = 1;
          let node: Element | null = which === 'chat' ? control : neighbour;
          while (node) {
            const style = getComputedStyle(node);
            if (style.display === 'none' || style.visibility === 'hidden') return 0;
            value *= Number(style.opacity);
            const root = node.getRootNode();
            node = node.parentElement ?? (root instanceof ShadowRoot ? root.host : null);
          }
          return value;
        }
        const samples: [number, number][] = [];
        const start = performance.now();
        await new Promise<void>((done) => {
          function read() {
            samples.push([opacity('chat'), opacity('native')]);
            if (performance.now() - start >= ms) done();
            else requestAnimationFrame(read);
          }
          requestAnimationFrame(read);
        });
        const trough = Math.min(...samples.map((row) => row[1]));
        const peak = (index: 0 | 1) => Math.max(...samples.map((row) => row[index]));
        const [maxChat, maxNative] = [peak(0), peak(1)];
        const error = Math.max(
          ...samples.map(([a, b]) => Math.abs(a / (maxChat || 1) - b / (maxNative || 1))),
        );
        return {
          frames: samples.length,
          maxChat,
          maxNative,
          minNative: trough,
          error,
          endsVisible: samples.at(-1)![1] > 0.1,
        };
      },
      { neighbour: ref, ms: duration },
    );
  } finally {
    await ref.dispose();
  }
}

async function roomState(popup: Page) {
  return popup.evaluate(async (key) => {
    type Stored = {
      room?: { code: string; members: unknown[]; timeline: { seq: number; rate: number } };
    };
    const api = (
      globalThis as unknown as {
        chrome: { storage: { local: { get(key: string): Promise<Record<string, Stored>> } } };
      }
    ).chrome;
    return (await api.storage.local.get(key))[key]?.room;
  }, roomKey());
}

test('live player follows its controls and chat keeps two viewers playing', async () => {
  test.setTimeout(150_000);
  test.skip(!process.env['TEST_LOCAL_CERT_PIN'], 'Run via the opt-in live player command.');
  if (!fixture || !target?.mediaId || new URL(watchUrl).protocol !== 'https:') {
    throw new Error('Choose an HTTPS watch page from a supported service.');
  }
  const serviceId = target.service.id;
  const adapter =
    serviceId === 'netflix' || serviceId === 'youtube' ? undefined : HTML5_PLAYERS[serviceId];
  const playerSelector = adapter?.player ?? fixture.player;
  const neighbors =
    adapter?.references ??
    (serviceId === 'netflix'
      ? [
          'button[data-uia="control-next"]',
          'button[data-uia="control-episodes"]',
          'button[data-uia="control-audio-subtitle"]',
          'button[data-uia="control-speed"]',
          'button[data-uia^="control-fullscreen"]',
        ]
      : ['.ytp-settings-button', '.ytp-subtitles-button', '.ytp-fullscreen-button']);
  const viewers: Awaited<ReturnType<typeof openExtension>>[] = [];
  const pages: Page[] = [];
  const popups: Page[] = [];
  const watchTabs: number[] = [];
  try {
    for (let i = 0; i < 2; i++) {
      const viewer = await openExtension({
        livePlayer: true,
        args: ['--autoplay-policy=no-user-gesture-required'],
      });
      viewers.push(viewer);
      const popup = await viewer.context.newPage();
      await popup.goto('chrome-extension://' + viewer.id + '/popup.html');
      const page = await viewer.context.newPage();
      await page.goto(watchUrl, { waitUntil: 'domcontentloaded' });
      const video = page.locator(playerSelector).locator('video:visible').first();
      await expect(
        video,
        'This account-free run needs a playable title on the actual service.',
      ).toBeVisible({ timeout: 20_000 });
      expect(servicePage(page.url())).toMatchObject({
        service: { id: serviceId },
        mediaId: target.mediaId,
      });
      // play() can remain pending indefinitely on a provider's sign-in screen.
      await video.evaluate((v: HTMLVideoElement) => {
        v.muted = true;
        void v.play().catch(() => undefined);
      });
      await expect
        .poll(
          async () => {
            if (
              serviceId === 'youtube' &&
              (await page
                .getByText(/sign in to confirm you.re not a bot/i)
                .first()
                .isVisible())
            ) {
              throw new Error(
                'YouTube requires sign-in for this public video. Live playback could not be verified.',
              );
            }
            return video.evaluate((v: HTMLVideoElement) => !v.paused && v.currentTime > 0.3);
          },
          {
            timeout: 15_000,
            message: 'The provider must play this title in a signed-out browser.',
          },
        )
        .toBe(true);
      const matchingTabs = await popup.evaluate(async (watch) => {
        const api = (
          globalThis as unknown as {
            chrome: { tabs: { query(filter: unknown): Promise<{ id: number; url?: string }[]> } };
          }
        ).chrome;
        return (await api.tabs.query({})).filter((tab) => tab.url === watch).map((tab) => tab.id);
      }, page.url());
      expect(matchingTabs, 'Exactly one tab must match the playing URL.').toHaveLength(1);
      const tabId = matchingTabs[0]!;
      // Read from the installed content script in the main player, excluding embedded previews.
      await expect
        .poll(
          () =>
            popup.evaluate(async (id) => {
              const api = (
                globalThis as unknown as {
                  chrome: {
                    tabs: {
                      sendMessage(
                        id: number,
                        request: unknown,
                        options: { frameId: number },
                      ): Promise<{
                        res?: { service: string; mediaId: string } | null;
                        err?: unknown;
                      }>;
                    };
                  };
                }
              ).chrome;
              const reply = await api.tabs.sendMessage(
                id,
                {
                  id: Date.now(),
                  timestamp: Date.now(),
                  type: 'sync:read',
                },
                { frameId: 0 },
              );
              if (reply?.err)
                throw new Error('The installed content script could not read the player.');
              return reply?.res;
            }, tabId),
          {
            timeout: 30_000,
            message: 'The extension must recognize the requested service and media ID.',
          },
        )
        .toMatchObject({ service: serviceId, mediaId: target.mediaId });
      watchTabs.push(tabId);
      pages.push(page);
      popups.push(popup);
    }
    const [host, guest] = pages as [Page, Page];
    const root = host.locator(playerSelector).first();
    const video = root.locator('video:visible').first();
    const button = root.locator('.watchsesh-player-chat').first();
    const visible = (selector: string) => root.locator(selector).filter({ visible: true }).first();
    let native = visible(neighbors[0]!);
    for (const selector of neighbors) {
      if (await visible(selector).count()) {
        native = visible(selector);
        break;
      }
    }
    await host.bringToFront();
    async function pointAt(control: Locator, fraction = 0.5) {
      const rect = await control.boundingBox();
      if (!rect) throw new Error('The target has no visible bounds.');
      await host.mouse.move(rect.x + rect.width * fraction, rect.y + rect.height * fraction, {
        steps: 20,
      });
    }
    const wake = () => pointAt(video, 1 / 3);
    await wake();
    await expect(button).toBeVisible({ timeout: 15_000 });
    await expect(native).toBeVisible();
    let nativeHoverVisible: boolean | undefined;
    async function idleOverVideo() {
      await pointAt(video);
      const idle = await sampleFade(button, native, 6500);
      if (fixture?.id === 'youtube') {
        expect(
          idle.minNative,
          'The playing YouTube controls must actually disappear during the idle check',
        ).toBeLessThan(0.05);
      }
      expect(idle.error, 'The launcher faded away from its native neighbor').toBeLessThan(0.12);
      return idle;
    }
    for (const [label, hovered] of [
      ['native', native],
      ['chat', button],
    ] as const) {
      const idle = await idleOverVideo();
      await wake();
      await pointAt(hovered);
      await expect.poll(() => hovered.evaluate((el) => el.matches(':hover'))).toBe(true);
      const sample = await sampleFade(button, native, 6500);
      console.info(
        fixture.id,
        label,
        'hover',
        sample.frames,
        'frames',
        'idle',
        idle.frames,
        'frames',
        'maximum normalized difference',
        Math.max(sample.error, idle.error).toFixed(3),
        'native end state',
        sample.endsVisible,
      );
      if (label === 'native') nativeHoverVisible = sample.endsVisible;
      if (label === 'chat')
        expect(sample.endsVisible, 'Hovering WatchSesh changes the native idle policy').toBe(
          nativeHoverVisible,
        );
      expect(sample.frames).toBeGreaterThan(1);
      expect(Math.min(sample.maxChat, sample.maxNative)).toBeGreaterThan(0.25);
      expect(
        sample.error,
        'Normalized same-frame opacity differs from the native neighbor',
      ).toBeLessThan(0.12);
    }
    const afterChat = await idleOverVideo();
    if (serviceId === 'youtube') {
      expect(afterChat.endsVisible, 'Moving off chat must restore native auto-hide.').toBe(false);
    }
    await wake();
    await button.click();
    await hostCurrentVideo(host, 'Host');
    await expect
      .poll(async () => (await roomState(popups[0]!))?.code, { timeout: 12_000 })
      .toBeTruthy();
    const inviteCode = (await roomState(popups[0]!))!.code;
    const join = await popups[1]!.evaluate(
      async ({ origin, code, tabId }) => {
        const api = (
          globalThis as unknown as {
            chrome: {
              runtime: { sendMessage(msg: unknown): Promise<{ err?: string }> };
            };
          }
        ).chrome;
        return api.runtime.sendMessage({
          id: Date.now(),
          timestamp: Date.now(),
          type: 'popup:join',
          data: { origin, code, name: 'Guest', tabId },
        });
      },
      { origin: fixtureOrigin(), code: inviteCode, tabId: watchTabs[1]! },
    );
    expect(join.err).toBeUndefined();
    await expect.poll(async () => (await roomState(popups[0]!))?.members.length).toBe(2);
    const media = [video, guest.locator(playerSelector).locator('video:visible').first()];
    const clocks = () =>
      Promise.all(
        media.map((locator) =>
          locator.evaluate((v: HTMLVideoElement) => ({
            pos: v.currentTime,
            playing: !v.paused && !v.seeking,
          })),
        ),
      );
    await expect
      .poll(
        async () => {
          const [a, b] = await clocks();
          return a!.playing && b!.playing && Math.abs(a!.pos - b!.pos) < 0.6;
        },
        { timeout: 20_000 },
      )
      .toBeTruthy();
    const before = await clocks();
    const sequence = (await roomState(popups[0]!))!.timeline.seq;
    const message = host
      .frameLocator('iframe[src*="chat.html"]')
      .getByRole('textbox', { name: 'Message' });
    await message.click();
    await message.pressSequentially('Playback check');
    await message.press('Enter');
    await expect(message).toHaveValue('');
    await expect
      .poll(async () => (await clocks()).every((s, i) => s.playing && s.pos > before[i]!.pos + 1))
      .toBeTruthy();
    expect((await roomState(popups[0]!))!.timeline.seq).toBe(sequence);
  } finally {
    await Promise.all(
      viewers.map(async ({ context, profile }) => {
        await context.close();
        await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
      }),
    );
  }
});
