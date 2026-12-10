import { test, expect, type Locator, type Page } from '@playwright/test';
import sharp from 'sharp';
import { SERVICES } from '../../packages/shared/src/services/index';
import { hostCurrentVideo, roomKey, saveSettings, withExtension } from './extension';
import { PLAYERS, servePlayer, type Player } from './players';
import { CHAT_GLYPH } from '../../apps/extension/src/overlay/player-chat-button';

// One set of checks for WatchSesh's chat button on a watch page, run against a
// stand-in for every supported service. They check what a viewer would see:
// the same plain chat bubble in the player's own control row, the size and
// colour of the buttons beside it, nothing painted behind it, fading exactly
// with the player's controls, and keeping the player awake while pointed at,
// like the player's own buttons. Adding a service means adding its fixture
// and its entry in players/index.ts; these checks then apply to it unchanged.

type Box = { x: number; y: number; width: number; height: number };

const CHAT_FRAME = 'iframe[src*="chat.html"]';

/** How visible an element really is: its own opacity times every ancestor's. */
const visibility = (target: Locator): Promise<number> =>
  target.evaluate((element) => {
    let opacity = 1;
    for (let node: Element | null = element; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.display === 'none' || style.visibility === 'hidden') return 0;
      opacity *= Number.parseFloat(style.opacity);
    }
    return Math.round(opacity * 100) / 100;
  });

const box = async (target: Locator): Promise<Box> => {
  const found = await target.boundingBox();
  expect(found, 'the element must be laid out').not.toBeNull();
  return found!;
};

const overlaps = (a: Box, b: Box): boolean =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

const colour = (target: Locator): Promise<string> =>
  target.evaluate((element) => getComputedStyle(element).color);

/** The chat button, which is always inside the player's own controls. */
const chatButton = (page: Page, player: Player, name: string | RegExp): Locator =>
  page.locator(player.controls).getByRole('button', { name });

/** The transform the player gives an icon under the pointer, read from the icon's holder. */
const hoverMotion = async (page: Page, button: Locator): Promise<string> => {
  await button.hover();
  // Let any hover transition finish.
  await page.waitForTimeout(400);
  return button.locator('svg').evaluate((svg) => getComputedStyle(svg.parentElement!).transform);
};

/** Everything a viewer sees of the chat button, checked against the player's own buttons. */
async function behavesLikeANativeButton(page: Page, player: Player, name: string | RegExp) {
  const button = chatButton(page, player, name);
  const neighbour = page.locator(player.neighbour);
  await expect(button).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => visibility(button)).toBe(1);

  await test.step('the same chat bubble on every service', async () => {
    const drawn = await button.locator('svg path').evaluate((path) => ({
      d: path.getAttribute('d'),
      fill: path.getAttribute('fill'),
      stroke: path.getAttribute('stroke'),
    }));
    expect(drawn).toEqual({ d: CHAT_GLYPH, fill: 'none', stroke: 'currentColor' });
    expect(await button.locator('svg').count()).toBe(1);
  });

  await test.step('the size and colour of the buttons beside it', async () => {
    const own = await box(button);
    const native = await box(neighbour);
    expect([Math.round(own.width), Math.round(own.height)]).toEqual([
      Math.round(native.width),
      Math.round(native.height),
    ]);
    expect(Math.abs(own.y + own.height / 2 - (native.y + native.height / 2))).toBeLessThan(1);
    expect(overlaps(own, native), 'the chat button covers a native one').toBe(false);
    expect(await colour(button)).toBe(await colour(neighbour));
  });

  await test.step('nothing painted behind the bubble', async () => {
    // With the video hidden, the corners of the button show the player's background.
    const area = await box(button);
    const video = page.locator(`${player.player} video`);
    const background = await page
      .locator(player.player)
      .evaluate((element) => getComputedStyle(element).backgroundColor);
    await page.mouse.move(0, 0);
    await video.evaluate((element) => ((element as HTMLElement).style.visibility = 'hidden'));
    try {
      const { data, info } = await sharp(await page.screenshot({ clip: area }))
        .removeAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      for (const [x, y] of [
        [1, 1],
        [info.width - 2, 1],
        [1, info.height - 2],
        [info.width - 2, info.height - 2],
      ] as const) {
        const at = (y * info.width + x) * info.channels;
        expect(
          `rgb(${data[at]}, ${data[at + 1]}, ${data[at + 2]})`,
          'something is painted behind the chat button',
        ).toBe(background);
      }
    } finally {
      await video.evaluate((element) => ((element as HTMLElement).style.visibility = ''));
    }
  });

  await test.step('the chat frame stays out of the way', async () => {
    const frame = page.locator(CHAT_FRAME);
    await expect(frame).toHaveCSS('opacity', '0');
    await expect(frame).toHaveCSS('pointer-events', 'none');
  });

  await test.step('the player’s own hover motion', async () => {
    expect(await hoverMotion(page, button)).toBe(await hoverMotion(page, neighbour));
    await page.mouse.move(0, 0);
  });

  await test.step('fades out and back exactly with the player’s controls', async () => {
    await page.evaluate(() => window.fixture.controls(false));
    await expect.poll(() => visibility(button)).toBe(0);
    await page.evaluate(() => window.fixture.controls(true));
    await expect.poll(() => visibility(button)).toBe(1);
  });

  await test.step('pointing at it keeps the player awake, as its own buttons do', async () => {
    const controls = page.locator(player.controls);
    await page.evaluate(() => window.fixture.restAfter(600));
    try {
      await button.hover();
      await page.waitForTimeout(1_500);
      expect(await visibility(controls), 'the player rested under the chat button').toBe(1);
      expect(await visibility(button)).toBe(1);
      // The same player does rest once the pointer is still over the video.
      const video = await box(page.locator(`${player.player} video`));
      await page.mouse.move(video.x + video.width / 2, video.y + video.height / 3);
      await expect.poll(() => visibility(button), { timeout: 5_000 }).toBe(0);
      expect(await visibility(controls)).toBe(0);
    } finally {
      await page.evaluate(() => window.fixture.restAfter(0));
      await page.evaluate(() => window.fixture.controls(true));
    }
    await expect.poll(() => visibility(button)).toBe(1);
  });
}

test('each supported streaming service has an installed-player fixture', () => {
  expect(PLAYERS.map((player) => player.id).toSorted()).toEqual(Object.keys(SERVICES).toSorted());
});

for (const player of PLAYERS) {
  for (const theme of ['light', 'dark'] as const) {
    test(`${player.id}: the chat button sits, fades and opens like the player's own (${theme} theme)`, async () => {
      test.setTimeout(150_000);
      await withExtension(
        async (context, id) => {
          await saveSettings(context, id, {
            name: 'Fixture viewer',
            theme,
          });
          await servePlayer(context, player);
          const page = await context.newPage();
          await page.goto(player.watchUrl);
          const video = page.locator(`${player.player} video`);
          const playerBox = page.locator(player.player);
          const controls = page.locator(player.controls);
          await video.evaluate((element) => (element as HTMLVideoElement).play());

          await test.step('before a sesh, it starts one', async () => {
            await behavesLikeANativeButton(page, player, 'Watch together');
          });

          await test.step('starting a sesh docks the chat beside the player', async () => {
            await chatButton(page, player, 'Watch together').click();
            await hostCurrentVideo(page, 'Fixture viewer');
            const chat = page.frameLocator(CHAT_FRAME);
            await expect(chat.getByRole('button', { name: 'Hide chat' })).toBeVisible({
              timeout: 40_000,
            });
            await expect(chatButton(page, player, /Watch together|Show chat/)).toHaveCount(0);
            const frame = page.locator(CHAT_FRAME);
            const viewport = page.viewportSize()!;
            await expect
              .poll(async () => {
                const panel = await box(frame);
                return [Math.round(panel.x + panel.width), Math.round(panel.height)];
              })
              .toEqual([viewport.width, viewport.height]);
            const panel = await box(frame);
            expect(overlaps(panel, await box(playerBox)), 'the chat covers the player').toBe(false);
            expect(overlaps(panel, await box(controls)), 'the chat covers the controls').toBe(
              false,
            );
          });

          await test.step('element fullscreen keeps chat interactive and native controls reachable', async () => {
            const frame = page.locator(CHAT_FRAME);
            const chat = page.frameLocator(CHAT_FRAME);
            const message = chat.getByRole('textbox', { name: 'Message' });
            await message.fill('draft before fullscreen');
            const original = await message.elementHandle();
            await playerBox.evaluate((element) => element.requestFullscreen());
            await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true);
            await expect
              .poll(async () => overlaps(await box(frame), await box(controls)))
              .toBe(false);
            await page.locator(player.neighbour).click();
            await message.click();
            await message.press('End');
            await message.pressSequentially(' still here');
            await expect(message).toHaveValue('draft before fullscreen still here');
            await chat.getByRole('button', { name: 'Hide chat' }).click();
            const launcher = chatButton(page, player, /^Show chat/);
            await launcher.focus();
            const keys = await page.evaluate(() => window.fixture.keys());
            await launcher.press('Space');
            await expect(message).toBeFocused();
            await page.keyboard.type('chat owns spaces');
            await expect(message).toHaveValue(/chat owns spaces/);
            expect(await page.evaluate(() => window.fixture.keys())).toBe(keys);
            await page.evaluate(() => document.exitFullscreen());
            await expect
              .poll(() => page.evaluate(() => document.fullscreenElement === null))
              .toBe(true);
            expect(await original!.evaluate((el) => el.ownerDocument.defaultView !== null)).toBe(
              true,
            );
            await message.fill('');
          });
          if (player.adMarker && theme === 'light') {
            await test.step('an ad holds the room until the visible countdown disappears', async () => {
              const worker = context.serviceWorkers()[0]!;
              const waitReason = () =>
                worker.evaluate(async (key) => {
                  const api = (
                    globalThis as unknown as {
                      chrome: {
                        storage: {
                          local: {
                            get(key: string): Promise<
                              Record<
                                string,
                                {
                                  membership?: { memberId: string };
                                  room?: { members: { id: string; wait: string | null }[] };
                                }
                              >
                            >;
                          };
                        };
                      };
                    }
                  ).chrome;
                  const sesh = (await api.storage.local.get(key))[key];
                  return sesh?.room?.members.find((m) => m.id === sesh.membership?.memberId)?.wait;
                }, roomKey());
              await playerBox.evaluate((el, markup) => {
                const wrap = document.createElement('div');
                wrap.dataset.testAdBreak = '';
                wrap.innerHTML = markup + markup;
                (wrap.firstElementChild as HTMLElement).style.visibility = 'hidden';
                el.append(wrap);
              }, player.adMarker!);
              await expect.poll(waitReason).toBe('ad');
              const readPlayer = () =>
                worker.evaluate(async (key) => {
                  const api = (
                    globalThis as unknown as {
                      chrome: {
                        storage: {
                          local: { get(key: string): Promise<Record<string, { tabId: number }>> };
                        };
                        tabs: {
                          sendMessage(
                            id: number,
                            message: unknown,
                          ): Promise<{ res?: { mediaId: string } | null }>;
                        };
                      };
                    }
                  ).chrome;
                  const sesh = (await api.storage.local.get(key))[key];
                  const reply = await api.tabs.sendMessage(sesh!.tabId, {
                    id: Date.now(),
                    timestamp: Date.now(),
                    type: 'sync:read',
                    data: undefined,
                  });
                  return reply.res;
                }, roomKey());
              expect(await readPlayer(), 'the ad clock must never be a room position').toBe(null);
              await playerBox
                .locator('[data-test-ad-break] > :last-child')
                .evaluate((el) => el.remove());
              await expect.poll(waitReason).toBe(null);
              await expect.poll(async () => (await readPlayer())?.mediaId).toBeTruthy();
              await playerBox.locator('[data-test-ad-break]').evaluate((el) => el.remove());
            });
          }
          await test.step('typing in chat never reaches the player', async () => {
            const before = await page.evaluate(() => window.fixture.keys());
            const message = page.frameLocator(CHAT_FRAME).getByRole('textbox', { name: 'Message' });
            await message.click();
            await message.pressSequentially('f k m ');
            await message.press('Enter');
            await expect(message).toHaveValue('');
            expect(await page.evaluate(() => window.fixture.keys())).toBe(before);
          });

          await test.step('hidden, the chat comes back through the same button', async () => {
            await page.frameLocator(CHAT_FRAME).getByRole('button', { name: 'Hide chat' }).click();
            await behavesLikeANativeButton(page, player, /^Show chat/);
          });

          await test.step('the button survives the player redrawing its controls', async () => {
            await page.evaluate(() => window.fixture.rerender());
            const launcher = chatButton(page, player, /^Show chat/);
            await expect(launcher).toBeVisible({ timeout: 10_000 });
            await expect(launcher).toHaveCount(1);
            const before = await page.evaluate(() => window.fixture.keys());
            await launcher.click();
            await expect(
              page.frameLocator(CHAT_FRAME).getByRole('button', { name: 'Hide chat' }),
            ).toBeVisible({ timeout: 10_000 });
            expect(await page.evaluate(() => window.fixture.keys())).toBe(before);
          });
        },
        { args: ['--autoplay-policy=no-user-gesture-required'] },
      );
    });
  }
}
