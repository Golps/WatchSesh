import assert from 'node:assert/strict';
import { staticSite } from '../tests/static-site.mjs';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { createHash, randomBytes, X509Certificate } from 'node:crypto';
import { request as forward } from 'node:http';
import { createRequire } from 'node:module';
import { tsImport } from 'tsx/esm/api';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { createServer } from 'node:https';
import { Transform } from 'node:stream';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, expect } from '@playwright/test';

// Give two isolated local Workers separate HTTPS origins, as in a real install.
function upstream(req, instance) {
  const target = new URL(req.url, instance.target);
  const headers = { ...req.headers, host: target.host };
  if (headers.origin === 'https://' + req.headers.host) headers.origin = target.origin;
  return forward(target, { headers, method: req.method });
}

const native = process.argv[2] === '--native-invites';
const livePlayer = process.argv[2] === '--live-player';
// The opt-in legacy check uses an older, locally built archive. Never ship a
// call-enabled variant of the current build just to exercise this fixture.
const legacyCalls = process.argv[2] === '--legacy-calls';
if (legacyCalls && !process.argv[3])
  throw new Error('Pass a trusted 1.5.1 Chrome ZIP after --legacy-calls.');
const work = await mkdtemp(join(tmpdir(), 'watchsesh-browser-'));
const archive = resolve(
  legacyCalls ? process.argv[3] : 'apps/web/dist/downloads/watchsesh-chrome.zip',
);
const { createTestHarness } = createRequire(
  new URL('../apps/server/package.json', import.meta.url),
)('wrangler');
const { Requests, readServerFrame } = await tsImport(
  '../packages/shared/src/index.ts',
  import.meta.url,
);
const { PLAYERS, servePlayer } = await tsImport(
  '../tests/browser/players/index.ts',
  import.meta.url,
);
// Only the marked guest's room socket is delayed. Independent ordered streams
// model a less responsive connection without throttling its movie or the host.
const delayedTraffic = { uplink: 0, downlink: 0 };
function jitter(direction, delays) {
  let index = 0;
  return new Transform({
    transform(chunk, _encoding, done) {
      delayedTraffic[direction]++;
      setTimeout(done, delays[index++ % delays.length], null, chunk);
    },
  });
}
const instances = [];
const sockets = [];
let browser;
let server;
let testingBridge = !native;
const publicSite = livePlayer || native ? null : staticSite();
try {
  await runBrowserChecks();
} finally {
  await browser?.close();
  await publicSite?.close();
  if (server) await new Promise((done) => server.close(done));
  for (const socket of sockets) socket.close();
  await Promise.all(instances.map(({ harness }) => harness.close()));
  await rm(work, { recursive: true, force: true });
}

async function runBrowserChecks() {
  const extension = join(work, 'extension');
  await mkdir(extension);
  execFileSync('unzip', ['-q', archive, '-d', extension]);
  const manifestPath = join(extension, 'manifest.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  if (legacyCalls) assert.equal(manifest.version, '1.5.1', 'Supply a local 1.5.1 archive.');
  assert.ok(manifest.optional_host_permissions.includes('https://*/*'));
  assert.ok(!manifest.host_permissions.includes('https://*/*'));
  // Browser chrome owns the permission dialog. Pre-grant only the synthetic
  // origins in this disposable copy so the installed popup can run unattended.
  const names = native ? ['watchsesh.com'] : ['alpha.localhost', 'bravo.localhost'];
  const railwayName = 'watchsesh-local-fixture.up.railway.app';
  if (!native) {
    manifest.host_permissions.push(...names.map((name) => 'https://' + name + '/*'));
    if (!livePlayer) manifest.host_permissions.push('https://' + railwayName + '/*');
    await writeFile(manifestPath, JSON.stringify(manifest));
  }
  // Optional previous release. Keep the production archive untouched and
  // grant only the disposable test origin in its extracted copy too.
  const baseline = process.env.TEST_BASELINE_ZIP;
  const legacy = join(work, 'previous');
  if (baseline && !livePlayer && !native) {
    assert.equal(
      createHash('sha256')
        .update(await readFile(baseline))
        .digest('hex'),
      'd0616d6dea5b8f19ee16f7e16972e56f55f11e5db59f2c18a93230e8221fec94',
      'Wrong 1.3.2 archive',
    );
    await mkdir(legacy);
    execFileSync('unzip', ['-q', baseline, '-d', legacy]);
    const previous = JSON.parse(await readFile(join(legacy, 'manifest.json'), 'utf8'));
    assert.equal(previous.version, '1.3.2');
    previous.host_permissions.push('https://bravo.localhost/*');
    await writeFile(join(legacy, 'manifest.json'), JSON.stringify(previous));
  }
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
  const roomPassword = 'room fixture password';
  for (const [index, hostname] of names.entries()) {
    const owner = randomBytes(32).toString('base64url');
    const secrets = { SERVICE_ADMIN_KEY: owner };
    if (index === 1) {
      // Even a host advertising calls must get text chat in current downloads.
      // Only the legacy test uses a local browser peer to answer SFU/TURN requests.
      for (const suffix of [
        'ACCOUNT_ID',
        'ANALYTICS_TOKEN',
        'SFU_APP_ID',
        'SFU_APP_TOKEN',
        'TURN_KEY_ID',
        'TURN_KEY_TOKEN',
      ])
        secrets['REALTIME_' + suffix] = 'test-only';
    }
    const harness = createTestHarness({
      workers: [{ configPath: 'wrangler.jsonc', secrets }],
    });
    const instance = {
      harness,
      hostname,
      owner,
      access: [],
      discoveries: 0,
      sockets: [],
      target: null,
      code: null,
    };
    instances.push(instance);
    const { url } = await harness.listen();
    instance.target = url;
    if (index === 1) {
      const enabled = await fetch(new URL('/api/admin/access', url), {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + owner, 'Content-Type': 'application/json' },
        body: JSON.stringify({ do: 'setCalls', enabled: true }),
      });
      assert.equal(enabled.status, 200);
    }
    const grant = await fetch(new URL('/api/admin/access', url), {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + owner, 'Content-Type': 'application/json' },
      body: JSON.stringify({ do: 'createRoom' }),
      redirect: 'error',
    });
    assert.equal(grant.status, 200);
    const { code, proof } = await grant.json();
    instance.code = code;
    const address = new URL('/parties/rooms/' + code, url);
    address.protocol = 'ws:';
    const ws = new WebSocket(address);
    sockets.push(ws);
    const ops = new Requests((frame) => ws.send(frame));
    ws.addEventListener('message', ({ data }) => {
      const response = readServerFrame(data);
      if (response && 're' in response) ops.settle(response);
    });
    await once(ws, 'open', { signal: AbortSignal.timeout(8000) });
    const created = await ops.send('create', {
      service: 'youtube',
      mediaId: 'aqz-KE-bpKQ',
      name: 'Fixture host',
      control: 'everyone',
      pos: 0,
      playing: false,
      title: 'Local test video',
      proof,
      ...(index === 1 && { password: roomPassword }),
    });
    assert.equal(created.ok, true, 'The owner must be able to create a real room.');
  }

  const selected = (req) =>
    !native && !livePlayer && req.headers.host === railwayName
      ? instances[0]
      : instances.find((item) => item.hostname === req.headers.host?.split(':')[0]);
  server = createServer({ cert: await readFile(cert), key: await readFile(key) }, (req, res) => {
    const instance = selected(req);
    if (!instance) {
      res.writeHead(404).end();
      return;
    }
    if (req.url === '/__fixture/traffic') {
      res
        .writeHead(200, { 'Content-Type': 'application/json' })
        .end(JSON.stringify(delayedTraffic));
      return;
    }
    // The local audio test intercepts these at the browser. Never forward to a provider.
    if (req.url.includes('/call/')) {
      res.writeHead(503).end();
      return;
    }
    if (testingBridge && req.url.startsWith('/join')) {
      // A quiet page for explicit website-bridge commands. The real website
      // auto-joins and is separately exercised by the community-site tests.
      res
        .writeHead(200, { 'content-type': 'text/html' })
        .end('<!doctype html><title>Local invite</title>');
      return;
    }
    if (req.url === '/api/instance') instance.discoveries++;
    if (req.url === '/api/access') instance.access.push(req.headers['x-watchsesh-access'] ?? null);
    const out = upstream(req, instance);
    out.on('response', (reply) => {
      res.writeHead(reply.statusCode, reply.headers);
      reply.pipe(res);
    });
    out.on('error', () => res.destroy());
    req.pipe(out);
  });
  server.on('upgrade', (req, client, initial) => {
    const instance = selected(req);
    if (!instance) {
      client.destroy();
      return;
    }
    instance.sockets.push({
      path: req.url.split('?')[0],
      protocol: req.headers['sec-websocket-protocol'] ?? null,
    });
    const out = upstream(req, instance);
    out.on('error', () => client.destroy());
    out.on('response', () => client.destroy());
    out.on('upgrade', (reply, socket, head) => {
      const lines = ['HTTP/1.1 101 Switching Protocols'];
      for (let i = 0; i < reply.rawHeaders.length; i += 2)
        lines.push(reply.rawHeaders[i] + ': ' + reply.rawHeaders[i + 1]);
      client.write(lines.join('\r\n') + '\r\n\r\n');
      if (head.length) client.write(head);
      if (initial.length) socket.write(initial);
      client.on('error', () => socket.destroy());
      socket.on('error', () => client.destroy());
      client.on('close', () => socket.destroy());
      socket.on('close', () => client.destroy());
      if (req.headers['user-agent'] === 'WatchSesh-Delayed-Viewer') {
        client.pipe(jitter('uplink', [25, 80, 145])).pipe(socket);
        socket.pipe(jitter('downlink', [50, 155, 235, 80])).pipe(client);
      } else {
        client.pipe(socket).pipe(client);
      }
    });
    out.end();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  if (native) {
    const { nativeInvite } = await import('../tests/browser/native-invite.mjs');
    return nativeInvite({
      work,
      port,
      instance: instances[0],
      pin: createHash('sha256')
        .update(
          new X509Certificate(await readFile(cert)).publicKey.export({
            type: 'spki',
            format: 'der',
          }),
        )
        .digest('base64'),
      async serveVideo(context) {
        const player = PLAYERS.find((p) => p.id === 'youtube');
        await servePlayer(context, player);
        return player;
      },
    });
  }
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
      livePlayer
        ? '--host-resolver-rules=MAP *.localhost 127.0.0.1'
        : '--host-resolver-rules=MAP *.localhost 127.0.0.1, MAP ' +
          railwayName +
          ':443 127.0.0.1:' +
          port +
          ', MAP * ~NOTFOUND, EXCLUDE localhost',
    ],
  });
  const worker = browser.serviceWorkers()[0] ?? (await browser.waitForEvent('serviceworker'));
  const popupURL = 'chrome-extension://' + new URL(worker.url()).host + '/popup.html';
  const pop = async () => {
    const page = await browser.newPage();
    await page.goto(popupURL);
    return page;
  };
  await servePlayer(
    browser,
    PLAYERS.find((player) => player.id === 'youtube'),
  );
  let previous;
  let openedForeign;
  const fixtureCode = instances.map((instance) => instance.code);
  for (const [index, origin] of origins.entries()) {
    const invite = origin + '/join#room=' + fixtureCode[index];
    let host = openedForeign;
    if (!host) {
      const popup = await pop();
      await popup.getByLabel('Host or invite link').fill(invite);
      const opened = browser.waitForEvent('page');
      await popup.getByRole('button', { name: 'Connect to host' }).click();
      host = await opened;
    }
    await host.waitForURL(invite);
    await expect(host.locator('html')).toHaveAttribute('data-watchsesh-extension', '', {
      timeout: 15000,
    });
    // The site bridge must reply only on this paired origin.
    const send = (command) =>
      host.evaluate(async (message) => {
        return new Promise((done) => {
          const id = crypto.randomUUID();
          const timeout = setTimeout(() => done(false), 15000);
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
    const instance = instances[index];
    const room = { do: 'join', code: fixtureCode[index], tab: 'new', name: 'Fixture viewer' };
    // An old installation may still have saved a credential before updating.
    // Even then an HTTP request or reconnect must never attach it.
    await worker.evaluate(async (pairedOrigin) => {
      await chrome.storage.local.set({
        ['host:' + encodeURIComponent(pairedOrigin) + ':tester-pass']: 'obsolete-fixture',
      });
    }, origin);
    assert.equal((await send({ ...room, code: fixtureCode[1 - index] })).code, 'J01');
    if (index === 1) {
      assert.equal((await send(room)).code, 'J15');
      assert.equal((await send({ ...room, password: 'incorrect' })).code, 'J15');
    }
    const joined = await send({ ...room, ...(index === 1 && { password: roomPassword }) });
    assert.ok(
      joined.ok && joined.status.code === instance.code,
      'Guest should join with this room invitation.',
    );
    assert.equal(joined.status.roomControls, true);
    // A delayed click in the previous room cannot close this one.
    assert.equal((await send({ do: 'leave', code: fixtureCode[1 - index] })).ok, true);
    assert.equal((await send({ do: 'status' })).status.code, instance.code);
    assert.equal((await send({ do: 'leave', code: instance.code })).ok, true);
    assert.ok(
      instance.access.length > 0 && instance.access.every((credential) => credential === null),
    );
    assert.ok(instance.sockets.some((ws) => ws.path === '/parties/rooms/' + instance.code));
    assert.ok(instance.sockets.every((ws) => ws.protocol === null));
    if (previous) {
      await previous.reload();
      await expect(previous.locator('html')).not.toHaveAttribute('data-watchsesh-extension', '');
    } else {
      const numeric = await pop();
      await numeric.getByLabel('Invite link or code').fill(fixtureCode[index].toLowerCase());
      await numeric.getByRole('button', { name: 'Join', exact: true }).click();
      await expect
        .poll(async () => (await send({ do: 'status' })).status?.code)
        .toBe(fixtureCode[index]);
      assert.equal((await send({ do: 'leave', code: instance.code })).ok, true);
      const popup = await pop();
      await expect(popup.getByRole('button', { name: 'Join', exact: true })).toBeVisible();
      const foreign = origins[1] + '/join#room=' + fixtureCode[1];
      const previousRequests = instance.sockets.length;
      await popup.getByLabel('Invite link or code').fill(foreign);
      await expect(popup.getByRole('button', { name: 'Join', exact: true })).toHaveCount(0);
      await popup.getByRole('button', { name: 'Connect to this host' }).click();
      await expect(popup.getByLabel('Host or invite link')).toHaveValue(foreign);
      assert.equal(instance.sockets.length, previousRequests);
      const opened = browser.waitForEvent('page');
      await popup.getByRole('button', { name: 'Connect to host' }).click();
      openedForeign = await opened;
    }
    if (index === 1) {
      const playerUrl = 'https://www.youtube.com/watch?v=aqz-KE-bpKQ';
      const video = await browser.newPage();
      await video.goto(playerUrl);
      await video.locator('video').evaluate(async (element) => {
        await element.play();
        element.pause();
        element.currentTime = 3;
      });
      await video.getByRole('button', { name: 'Watch together', exact: true }).first().click();
      const opened = browser.waitForEvent('page');
      await video
        .frameLocator('iframe[src*="chat.html"]')
        .getByRole('button', { name: 'Host this video' })
        .click();
      const owner = await opened;
      await owner.waitForURL((url) => url.origin === origin && url.pathname === '/owner');
      await owner.locator('#owner-key').fill(instance.owner);
      await owner.getByRole('button', { name: 'Unlock' }).click();
      await expect(owner.locator('#video-url')).toHaveValue(playerUrl);
      await owner.locator('#member-name').fill('Local owner');
      await owner.locator('#room-form button[type="submit"]').click();
      await owner.waitForURL((url) => url.pathname === '/join' && url.hash.includes('room='));
      const owned = new URLSearchParams(new URL(owner.url()).hash.slice(1)).get('room');
      await owner.locator('#connect-video').click();
      await expect.poll(async () => (await send({ do: 'status' })).status?.code).toBe(owned);
      const returned = await worker.evaluate(async () => {
        const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
        return tab?.url;
      });
      assert.equal(returned, playerUrl);
      await expect(
        video.frameLocator('iframe[src*="chat.html"]').getByPlaceholder('Message the sesh'),
      ).toBeVisible();
      assert.equal((await send({ do: 'leave', code: owned })).ok, true);
    }
    previous = host;
    console.log(
      'PASS: connected host ' +
        (index + 1) +
        ' from the installed popup and verified the exact invite and bridge.',
    );
  }
  if (!livePlayer) {
    const { railwayDashboard } = await import('../tests/browser/railway-dashboard.mjs');
    await railwayDashboard(browser, pop, 'https://' + railwayName, instances[0].owner);
  }
  await browser.close();
  browser = undefined;
  testingBridge = false;
  const child = spawn(
    'pnpm',
    [
      'exec',
      'playwright',
      'test',
      ...(legacyCalls
        ? ['call-audio.spec.ts']
        : livePlayer
          ? ['live-player.spec.ts']
          : [
              'installed-extension.spec.ts',
              'player-overlay.spec.ts',
              'chat-only.spec.ts',
              'frame-transparency.spec.ts',
              'popup-settings.spec.ts',
            ]),
      ...process.argv.slice(legacyCalls ? 4 : livePlayer ? 3 : 2),
      '--forbid-only',
      livePlayer
        ? '--output=.private/live-player-results'
        : '--output=.private/installed-browser-results',
      '--reporter=list,json',
    ],
    {
      stdio: 'inherit',
      env: {
        ...process.env,
        PLAYWRIGHT_JSON_OUTPUT_NAME: join(work, 'results.json'),
        TEST_EXTENSION_PATH: extension,
        ...(publicSite && { TEST_STATIC_SITE: (await publicSite.listen()).url.origin }),
        ...(baseline && !livePlayer && { TEST_LEGACY_EXTENSION: legacy }),
        ...(livePlayer && {
          TEST_LOCAL_CERT_PIN: createHash('sha256')
            .update(
              new X509Certificate(await readFile(cert)).publicKey.export({
                type: 'spki',
                format: 'der',
              }),
            )
            .digest('base64'),
        }),
        TEST_URL: origins[1],
        TEST_SERVICE_ADMIN_KEY: instances[1].owner,
      },
    },
  );
  const [code] = await once(child, 'exit');
  assert.equal(code, 0, 'Installed browser regressions must pass.');
  const { stats } = JSON.parse(await readFile(join(work, 'results.json'), 'utf8'));
  assert.ok(stats.expected > 0, 'The installed-browser suites must execute.');
  assert.equal(stats.skipped, 0, 'Every selected regression must run.');
  assert.equal(stats.flaky, 0, 'A retry cannot qualify a regression for release.');
}
