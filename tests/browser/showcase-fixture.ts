import { expect, type Page } from '@playwright/test';

// Only these Playwright pages supply an interruption source. Re-export the actual
// bundle so the movie, room rules and extension frames run unchanged. No public
// URL, global or hidden control can trigger a simulated failure on the site.
export async function withInterruptions(page: Page) {
  await page.route(/\/assets\/showcase-[^/?]+\.js$/, (route) => {
    const source = JSON.stringify(route.request().url() + '?original');
    return route.fulfill({
      contentType: 'text/javascript',
      body: `export * from ${source};
        import { startShowcase as start } from ${source};
        export function startShowcase(stage) {
          return start(stage, receive => {
            stage.addEventListener('test-interruption', event => receive(event.detail));
          });
        }`,
    });
  });
  return (kind: 'ad' | 'lost' | 'buffering') =>
    page.locator('.demo').evaluate((stage, detail) => {
      stage.dispatchEvent(new CustomEvent('test-interruption', { detail }));
    }, kind);
}

export async function expectNoScenarios(page: Page) {
  const demo = page.locator('.demo');
  await expect(demo.locator('[data-case], .demo-picker, .experiments, .demo-tools')).toHaveCount(0);
  await expect(demo.getByRole('combobox', { name: 'Try a scenario' })).toHaveCount(0);
  await expect(demo.getByRole('group', { name: 'Simulate playback events' })).toHaveCount(0);
  await expect(
    demo.getByRole('button', { name: /^(Buffering|Connection loss|Ad break)$/ }),
  ).toHaveCount(0);
}

export async function expectChatOnly(page: Page) {
  const chat = page.frameLocator('.demo-chat');
  await expect(chat.getByRole('textbox', { name: 'Message', exact: true })).toBeVisible();
  await expect(
    chat.locator('.join-actions, .incoming-call, .call-region, iframe, video, audio'),
  ).toHaveCount(0);
  await expect(
    chat.getByRole('button', {
      name: /join voice|join video|answer call|hang up|camera|microphone/i,
    }),
  ).toHaveCount(0);
  await expect(chat.locator('.messages')).not.toContainText(
    /camera|video tonight|up for video|video call|voice call/i,
  );
}
