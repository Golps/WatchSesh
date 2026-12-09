import { test, expect } from '@playwright/test';
import sharp from 'sharp';
import { saveSettings, withExtension } from './extension';
import { FRAME_BASE, toCss } from '../../apps/extension/src/overlay/frame-style';

// The chat and call pages are shown in frames over the player. A browser paints
// an opaque backdrop behind a frame whose color scheme differs from the frame
// element's, which shows up as a square behind the in-player controls. These
// tests look at the pixels, on host pages that declare schemes in every way a
// streaming site can, rather than at the styles that are meant to prevent it.
const BACKDROP = { r: 200, g: 0, b: 0 };
const SIZE = 160;
const HOSTS: Record<string, { head: string; device: 'light' | 'dark' }> = {
  'a plain page': { head: '', device: 'light' },
  'a plain page on a dark device': { head: '', device: 'dark' },
  'a page whose header declares a dark scheme': {
    head: '<meta name="color-scheme" content="dark">',
    device: 'light',
  },
  'a page that follows a dark device': {
    head: '<meta name="color-scheme" content="dark light">',
    device: 'dark',
  },
  'a page whose stylesheet sets a dark scheme': {
    head: '<style>:root{color-scheme:dark}</style>',
    device: 'light',
  },
  'a page that styles every frame': {
    head: '<style>iframe{background:#000;color-scheme:dark;border:4px solid #fff}</style>',
    device: 'light',
  },
};

for (const theme of ['light', 'dark'] as const) {
  test(`frames stay see-through in the ${theme} theme on every kind of host page`, async () => {
    test.skip(!process.env['TEST_EXTENSION'], 'Requires the local-origin extension build');
    test.setTimeout(90_000);
    await withExtension(
      async (context, id) => {
        await saveSettings(context, id, { theme });
        for (const [name, host] of Object.entries(HOSTS)) {
          await context.unroute('https://www.netflix.com/**');
          await context.route('https://www.netflix.com/**', (route) =>
            route.fulfill({
              contentType: 'text/html',
              body: `<!doctype html><html><head><title>Host fixture</title>${host.head}</head><body style="margin:0;background:rgb(${BACKDROP.r},${BACKDROP.g},${BACKDROP.b})"></body></html>`,
            }),
          );
          const page = await context.newPage();
          await page.emulateMedia({ colorScheme: host.device });
          await page.goto('https://www.netflix.com/browse');
          for (const [index, document] of ['chat.html', 'call.html'].entries()) {
            const css = toCss({
              ...FRAME_BASE,
              top: '0',
              left: `${index * SIZE}px`,
              width: `${SIZE}px`,
              height: `${SIZE}px`,
            });
            await page.evaluate(
              ({ src, style }) =>
                new Promise<void>((loaded) => {
                  const frame = document.createElement('iframe');
                  frame.addEventListener('load', () => loaded());
                  frame.style.cssText = style;
                  frame.src = src;
                  document.body.append(frame);
                }),
              { src: `chrome-extension://${id}/${document}`, style: css },
            );
            const inside = page.frameLocator(`iframe[src$="${document}"]`).last();
            await expect(inside.locator('html')).toHaveAttribute('data-theme', theme);
            const { data, info } = await sharp(
              await page.screenshot({
                clip: { x: index * SIZE, y: 0, width: SIZE, height: SIZE },
              }),
            )
              .removeAlpha()
              .raw()
              .toBuffer({ resolveWithObject: true });
            let painted = 0;
            for (let at = 0; at < data.length; at += info.channels)
              if (
                data[at] !== BACKDROP.r ||
                data[at + 1] !== BACKDROP.g ||
                data[at + 2] !== BACKDROP.b
              )
                painted++;
            expect(painted, `${document} painted over ${name}`).toBe(0);
          }
          await page.close();
        }
      },
      { viewport: { width: 400, height: 300 } },
    );
  });
}
