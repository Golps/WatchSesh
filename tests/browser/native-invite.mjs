// The native dialog is outside the page and outside Playwright's dialog API.
// This check runs only in an ephemeral GitHub Linux VM under private Xvfb + D-Bus.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { readFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { chromium, expect } from '@playwright/test';

const run = promisify(execFile);
const origin = 'https://watchsesh.com';

export async function nativeInvite({ work, port, pin, instance, serveVideo }) {
  assert.equal(process.platform, 'linux');
  assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
  assert.equal(process.env.ACCESSIBILITY_ENABLED, '1');
  assert.ok(process.env.DISPLAY && process.env.DBUS_SESSION_BUS_ADDRESS);
  assert.equal(instance.hostname, 'watchsesh.com');
  const profile = join(work, 'native-profile');
  const invite = origin + '/join#room=' + instance.code;
  const args = [
    '--host-resolver-rules=MAP watchsesh.com:443 127.0.0.1:' +
      port +
      ', MAP * ~NOTFOUND, EXCLUDE localhost',
    '--no-proxy-server',
    '--disable-background-networking',
    '--ignore-certificate-errors-spki-list=' + pin,
    '--force-renderer-accessibility',
    '--lang=en-US',
  ];
  const start = (...flags) =>
    chromium.launchPersistentContext(profile, {
      headless: false,
      channel: 'chromium',
      args: args.concat(flags),
      locale: 'en-US',
    });
  const folder = join(work, 'downloaded');
  const bare = await start();
  try {
    const page = bare.pages()[0];
    await page.goto(invite);
    await expect(page.locator('#member-name')).toBeHidden();
    const download = page.waitForEvent('download');
    await page.getByRole('link', { name: 'Download Chrome ZIP', exact: true }).click();
    const zip = await (await download).path();
    const bytes = await readFile(zip);
    const digest = createHash('sha256').update(bytes).digest('hex');
    console.log('Native test ZIP SHA-256', digest);
    assert.ok(bytes.equals(await readFile('apps/web/dist/downloads/watchsesh-chrome.zip')));
    await mkdir(folder);
    await run('unzip', ['-q', zip, '-d', folder]);
    assert.ok(page.url() === invite);
  } finally {
    await bare.close();
  }

  // The actual downloaded extension, in the original fresh profile. No edits,
  // alternate manifests, permission overrides or permission API writes.
  const browser = await start(
    '--load-extension=' + folder,
    '--disable-extensions-except=' + folder,
  );
  try {
    // Match the native UI to this browser only. Linux Chrome can flatten
    // command-line arguments in /proc when it sets its process title.
    const session = await browser.browser().newBrowserCDPSession();
    const { arguments: flags } = await session.send('Browser.getBrowserCommandLine');
    assert.ok(flags.includes('--user-data-dir=' + profile) && flags.includes(args[0]));
    const { processInfo } = await session.send('SystemInfo.getProcessInfo');
    const pids = processInfo.filter((p) => p.type === 'browser');
    assert.equal(pids.length, 1);
    await session.detach();
    const player = await serveVideo(browser);
    const worker = browser.serviceWorkers()[0] ?? (await browser.waitForEvent('serviceworker'));
    const guest = browser.pages()[0];
    await guest.goto(invite);
    await guest.reload();
    await guest.locator('button[aria-controls="install-connect"]').click();
    const popup = async () => {
      const page = await browser.newPage();
      await page.goto('chrome-extension://' + new URL(worker.url()).host + '/popup.html');
      return page;
    };
    const current = await popup();
    await current.getByLabel('Host or invite link').fill(invite);
    const permissions = () =>
      worker.evaluate(async () => {
        const paired = 'watchsesh-paired-instance';
        return {
          origins: (await chrome.permissions.getAll()).origins.toSorted(),
          host: (await chrome.storage.local.get(paired))[paired]?.origin ?? null,
        };
      });
    const before = await permissions();
    console.log('Testing native access in', browser.browser()?.version());
    assert.equal(before.host, null);
    assert.ok(!before.origins.includes(origin + '/*') && !before.origins.includes('https://*/*'));
    async function decide(action) {
      await current.bringToFront();
      await current.getByRole('button', { name: 'Connect to host', exact: true }).click();
      const { stdout } = await run(
        '/usr/bin/python3',
        ['tests/browser/native-dialog.py', action, String(pids[0].id), instance.hostname],
        { timeout: 20000 },
      );
      console.log(stdout.trim());
    }
    await decide('Deny');
    await expect(current.getByRole('alert')).toContainText('Allow this host');
    assert.deepEqual(await permissions(), before);
    assert.ok(guest.url() === invite);
    assert.equal(instance.discoveries, 0);
    assert.equal(instance.sockets.length, 0);
    await expect(guest.locator('html[data-watchsesh-extension]')).toHaveCount(0);
    console.log('PASS Deny kept the same invitation, no grant, discovery or room socket.');

    const tab = browser.waitForEvent('page', { timeout: 25000 }).catch(() => null);
    await decide('Allow');
    const joined = await tab;
    assert.ok(joined);
    await joined.waitForURL(player.watchUrl, { timeout: 20000 });
    assert.deepEqual(await permissions(), {
      host: origin,
      origins: [...before.origins, origin + '/*'].toSorted(),
    });
    assert.ok(instance.discoveries >= 1);
    assert.ok(
      instance.sockets.length > 0 &&
        instance.sockets.every((s) => s.path === '/parties/rooms/' + instance.code),
    );
    const inside = await popup();
    await expect
      .poll(async () => (await inside.locator('.code').textContent()) === instance.code)
      .toBe(true);
    await inside.close();
    await guest.reload();
    await expect(guest.locator('#invite-heading')).toContainText('in this room');
    await expect(joined.locator('video')).toBeVisible();
    console.log(
      'PASS Allow paired only this origin, opened the intended local video and preserved the seat after reload.',
    );
  } finally {
    await browser.close();
  }
}
