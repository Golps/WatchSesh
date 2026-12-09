import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, expect } from '@playwright/test';

const work = await mkdtemp(join(tmpdir(), 'watchsesh-browser-'));
const archive = resolve('apps/web/dist/downloads/watchsesh-chrome.zip');
let browser;
let server;
try {
  const extension = join(work, 'extension');
  await mkdir(extension);
  execFileSync('unzip', ['-q', archive, '-d', extension]);
  const manifestPath = join(extension, 'manifest.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  assert.ok(manifest.optional_host_permissions.includes('https://*/*'));
  assert.ok(!manifest.host_permissions.includes('https://*/*'));
  // Browser chrome owns the permission dialog. Pre-grant only the two synthetic
  // origins in this disposable copy so the installed popup can run unattended.
  const names = ['alpha.localhost', 'bravo.localhost'];
  manifest.host_permissions.push(...names.map((name) => 'https://' + name + '/*'));
  await writeFile(manifestPath, JSON.stringify(manifest));
  const cert = join(work, 'certificate.pem');
  const key = join(work, 'key.pem');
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
      '/CN=localhost',
      '-keyout',
      key,
      '-out',
      cert,
    ],
    { stdio: 'ignore' },
  );
  const seen = new Map();
  const admissions = new Map();
  server = createServer({ cert: await readFile(cert), key: await readFile(key) }, (req, res) => {
    if (req.url === '/api/instance') {
      seen.set(req.headers.host, (seen.get(req.headers.host) ?? 0) + 1);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          app: 'WatchSesh',
          edition: 'community',
          admission: 'invite-only',
          protocol: 1,
          calls: false,
        }),
      );
    } else if (req.url === '/api/access') {
      admissions.set(req.headers.host, req.headers['x-watchsesh-access'] ?? null);
      res.writeHead(401, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ mode: 'private', callsEnabled: false, allowed: false }));
    } else {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('<!doctype html><title>Group invite</title>');
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  const origins = names.map((name) => 'https://' + name + ':' + port);
  browser = await chromium.launchPersistentContext(join(work, 'profile'), {
    ...(process.env.TEST_CHROMIUM
      ? { executablePath: process.env.TEST_CHROMIUM }
      : { channel: 'chromium' }),
    headless: true,
    ignoreHTTPSErrors: true,
    args: [
      `--disable-extensions-except=${extension}`,
      `--load-extension=${extension}`,
      '--ignore-certificate-errors',
      '--no-proxy-server',
      '--host-resolver-rules=MAP *.localhost 127.0.0.1',
    ],
  });
  const worker = browser.serviceWorkers()[0] ?? (await browser.waitForEvent('serviceworker'));
  const popupURL = 'chrome-extension://' + new URL(worker.url()).host + '/popup.html';
  const pop = async () => {
    const page = await browser.newPage();
    await page.goto(popupURL);
    return page;
  };
  let previous;
  for (const [index, origin] of origins.entries()) {
    const popup = await pop();
    if (previous) await popup.getByRole('button', { name: /Change host/ }).click();
    const invite = origin + '/join#room=ABC234DEFG';
    await popup.getByLabel('Host or invite link').fill(invite);
    const opened = browser.waitForEvent('page');
    await popup.getByRole('button', { name: 'Connect to host' }).click();
    const host = await opened;
    await host.waitForURL(invite);
    await expect(host.locator('html')).toHaveAttribute('data-watchsesh-extension', '', {
      timeout: 15000,
    });
    assert.ok(seen.get(new URL(origin).host));
    // The same real website bridge the access form uses must reply on this site.
    const send = (command) =>
      host.evaluate(async (message) => {
        return new Promise((done) => {
          const id = crypto.randomUUID();
          const timeout = setTimeout(() => done(false), 5000);
          window.addEventListener('message', function listener({ data, origin: senderOrigin }) {
            if (
              senderOrigin !== location.origin ||
              data?.source !== 'watchsesh:extension' ||
              data.id !== id
            )
              return;
            window.removeEventListener('message', listener);
            clearTimeout(timeout);
            done(data.answer);
          });
          window.postMessage({ source: 'watchsesh:site', id, command: message }, location.origin);
        });
      }, command);
    assert.equal((await send({ do: 'status' })).ok, true);
    const hostname = new URL(origin).host;
    const joinRoom = { do: 'join', code: 'ABC234DEFG', tab: 'new', name: 'Fixture viewer' };
    assert.equal((await send(joinRoom)).code, 'J18');
    assert.ok(
      admissions.has(hostname) && admissions.get(hostname) === null,
      'A fresh host must receive no saved pass.',
    );
    const pass = 'Fixture-' + index + '-Member';
    assert.equal((await send({ do: 'access', pass })).ok, true);
    assert.equal((await send(joinRoom)).code, 'J18');
    assert.ok(admissions.get(hostname) === pass, 'The current host should receive its own pass.');
    if (previous) {
      await previous.reload();
      await expect(previous.locator('html')).not.toHaveAttribute('data-watchsesh-extension', '');
    }
    previous = host;
    console.log(
      'PASS: connected host ' +
        (index + 1) +
        ' from the installed popup and verified the exact invite and bridge.',
    );
  }
} finally {
  await browser?.close();
  if (server) await new Promise((done) => server.close(done));
  await rm(work, { recursive: true, force: true });
}
