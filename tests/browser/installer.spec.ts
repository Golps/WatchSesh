import { expect, test, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer as httpsServer } from 'node:https';
import { createServer as httpServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { handler } from '../../scripts/installer/preview.mjs';
import { fixture } from '../installer-fixture.mjs';

test.use({ ignoreHTTPSErrors: true, screenshot: 'off', trace: 'off' });

async function showSetup(page: Page, httpLoopback: boolean) {
  const dir = mkdtempSync(join(tmpdir(), 'installer-test-'));
  const key = join(dir, 'key.pem');
  const cert = join(dir, 'cert.pem');
  if (!httpLoopback)
    execFileSync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-subj',
        '/CN=localhost',
        '-days',
        '1',
        '-keyout',
        key,
        '-out',
        cert,
      ],
      { stdio: 'ignore' },
    );
  const { flow, state, writes } = fixture(httpLoopback);
  const { origin } = flow;
  const server = httpLoopback
    ? httpServer(handler(flow))
    : httpsServer({ key: readFileSync(key), cert: readFileSync(cert) }, handler(flow));
  server.listen(8789, '127.0.0.1');
  try {
    await once(server, 'listening');
    // Playwright routes only the first URL of a redirect chain. Stop the POST locally
    // and start a separately intercepted navigation to the exact authorization URL.
    let next = '';
    await page.route('**/*', async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.origin === origin) {
        if (req.method() === 'POST' && req.postData() === 'action=start') {
          const start = await route.fetch({ maxRedirects: 0 });
          const target = new URL(start.headers().location!);
          expect(start.status()).toBe(303);
          expect(target.origin + target.pathname).toBe('https://dash.cloudflare.com/oauth2/auth');
          next = target.href;
          return route.fulfill({ status: 200, contentType: 'text/html', body: '<p>Continue</p>' });
        }
        return route.continue();
      }
      if (url.origin !== 'https://dash.cloudflare.com' || url.pathname !== '/oauth2/auth') {
        return route.abort();
      }
      const nonce = url.searchParams.get('state');
      if (!nonce || !/^[a-f0-9]{64}$/.test(nonce)) return route.abort();
      return route.fulfill({
        contentType: 'text/html',
        body: `<form action="${origin}/callback" method="post">
          <input type="hidden" name="state" value="${nonce}">
          <button name="error" value="access_denied">Decline</button>
          <button name="code" value="fixture">Approve</button></form>`,
      });
    });
    await page.setViewportSize({ width: 320, height: 640 });
    const response = await page.goto(origin);
    await expect(page.getByText('Kitchen <club>', { exact: true })).toBeVisible();
    await expect(page.getByText(/Workers Admin/)).toBeVisible();
    expect(response?.headers()['cache-control']).toBe('no-store');
    const press = (name: string) => page.getByRole('button', { name }).click();
    const fits = async () => {
      expect(await page.evaluate(() => document.body.scrollWidth <= innerWidth)).toBe(true);
    };
    const consent = async () => {
      next = '';
      await press('Sign in to Cloudflare');
      await expect(page.getByText('Continue')).toBeVisible();
      const params = new URL(next).searchParams;
      expect(params.get('redirect_uri')).toBe(origin + '/callback');
      expect(params.get('code_challenge_method')).toBe('S256');
      expect(params.get('response_mode')).toBe('form_post');
      expect(params.get('scope')).toBe('workers-scripts.admin');
      await page.goto(next);
    };
    await consent();
    await press('Decline');
    await expect(page.getByRole('heading')).toHaveText('Setup stopped');
    expect(writes()).toHaveLength(0);
    await consent();
    await press('Approve');
    await page.getByRole('textbox').fill('movie-night');
    await press('Review setup');
    await page.getByText('Show dashboard password').click();
    await fits();
    expect(writes()).toHaveLength(0);
    await page.reload();
    await page.getByRole('checkbox').check();
    state.site = 'not ready';
    await press('Create my site');
    await expect(page.getByRole('heading')).toHaveText('Still checking your site');
    await expect(page.getByRole('link')).toHaveCount(0);
    await expect(page.locator('code')).toHaveCount(0);
    await fits();
    state.site = 'ready';
    await press('Check again');
    await expect(page.getByRole('link')).toHaveAttribute(
      'href',
      'https://watchsesh.movie-night.workers.dev/owner',
    );
    await fits();
    await expect(page.getByText(/Connected Applications/)).toBeVisible();
    expect(state.versions).toHaveLength(1);
    expect(await page.evaluate(() => localStorage.length + sessionStorage.length)).toBe(0);
    expect(page.url()).toBe(origin + '/');
  } finally {
    await flow.cancel();
    server.close();
    server.closeAllConnections();
    rmSync(dir, { recursive: true, force: true });
  }
}

test('private HTTPS installer handles denial, reload and readiness on a narrow screen', async ({
  page,
}) => {
  await showSetup(page, false);
});

test('native loopback installer accepts a browser form POST without a TLS exception', async ({
  browser,
}) => {
  const context = await browser.newContext({ ignoreHTTPSErrors: false });
  try {
    await showSetup(await context.newPage(), true);
  } finally {
    await context.close();
  }
});
