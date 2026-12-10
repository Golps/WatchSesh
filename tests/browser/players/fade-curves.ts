import { expect, test, type BrowserContext } from '@playwright/test';
import { servePlayer, type Player } from './index';

export async function compareFadeCurves(context: BrowserContext, player: Player) {
  // Install generic player styles before the extension inserts its button.
  await servePlayer(
    context,
    player,
    `
        ${player.controls} :is(button, audio-subtitles-button, toggle-fullscreen-button) {
          transition: opacity 300ms cubic-bezier(.2,.1,.3,.9);
        }
        .nf-item { transition: opacity 220ms ease-in; }
        .fixture-native-idle .fixture-fading-control { opacity: 0; }
        .fixture-nested-idle .nf-item { opacity: .6; }
      `,
  );
  const page = await context.newPage();
  await page.goto(player.watchUrl);
  await page.locator('video').evaluate((v: HTMLVideoElement) => v.play());
  await expect(
    page.locator(player.controls).getByRole('button', { name: 'Watch together' }),
  ).toBeVisible({ timeout: 15_000 });
  const traces = await page.evaluate(async (config) => {
    const root = document.querySelector(config.player)!;
    const row = document.querySelector(config.controls)!;
    const native = document.querySelector(config.neighbour)!;
    const chat = row.querySelector('.watchsesh-player-chat')!;
    native.classList.add('fixture-fading-control');
    const opacity = (element: Element) => {
      let value = 1;
      for (
        let node: Element | null = element;
        node && node !== root.parentElement;
        node = node.parentElement
      )
        value *= Number(getComputedStyle(node).opacity);
      return value;
    };
    // Read after all callbacks for a render frame. Reading inside our own
    // rAF could observe another callback's updates a frame too early.
    const channel = new MessageChannel();
    channel.port1.start();
    const frame = () =>
      new Promise<void>((done) => {
        channel.port1.addEventListener('message', () => done(), { once: true });
        requestAnimationFrame(() => channel.port2.postMessage(null));
      });
    const results = [];
    try {
      for (const level of config.id === 'netflix'
        ? ['row', 'button', 'nested']
        : ['row', 'button']) {
        for (const sampling of ['controlled', 'rendered'] as const) {
          for (const visible of [false, true]) {
            const read = () => ({ native: opacity(native), chat: opacity(chat) });
            const samples = [read()];
            const target = level === 'row' ? row : native;
            if (level === 'row') window.fixture.controls(visible);
            else {
              root.classList.toggle('fixture-native-idle', !visible);
              if (level === 'nested') root.classList.toggle('fixture-nested-idle', !visible);
            }
            const transition = target
              .getAnimations()
              .find(
                (animation) =>
                  animation instanceof CSSTransition && animation.transitionProperty === 'opacity',
              );
            if (!transition)
              throw new Error('The fixture native opacity transition did not start: ' + level);
            const duration = Number(transition.effect!.getComputedTiming().duration);
            if (sampling === 'controlled') {
              // Hold the native animation clock at known phases, independent
              // of CPU speed. Leave the CSS transition running so the
              // extension observes the same lifecycle as normal playback.
              const clocks = [transition];
              if (level === 'nested') {
                for (const el of [native.parentElement!, chat.parentElement!]) {
                  const clock = el
                    .getAnimations()
                    .find((a) => a instanceof CSSTransition && a.transitionProperty === 'opacity');
                  if (!clock) throw new Error('Missing native wrapper transition');
                  clocks.push(clock);
                }
              }
              for (const clock of clocks) clock.playbackRate = 0;
              for (const fraction of [0, 0.15, 0.35, 0.5, 0.7, 0.9]) {
                for (const clock of clocks)
                  clock.currentTime = Number(clock.effect!.getComputedTiming().duration) * fraction;
                await frame();
                samples.push(read());
              }
              for (const clock of clocks) {
                clock.playbackRate = 1;
                clock.currentTime = Number(clock.effect!.getComputedTiming().duration);
              }
              await frame();
              samples.push(read());
            } else {
              // Include the first frame at the endpoint. Waiting past it
              // would let a visibly late launcher pass this test.
              do {
                await frame();
                samples.push(read());
              } while (
                Math.abs(samples.at(-1)!.native - Number(visible)) > 0.001 &&
                samples.length < 100
              );
            }
            results.push({ level, sampling, visible, samples, duration });
          }
        }
      }
      // Reverse mid-fade while the compositor is still animating both controls.
      root.classList.add('fixture-native-idle');
      const read = () => ({ native: opacity(native), chat: opacity(chat) });
      const outgoing = native.getAnimations()[0]!;
      outgoing.playbackRate = 0;
      outgoing.currentTime = Number(outgoing.effect!.getComputedTiming().duration) * 0.5;
      await frame();
      const samples = [read()];
      root.classList.remove('fixture-native-idle');
      do {
        await frame();
        samples.push(read());
      } while (samples.at(-1)!.native < 0.999 && samples.length < 100);
      results.push({
        level: 'reversal',
        sampling: 'rendered',
        visible: true,
        samples,
        duration: 300,
      });
    } finally {
      channel.port1.close();
      channel.port2.close();
    }
    return results;
  }, player);
  await test.info().attach('native and chat opacity by render frame', {
    body: JSON.stringify(traces),
    contentType: 'application/json',
  });
  for (const { level, sampling, visible, samples, duration } of traces) {
    const label = `${player.id} ${level} ${sampling} fade ${visible ? 'in' : 'out'}`;
    expect(Math.round(duration), label).toBeGreaterThanOrEqual(200);
    expect(Math.round(duration), label).toBeLessThanOrEqual(350);
    if (level === 'reversal') {
      expect(samples[0]!.native, label).toBeGreaterThan(0.02);
      expect(samples[0]!.native, label).toBeLessThan(0.98);
    } else expect(samples[0]!.native, label).toBeCloseTo(Number(!visible), 2);
    expect(samples.at(-1)!.native, label).toBeCloseTo(Number(visible), 2);
    expect(samples.at(-1)!.chat, label).toBeCloseTo(Number(visible), 2);
    expect(
      samples.filter((sample) => sample.native > 0.02 && sample.native < 0.98).length,
      label,
    ).toBeGreaterThan(1);
    for (const [index, sample] of samples.entries()) {
      const previous =
        sampling === 'controlled' ? sample.native : (samples[index - 1]?.native ?? sample.native);
      // The rendered sweep permits one sampled frame of compositor versus
      // JS phase difference. The controlled comparison uses the exact phase.
      const difference = Math.max(
        Math.min(previous, sample.native) - sample.chat,
        sample.chat - Math.max(previous, sample.native),
        0,
      );
      expect(difference, label + ' sample ' + index).toBeLessThan(0.025);
    }
  }
}
