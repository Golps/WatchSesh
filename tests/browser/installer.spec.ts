import { createHash, X509Certificate } from 'node:crypto';
import { chromium, expect, test, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer as httpsServer } from 'node:https';
import { createServer as httpServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { handler } from '../../scripts/installer/preview.mjs';
import { installerEntry } from '../../apps/web/seo';
import { hosted } from '../../scripts/installer/hosted.mjs';
import { config, fixture, release } from '../installer-fixture.mjs';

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
      'https://watchsesh.movie-night.workers.dev/install#host',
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

// A private HTTPS hostname, independent cookie jars and the actual browser's
// form navigation. Only the consent document and Cloudflare API are fixtures.
// DNS outside the test listener is disabled for this browser process.
test('hosted HTTPS keeps consent and retries in the initiating browser', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'installer-hosted-'));
  const key = join(dir, 'test-key.pem');
  const cert = join(dir, 'test.pem');
  const hostname = 'setup.watchsesh.test';
  try {
    execFileSync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-days',
        '1',
        '-subj',
        '/CN=' + hostname,
        '-keyout',
        key,
        '-out',
        cert,
      ],
      { stdio: 'ignore' },
    );
    const certificate = readFileSync(cert);
    const pin = createHash('sha256')
      .update(new X509Certificate(certificate).publicKey.export({ type: 'spki', format: 'der' }))
      .digest('base64');
    const server = httpsServer({ key: readFileSync(key), cert: certificate });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    try {
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('No test port');
      const hostedOrigin = 'https://' + hostname + ':' + address.port;
      const { send, state, writes } = fixture();
      // Model the account before its owner selects an address in the dashboard.
      const app = hosted({ ...config, hostedOrigin }, release, send, async () => {});
      // Resolve the provider only inside the disposable browser to this
      // loopback listener, so Chromium follows the real 303 and form POST.
      server.on('request', (req, res) => {
        if (req.headers.host !== 'dash.cloudflare.com') return app.request(req, res);
        const url = new URL(req.url ?? '/', 'https://dash.cloudflare.com');
        const q = url.searchParams;
        if (
          req.method !== 'GET' ||
          url.pathname !== '/oauth2/auth' ||
          q.get('redirect_uri') !== hostedOrigin + '/callback' ||
          q.get('response_mode') !== 'form_post' ||
          q.get('code_challenge_method') !== 'S256' ||
          q.get('scope') !== 'workers-scripts.admin' ||
          !/^[a-f0-9]{64}$/.test(q.get('state') ?? '')
        ) {
          return res.writeHead(400).end();
        }
        res.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' });
        res.end(
          `<form action="${hostedOrigin}/callback" method="post"><input name="state" type="hidden" value="${q.get('state')}"><button name="error" value="access_denied">Decline</button><button name="code" value="example">Approve</button></form>`,
        );
      });
      const browser = await chromium.launch({
        args: [
          '--no-proxy-server',
          '--disable-background-networking',
          '--host-resolver-rules=MAP ' +
            hostname +
            ' 127.0.0.1, MAP dash.cloudflare.com:443 127.0.0.1:' +
            address.port +
            ', EXCLUDE 127.0.0.1, EXCLUDE localhost, MAP * ~NOTFOUND',
          '--ignore-certificate-errors-spki-list=' + pin,
        ],
      });
      try {
        const page = await browser.newPage({ viewport: { width: 350, height: 760 } });
        const other = await browser.newPage();
        const press = (name: string) =>
          page.getByRole('button', { name, exact: true }).click({ timeout: 4700 });
        const site = new URL(process.env['TEST_URL'] ?? 'http://127.0.0.1:8788');
        if (!['localhost', '127.0.0.1'].includes(site.hostname))
          throw new Error('Use the isolated website');
        // Use the real built hosting page. Supply the same private entry as the
        // private Vite build, keeping the ephemeral port out of every download.
        await page.route(site.origin + '/host', async (route) => {
          const response = await route.fetch();
          await route.fulfill({
            response,
            body: installerEntry(await response.text(), hostedOrigin),
          });
        });
        await page.goto(site.origin);
        await page.locator('.host-own').click();
        const deploy = page.getByRole('link', { name: 'Deploy with Cloudflare', exact: true });
        await expect(deploy).toHaveAttribute('href', hostedOrigin + '/');
        await expect(page.locator('.host-actions .button')).toHaveCount(1);
        await expect(page.locator('#copy-host-prompt')).toBeVisible();
        await page.evaluate(() => document.fonts.ready);
        for (const width of [320, 390, 540, 720, 1024, 1370]) {
          await page.setViewportSize({ width, height: 780 });
          const art = page.locator('.host-art');
          // Wait for initial page entry and fonts, which animate independently of the dialog.
          await page.evaluate(async () => {
            await document.fonts.ready;
            await Promise.all(
              document
                .getAnimations()
                .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
                .map((a) => a.finished.catch(() => {})),
            );
          });
          const before = await art.boundingBox();
          expect(
            await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
          ).toBe(true);
          await expect(deploy).toBeInViewport();
          await deploy.focus();
          await page.keyboard.press('Tab');
          await expect(page.locator('#copy-host-prompt')).toBeFocused();
          await page.keyboard.press('Tab');
          await page.keyboard.press('Enter');
          await expect(page.locator('#host-prompt-preview')).toBeVisible();
          expect(await art.boundingBox()).toEqual(before);
          await page.keyboard.press('Escape');
        }
        await page.setViewportSize({ width: 350, height: 760 });
        await deploy.click();
        await expect(page).toHaveURL(hostedOrigin + '/');
        await other.goto(hostedOrigin);
        await press('Sign in to Cloudflare');
        await press('Decline');
        await expect(page.getByRole('heading')).toHaveText('Setup stopped');
        expect(writes()).toHaveLength(0);
        await press('Sign in to Cloudflare');
        await press('Approve');
        await expect(page.getByRole('heading')).toHaveText('Choose your free address');
        await expect(page.getByRole('link', { name: 'Open Workers & Pages' })).toHaveAttribute(
          'href',
          'https://dash.cloudflare.com/' + config.account + '/workers/onboarding',
        );
        expect(writes()).toHaveLength(0);
        expect(state.requests.at(-1).path).toBe('/oauth2/revoke');
        state.address = 'cinema';
        await press('Sign in to Cloudflare');
        await press('Approve');
        await expect(page.getByText('watchsesh.cinema.workers.dev')).toBeVisible();
        await press('Review setup');
        await expect(page.getByRole('heading')).toHaveText('Save your password');
        await other.reload();
        await expect(other.getByRole('button', { name: 'Sign in to Cloudflare' })).toBeVisible();
        await expect(other.locator('code')).toHaveCount(0);
        await page.reload();
        expect(writes()).toHaveLength(0);
        expect(await page.evaluate(() => document.body.scrollWidth <= innerWidth)).toBe(true);
        await page.getByRole('checkbox').check();
        state.drop = true;
        state.site = 'unavailable';
        await press('Create my site');
        await expect(page.getByRole('heading')).toHaveText('Setup paused');
        await expect(page.getByRole('link')).toHaveCount(0);
        await press('Retry setup');
        await expect(page.getByRole('heading')).toHaveText('Still checking your site');
        await expect(page.locator('code')).toHaveCount(0);
        await expect(page.getByRole('link')).toHaveCount(0);
        state.site = 'ready';
        await press('Check again');
        await expect(page.getByRole('link')).toHaveAttribute(
          'href',
          'https://watchsesh.cinema.workers.dev/install#host',
        );
        expect(state.versions).toHaveLength(1);
        expect(writes().filter((r) => r.method === 'PUT')).toHaveLength(0);
        expect(state.requests.filter((r) => r.path === '/oauth2/revoke')).toHaveLength(2);
        expect(await page.evaluate(() => localStorage.length + sessionStorage.length)).toBe(0);
        expect(page.url()).toBe(hostedOrigin + '/');
      } finally {
        await browser.close();
        await app.close();
      }
    } finally {
      server.close();
      server.closeAllConnections();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
