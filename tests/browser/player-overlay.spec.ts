import { test, expect, type Locator, type Page, type Worker } from '@playwright/test';
import sharp from 'sharp';
import type { RoomView } from '../../packages/shared/src/wire';
import { SERVICES } from '../../packages/shared/src/services/index';
import { hostCurrentVideo, roomKey, saveSettings, withExtension } from './extension';
import { PLAYERS, servePlayer, type Player } from './players';
import { compareFadeCurves } from './players/fade-curves';
import { checkSharedPlayback } from './players/paired-playback';
import { CHAT_GLYPH } from '../../apps/extension/src/overlay/player-chat-button';

// Hosting on any of these pages can expose the private dashboard and invite.
test.use({ screenshot: 'off', trace: 'off', video: 'off' });

// One set of checks for WatchSesh's chat button on a watch page, run against a
// stand-in for every supported service. They check what a viewer would see:
// the same plain chat bubble in the player's own control row, the size and
// colour of the buttons beside it, nothing painted behind it, fading exactly
// with the player's controls, and following the native idle policy. Adding a service means adding its fixture
// and its entry in players/index.ts; these checks then apply to it unchanged.

type Box = { x: number; y: number; width: number; height: number };

const CHAT_FRAME = 'iframe[src*="chat.html"]';

/** How visible an element really is: its own opacity times every ancestor's. */
const visibility = (target: Locator): Promise<number> =>
  target.evaluateAll(([element]) => {
    if (!element) return 0;
    let opacity = 1;
    for (let node: Element | null = element; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.display === 'none' || style.visibility === 'hidden') return 0;
      opacity *= Number.parseFloat(style.opacity);
    }
    return Math.round(opacity * 100) / 100;
  });

const hit = (target: Locator) =>
  target.evaluateAll(([el]) => {
    if (!el) return false;
    const { x, y, width, height } = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(x + width / 2, y + height / 2));
  });

const box = async (target: Locator): Promise<Box> => {
  const found = await target.boundingBox();
  expect(found, 'the element must be laid out').not.toBeNull();
  return found!;
};

async function expectDockedChat(page: Page) {
  const viewport = page.viewportSize()!;
  // Fullscreen can already be off while the parent is still moving the iframe.
  // A stable button inside the frame need not be stable on the watch page yet.
  await expect
    .poll(() =>
      page.locator(CHAT_FRAME).evaluate((frame) => {
        const { top, right, height } = frame.getBoundingClientRect();
        return [
          Math.round(top),
          Math.round(right),
          Math.round(height),
          frame.getAnimations().length,
        ];
      }),
    )
    .toEqual([0, viewport.width, viewport.height, 0]);
}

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

/** The latest timeline received over this fixture room's real Worker connection. */
async function timeline(worker: Worker) {
  return worker.evaluate(async (key) => {
    type Line = Pick<RoomView['timeline'], 'seq' | 'rate' | 'hold' | 'pos' | 'at'>;
    type Sesh = { room?: { timeline: Line } };
    const api = (
      globalThis as unknown as {
        chrome: { storage: { local: { get(key: string): Promise<Record<string, Sesh>> } } };
      }
    ).chrome;
    return (await api.storage.local.get(key))[key]?.room?.timeline;
  }, roomKey());
}

// Extend just the watch tab's start window so the click cannot race a CI timer.
// Keep the real room, sequence, background authorization and Worker acknowledgement.
async function scheduleStart(worker: Worker) {
  return worker.evaluate(async (key) => {
    type Sesh = { room: RoomView; tabId: number };
    const api = (
      globalThis as unknown as {
        chrome: {
          storage: { local: { get(key: string): Promise<Record<string, Sesh>> } };
          tabs: { sendMessage(id: number, message: unknown): Promise<unknown> };
        };
      }
    ).chrome;
    const { room, tabId } = (await api.storage.local.get(key))[key]!;
    const line = room.timeline;
    await api.tabs.sendMessage(tabId, {
      id: Date.now(),
      timestamp: Date.now(),
      type: 'sync:follow',
      data: {
        line: { ...line, at: Date.now() + 30_000, pos: 1 },
        source: { code: room.code, mediaId: line.mediaId, since: line.mediaSince ?? 0 },
        offset: 0,
        mayControl: true,
        alone: false,
      },
    });
    return line.seq;
  }, roomKey());
}

/** The host may fade its row even while the pointer rests on a button. */
async function followsIdlePolicy(page: Page, player: Player, button: Locator) {
  const native = page.locator(player.neighbour);
  const pair = () => Promise.all([visibility(button), visibility(native)]);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  const wake = async (target: Locator) => {
    // A 250ms fade leaves only 100ms to observe a 350ms wake. Arm the
    // idle timer after checking that real pointer movement woke both controls.
    await page.evaluate(() => {
      window.fixture.restAfter(0);
      window.fixture.controls(false);
    });
    await expect.poll(pair).toEqual([0, 0]);
    const area = await box(target);
    await page.mouse.move(area.x + area.width / 2, area.y + area.height / 2);
    await expect.poll(pair).toEqual([1, 1]);
  };
  try {
    for (const target of [native, button]) {
      await wake(target);
      await page.evaluate(() => window.fixture.restAfter(350));
      await expect.poll(pair).toEqual([0, 0]);
    }
    await wake(native);
  } finally {
    await page.evaluate(() => window.fixture.restAfter(0));
  }
}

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

  await test.step('provider-owned controls fade without leaving a clickable chat button', async () => {
    const owner = page.locator(player.player);
    const row = page.locator(player.controls);
    const mounted = row.locator('.watchsesh-player-chat');
    // Some players put idle styles on their own controls with a stable row around them.
    await row.evaluate((el) => {
      el.querySelectorAll('button, audio-subtitles-button, toggle-fullscreen-button').forEach(
        (control) => {
          if (!control.classList.contains('watchsesh-player-chat'))
            control.setAttribute('data-fixture-native', '');
        },
      );
    });
    const style = await page.addStyleTag({
      content: '.fixture-items-idle [data-fixture-native] { opacity: 0; pointer-events: none; }',
    });
    try {
      await owner.evaluate((el) => el.classList.add('fixture-items-idle'));
      expect(await visibility(row)).toBe(1);
      await expect.poll(() => visibility(neighbour)).toBe(0);
      await expect.poll(() => visibility(mounted)).toBe(0);
      expect(await hit(neighbour)).toBe(false);
      expect(await hit(mounted)).toBe(false);
    } finally {
      await owner.evaluate((el) => el.classList.remove('fixture-items-idle'));
      await style.evaluate((el) => el.remove());
    }
    await expect.poll(() => visibility(mounted)).toBe(1);
    expect(await hit(mounted)).toBe(true);
  });

  await test.step('pointing at it keeps the player awake, as its own buttons do', async () => {
    const controls = page.locator(player.controls);
    await page.evaluate(() => window.fixture.restAfter(400, true));
    try {
      await button.hover();
      await page.waitForTimeout(700);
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

test('YouTube returns keyboard focus on close and protects a draft behind a site dialog', async () => {
  test.setTimeout(90_000);
  const player = PLAYERS.find((entry) => entry.id === 'youtube')!;
  await withExtension(async (context) => {
    await servePlayer(context, player);
    const page = await context.newPage();
    await page.goto(player.watchUrl);
    const frame = page.locator(CHAT_FRAME);
    const chat = page.frameLocator(CHAT_FRAME);
    const start = chatButton(page, player, 'Watch together');
    await start.press('Space');
    const close = chat.getByRole('button', { name: 'Close setup' });
    await close.press('Enter');
    await expect(start).toBeFocused();
    const pageAction = page.locator('#watchsesh-reopen-chat');
    await pageAction.press('Space');
    const row = page.locator('.ytp-right-controls');
    await row.evaluate((el) => {
      el.style.display = 'none';
    });
    await close.press('Enter');
    await expect(pageAction).toBeFocused();
    await row.evaluate((el) => el.style.removeProperty('display'));
    await page.keyboard.press('Space');
    await page.locator('video').evaluate((video: HTMLVideoElement) => video.play());
    await hostCurrentVideo(page, 'Fixture viewer');
    await page.bringToFront();
    const message = chat.getByRole('textbox', { name: 'Message' });
    await message.fill('draft', { timeout: 40_000 });

    // A site dialog can become visible before it moves focus into its controls.
    const modal = await page.evaluateHandle(() => {
      const dialog = document.createElement('div');
      dialog.setAttribute('aria-modal', 'true');
      dialog.innerHTML = '<button>Continue</button>';
      document.body.append(dialog);
      return dialog;
    });
    await expect(frame).toHaveCSS('opacity', '0');
    await expect.poll(() => chat.locator('body').evaluate(() => document.hasFocus())).toBe(false);
    await page.keyboard.type('abc');
    await expect(message).toHaveValue('draft');
    const siteButton = page.getByRole('button', { name: 'Continue' });
    await siteButton.focus();
    await modal.evaluate((dialog) => dialog.removeAttribute('aria-modal'));
    await expect(frame).toHaveCSS('pointer-events', 'auto');
    await expect(siteButton).toBeFocused();
    await modal.evaluate((dialog) => dialog.remove());

    await page.locator(player.player).evaluate((element) => element.requestFullscreen());
    await chat.getByRole('button', { name: 'Hide chat' }).press('Enter');
    const launcher = chatButton(page, player, /^Show chat/);
    await expect(launcher).toBeFocused();
    // A press on the page while the panel closes keeps the keyboard there.
    await page.evaluate(() => document.exitFullscreen());
    await page.keyboard.press('Space');
    await expect(message).toBeFocused();
    await expect(frame).toHaveCSS('opacity', '1');
    const videoBox = (await page.locator('video').boundingBox())!;
    await page.mouse.move(videoBox.x + 60, videoBox.y + 60);
    await chat.getByRole('button', { name: 'Hide chat' }).press('Enter');
    await page.mouse.down();
    await page.mouse.up();
    await expect(launcher).toBeVisible();
    await expect(launcher).not.toBeFocused();
    await launcher.focus();
    // Entering fullscreen while the panel closes must not strand the keyboard.
    await page.keyboard.press('Space');
    await expect(message).toBeFocused();
    await chat.getByRole('button', { name: 'Hide chat' }).focus();
    await page.locator(player.player).evaluate((element) => {
      setTimeout(() => void element.requestFullscreen(), 60);
    });
    await chat.getByRole('button', { name: 'Hide chat' }).press('Enter');
    await page.waitForFunction(() => document.fullscreenElement);
    await expect(launcher).toBeFocused();
    // Another render can happen while the chat frame is still opening.
    await launcher.evaluate((button) => {
      button.addEventListener(
        'click',
        () => document.querySelector('video')!.dispatchEvent(new Event('playing')),
        { once: true },
      );
    });
    await page.keyboard.press('Space');
    await expect(message).toBeFocused();
    await expect(message).toHaveValue('draft');
  });
});

test('YouTube registered tooltips keep chat and native controls awake equally', async () => {
  const player = PLAYERS.find((entry) => entry.id === 'youtube')!;
  await withExtension(async (context) => {
    await servePlayer(context, player);
    const page = await context.newPage();
    await page.goto(player.watchUrl + '&tooltips=1');
    await page.locator('video').evaluate((v: HTMLVideoElement) => v.play());
    const chat = chatButton(page, player, 'Watch together');
    const native = page.locator(player.neighbour);
    const row = page.locator(player.controls);
    await expect(native).toHaveAttribute('data-tooltip-target-id', 'ytp-settings-button');
    await expect(chat).toBeVisible({ timeout: 15000 });
    const rest = async () => {
      await page.evaluate(() => window.fixture.controls(false));
      // Wait for this native transition's completion instead of assuming its duration.
      await row.evaluate(async (el) => {
        await Promise.allSettled(el.getAnimations().map((animation) => animation.finished));
      });
    };
    for (const target of [native, chat]) {
      await target.hover();
      await rest();
      expect(await visibility(row)).toBe(1);
      await page.mouse.move(0, 0);
      await rest();
      expect(await visibility(row)).toBe(0);
      await page.keyboard.press('Tab');
      await target.focus();
      await expect(target).toBeFocused();
      await rest();
      expect(await visibility(row)).toBe(1);
      await target.evaluate((el: HTMLElement) => el.blur());
      await rest();
      expect(await visibility(row)).toBe(0);
    }
  });
});

for (const player of PLAYERS) {
  // Run each playback check alongside its service's controls. Grouping all
  // eight together can exhaust one test server's connection limit.
  test(`${player.id}: both players follow a seek, reload, play and pause`, async () => {
    test.setTimeout(90_000);
    await checkSharedPlayback(player);
  });

  test(`${player.id}: the chat and native controls follow the same fade curve`, async () => {
    await withExtension((context) => compareFadeCurves(context, player), {
      args: ['--autoplay-policy=no-user-gesture-required'],
    });
  });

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

          const playing = theme === 'light';
          await test.step('starting a sesh docks the chat beside the player', async () => {
            // The real host handoff seeds the room with the current movie's
            // position and playing state. Exercise both without an extra command after joining.
            await video.evaluate(async (v: HTMLVideoElement, play) => {
              if (play) await v.play();
              else v.pause();
            }, playing);
            await chatButton(page, player, 'Watch together').click();
            await hostCurrentVideo(page, 'Fixture viewer');
            const chat = page.frameLocator(CHAT_FRAME);
            await expect(chat.getByRole('button', { name: 'Hide chat' })).toBeVisible({
              timeout: 40_000,
            });
            await expect(chatButton(page, player, /Watch together|Show chat/)).toHaveCount(0);
            await expectDockedChat(page);
            const panel = await box(page.locator(CHAT_FRAME));
            expect(overlaps(panel, await box(playerBox)), 'the chat covers the player').toBe(false);
            expect(overlaps(panel, await box(controls)), 'the chat covers the controls').toBe(
              false,
            );
          });

          await test.step('opening chat and sending text leave playback and the room clock alone', async () => {
            const chat = page.frameLocator(CHAT_FRAME);
            const message = chat.getByRole('textbox', { name: 'Message' });
            const worker = context.serviceWorkers()[0]!;
            // Cover playing and paused decoders in separate theme runs.
            await page.bringToFront();
            await expect.poll(() => page.evaluate(() => document.visibilityState)).toBe('visible');
            const clock = () => video.evaluate((v: HTMLVideoElement) => v.currentTime);
            await expect
              .poll(async () => {
                const line = await timeline(worker);
                return line && [line.rate, line.hold];
              })
              .toEqual([playing ? 1 : 0, false]);
            await expect
              .poll(() => video.evaluate((v: HTMLVideoElement) => v.paused))
              .toBe(!playing);
            await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.seeking)).toBe(false);
            if (playing) {
              // A new room pauses the movie briefly, then starts it on the room clock.
              // Wait for that start, so its own play event isn't blamed on the chat.
              await expect
                .poll(async () => {
                  const { at, pos } = (await timeline(worker))!;
                  return video.evaluate(
                    (v: HTMLVideoElement, start) => {
                      const elapsed = (Date.now() - start.at) / 1000;
                      const drift = Math.abs(v.currentTime - start.pos - elapsed);
                      return elapsed > 0 && !v.paused && !v.seeking && drift < 0.15;
                    },
                    { at, pos },
                  );
                })
                .toBe(true);
              const watching = await clock();
              await expect.poll(clock).toBeGreaterThan(watching + 0.2);
            }
            const start = await video.evaluate((node: HTMLVideoElement) => {
              const changes: string[] = [];
              (node as HTMLVideoElement & { changes: string[] }).changes = changes;
              for (const type of ['play', 'pause', 'seeking']) {
                node.addEventListener(type, () => changes.push(type), { once: true });
              }
              return node.currentTime;
            });
            const before = await timeline(worker);
            const keys = await page.evaluate(() => window.fixture.keys());
            await chat.getByRole('button', { name: 'Hide chat' }).click();
            await chatButton(page, player, /^Show chat/).click();
            await message.click();
            await message.pressSequentially('f k m ');
            await message.press('Space');
            await message.press('Enter');
            await expect(chat.getByText('f k m', { exact: true })).toBeVisible();
            await expect(message).toHaveValue('');
            expect(await page.evaluate(() => window.fixture.keys())).toBe(keys);
            if (playing) await expect.poll(clock).toBeGreaterThan(start);
            else expect(await clock()).toBeCloseTo(start, 2);
            expect(
              await video.evaluate((v: HTMLVideoElement & { changes: string[] }) => ({
                paused: v.paused,
                changes: v.changes,
              })),
            ).toEqual({ paused: !playing, changes: [] });
            expect(await timeline(worker)).toEqual(before);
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
            await followsIdlePolicy(page, player, launcher);
            await page.evaluate(() => window.fixture.restAfter(250));
            await launcher.focus();
            await expect(launcher).toBeFocused();
            await page.waitForTimeout(400);
            expect(await visibility(launcher)).toBe(1);
            await page.evaluate(() => window.fixture.restAfter(0));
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
          if (player.id === 'netflix' && playing) {
            await test.step('only a viewer Pause cancels a scheduled start', async () => {
              const worker = context.serviceWorkers()[0]!;
              const seq = await scheduleStart(worker);
              await expect
                .poll(() => video.evaluate((v: HTMLVideoElement) => v.paused && !v.seeking))
                .toBe(true);
              const pause = controls.getByRole('button', { name: 'Pause', exact: true });
              await pause.evaluate(async (button: HTMLButtonElement) => {
                const movie = document.querySelector('video')!;
                button.addEventListener('click', () => movie.pause());
                // A provider can play early and then pause itself.
                const paused = new Promise((done) => {
                  movie.addEventListener('pause', done, { once: true });
                });
                void movie.play().catch(() => undefined);
                button.click();
                await paused;
              });
              expect(await timeline(worker)).toMatchObject({ seq, rate: 1 });
              // A local subtitle key must not consume the next explicit Pause as a scrub.
              await controls.evaluate((row) => {
                const select = document.createElement('select');
                select.setAttribute('aria-label', 'Subtitles');
                select.append(new Option('Off'), new Option('English'));
                row.append(select);
              });
              const subtitles = controls.getByRole('combobox', { name: 'Subtitles' });
              await subtitles.press('ArrowRight');
              // Also exercise a web component, where keydown targets its host.
              await subtitles.evaluate((select) => {
                const host = document.createElement('span');
                select.replaceWith(host);
                host.attachShadow({ mode: 'open' }).append(select);
              });
              await subtitles.press('ArrowLeft');
              await subtitles.evaluate((select) =>
                (select.getRootNode() as ShadowRoot).host.remove(),
              );
              await pause.click();
              await expect
                .poll(() => timeline(worker))
                .toMatchObject({ seq: seq + 1, rate: 0, pos: 1, hold: false });
            });
          }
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
                const retired = el.cloneNode(false) as HTMLElement;
                retired.dataset.testRetiredPlayer = '';
                retired.style.visibility = 'hidden';
                el.before(retired);
                if (!retired.getClientRects().length)
                  throw new Error('The retained player needs a layout box');
              }, player.adMarker!);
              await expect.poll(waitReason).toBe('ad');
              await page.locator('[data-test-retired-player]').evaluate((el) => el.remove());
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
              const restoreContent =
                player.id === 'hulu'
                  ? await video.evaluateHandle((element) => {
                      const placeholder = document.createComment('content returns after the ad');
                      element.replaceWith(placeholder);
                      return () => placeholder.replaceWith(element);
                    })
                  : null;
              expect(await readPlayer(), 'the ad clock must never be a room position').toBe(null);

              // The same player and ad can survive a trip to the catalog.
              const watch = page.url();
              const browse = (url: string) =>
                page.evaluate((next) => {
                  history.pushState(null, '', next);
                  window.dispatchEvent(new PopStateEvent('popstate'));
                }, url);
              await browse(player.id === 'primevideo' ? '/gp/video/storefront' : '/');
              await expect.poll(waitReason).toBe(null);
              await expect.poll(readPlayer).toBe(null);
              await browse(watch);
              await expect.poll(waitReason).toBe('ad');
              await expect.poll(readPlayer).toBe(null);

              await playerBox
                .locator('[data-test-ad-break] > :last-child')
                .evaluate((el) => el.remove());
              if (restoreContent) {
                await expect.poll(waitReason).toBe('buffering');
                await restoreContent.evaluate((restore) => restore());
                await restoreContent.dispose();
              }
              await expect.poll(waitReason).toBe(null);
              await expect.poll(async () => (await readPlayer())?.mediaId).toBeTruthy();
              await playerBox.locator('[data-test-ad-break]').evaluate((el) => el.remove());
            });
          }
          await test.step('hidden, the chat comes back through the same button', async () => {
            await expectDockedChat(page);
            await page.frameLocator(CHAT_FRAME).getByRole('button', { name: 'Hide chat' }).click();
            await expect(page.locator(CHAT_FRAME)).toHaveCSS('pointer-events', 'none');
            await behavesLikeANativeButton(page, player, /^Show chat/);
          });

          await test.step('the button survives the player redrawing its controls', async () => {
            const retired =
              player.adMarker && theme === 'light'
                ? await controls.evaluateHandle((row) => {
                    const position = document.createComment('retired controls');
                    row.before(position);
                    const previous = row.cloneNode(true) as HTMLElement;
                    previous.style.display = 'none';
                    window.fixture.rerender();
                    position.replaceWith(previous);
                    return previous;
                  })
                : null;
            if (!retired) await page.evaluate(() => window.fixture.rerender());
            const launcher = chatButton(page, player, /^Show chat/);
            try {
              await expect(launcher).toBeVisible({ timeout: 10_000 });
              await expect(launcher).toHaveCount(1);
            } finally {
              await retired?.evaluate((row) => row.remove());
              await retired?.dispose();
            }
            const before = await page.evaluate(() => window.fixture.keys());
            await launcher.click();
            await expect(
              page.frameLocator(CHAT_FRAME).getByRole('button', { name: 'Hide chat' }),
            ).toBeVisible({ timeout: 10_000 });
            expect(await page.evaluate(() => window.fixture.keys())).toBe(before);
          });
          if (theme === 'light') {
            await test.step('the toolbar reopens chat when the provider has no usable control row', async () => {
              const hideChat = page
                .frameLocator(CHAT_FRAME)
                .getByRole('button', { name: 'Hide chat' });
              await hideChat.click();
              const savedRow = await controls.evaluateHandle((el) => {
                const slot = document.createComment('unmounted player controls');
                el.replaceWith(slot);
                return { el, slot };
              });
              try {
                await expect(playerBox.locator('.watchsesh-player-chat')).toHaveCount(0);
                await expect(page.locator(CHAT_FRAME)).toHaveCSS('pointer-events', 'none');
                const popup = await context.newPage();
                await popup.goto(`chrome-extension://${id}/popup.html`);
                await popup.getByRole('button', { name: /Open chat/ }).click();
                await expect(hideChat).toBeVisible();
              } finally {
                await savedRow.evaluate(({ el, slot }) => slot.replaceWith(el));
                await savedRow.dispose();
              }
            });
          }
        },
        { args: ['--autoplay-policy=no-user-gesture-required'] },
      );
    });
  }
}
