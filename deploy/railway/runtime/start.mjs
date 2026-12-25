import fs from 'node:fs';
import { isIP } from 'node:net';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { gateway } from './edge.mjs';
import { verify } from './verify.mjs';

// One close can keep workerd draining for about ten seconds. A disconnect
// immediately before shutdown can extend that. Leave headroom for container exit.
export const shutdownLimitMs = 26000;
export function checkSettings(e, mounts) {
  const host = e.RAILWAY_PUBLIC_DOMAIN;
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.up\.railway\.app$/.test(host ?? ''))
    throw Error('A single generated Railway domain is required');
  if (e.WATCHSESH_EDGE_REVIEW !== 'verified-single-service-v1')
    throw Error('Railway edge validation pending');
  if (!/^[1-9]\d{3,4}$/.test(e.PORT ?? '') || Number(e.PORT) > 65535 || Number(e.PORT) < 1024)
    throw Error('Missing or invalid PORT');
  if (e.RAILWAY_TCP_PROXY_DOMAIN || e.RAILWAY_TCP_PROXY_PORT || e.RAILWAY_TCP_APPLICATION_PORT)
    throw Error('TCP proxy is unsupported');
  if (
    e.RAILWAY_VOLUME_MOUNT_PATH !== '/data' ||
    !e.RAILWAY_VOLUME_NAME ||
    !mounts
      .split('\n')
      .some((l) => l.split(' ')[4] === '/data' && l.split(' ')[5]?.split(',').includes('rw'))
  )
    throw Error('A writable volume must be mounted at /data');
  if (
    !/^[A-Za-z0-9]{32,256}$/.test(e.SERVICE_ADMIN_KEY ?? '') ||
    new Set(e.SERVICE_ADMIN_KEY).size < 8
  )
    throw Error('Generated dashboard password is missing or invalid');
  return { host, port: Number(e.PORT) };
}

// Root may create just the dedicated subdirectory of Railway's mounted volume.
// Drop all group memberships and both IDs before starting either listener.
function dataDir() {
  const dir = '/data/watchsesh';
  if (!fs.lstatSync('/data').isDirectory() || fs.realpathSync('/data') !== '/data')
    throw Error('Invalid mount');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { mode: 0o700 });
  const stat = fs.lstatSync(dir);
  if (!stat.isDirectory() || fs.realpathSync(dir) !== dir || ![0, 1000].includes(stat.uid))
    throw Error('Invalid data directory');
  if (process.getuid() === 0) {
    fs.chownSync(dir, 1000, 1000);
    fs.chmodSync(dir, 0o700);
    process.setgroups([]);
    process.setgid(1000);
    process.setuid(1000);
  }
  if (
    process.getuid() !== 1000 ||
    process.getgid() !== 1000 ||
    (fs.statSync(dir).mode & 0o077) !== 0
  )
    throw Error('Require private storage as uid 1000');
  fs.accessSync(dir, fs.constants.W_OK | fs.constants.X_OK | fs.constants.R_OK);
  return dir;
}

// The host's own log shows why the server failed, never who watched what. Room
// codes, addresses, tokens and the password are hidden before a line is written.
export function safeLine(line, owner = '') {
  return (owner ? line.replaceAll(owner, '[key]') : line)
    .replace(/\b[a-z][a-z+.-]*:\/\/\S+/gi, '[url]')
    .replace(/\bBearer\s+\S+/gi, '[key]')
    .replace(/\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/gi, '[id]')
    .replace(/\b[0-9a-f]{32,}\b/gi, '[id]')
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, '[address]')
    .replace(/[0-9a-f:]*:[0-9a-f:]+/gi, (part) => (isIP(part) ? '[address]' : part))
    .replace(/\b[A-HJ-NP-Z2-9]{10}\b/g, '[room]')
    .slice(0, 500);
}

// A failing server can repeat itself without end, and logs count as usage.
const linesPerMinute = 60;
export function relayLog(stream, owner, write = (line) => console.error(line)) {
  let since = 0;
  let lines = 0;
  createInterface({ input: stream }).on('line', (line) => {
    const now = Date.now();
    if (now - since >= 60000) {
      since = now;
      lines = 0;
    }
    lines++;
    if (lines <= linesPerMinute) write(safeLine(line, owner));
    else if (lines === linesPerMinute + 1) write('More log lines hidden for a minute');
  });
}

export function launch({ binary, site, storage, owner }) {
  // Only the standalone secret provider receives the password. No argv, disk or cloud token.
  return spawn(
    binary,
    [
      'serve',
      'standalone.json',
      '--experimental',
      '--data-dir',
      storage,
      '--socket-addr',
      'http=127.0.0.1:0',
      '--control-fd',
      '3',
    ],
    {
      cwd: site,
      env: {
        PATH: '/usr/bin:/bin',
        HOME: '/tmp',
        TMPDIR: '/tmp',
        WORKERD_SECRET_SERVICE_ADMIN_KEY: owner,
      },
      stdio: ['ignore', 'pipe', 'pipe', 'pipe'],
    },
  );
}
// Take the bound endpoint from this child before sending a readiness credential.
export async function childPort(child) {
  const lines = createInterface({ input: child.stdio[3] });
  const [line] = await once(lines, 'line', { signal: AbortSignal.timeout(10000) });
  const event = JSON.parse(line);
  if (
    event.event !== 'listen' ||
    event.socket !== 'http' ||
    !Number.isInteger(event.port) ||
    event.port <= 0 ||
    event.port > 65535
  )
    throw Error('Missing loopback endpoint');
  return event.port;
}
export async function ready(port, owner, alive, { stamp } = verify()) {
  const base = 'http://127.0.0.1:' + port;
  async function check(path, opts = {}) {
    const r = await fetch(base + path, {
      signal: AbortSignal.timeout(1800),
      redirect: 'error',
      ...opts,
    });
    if (!r.ok) throw Error('Not ready');
    return r.json();
  }
  for (let n = 0; n < 75 && alive(); n++) {
    try {
      const status = await check('/api/instance');
      const build = await check('/downloads/build.json');
      const update = await check('/api/extension/build');
      const admin = await check('/api/admin/access', {
        headers: { authorization: 'Bearer ' + owner },
      });
      if (
        status.app === 'WatchSesh' &&
        status.calls === false &&
        status.edition === 'community' &&
        status.protocol === 1 &&
        status.guestAccess === 'room-code' &&
        status.admission === 'invite-only' &&
        build.commit === stamp.commit &&
        build.time === stamp.time &&
        update.commit === stamp.commit &&
        update.time === stamp.time &&
        build.edition === 'community' &&
        admin.policy &&
        admin.callProviderReady === false
      )
        return;
      throw Error('Unexpected release');
    } catch {
      await delay(120);
    }
  }
  throw Error('Local runtime failed startup checks');
}

// Only the first line: an assertion's difference would list every release file.
function reason(error) {
  const [first] = String(error?.message ?? error).split('\n');
  return safeLine(first, process.env.SERVICE_ADMIN_KEY);
}

async function start() {
  process.umask(0o077);
  const { host, port } = checkSettings(
    process.env,
    fs.readFileSync('/proc/self/mountinfo', 'utf8'),
  );
  const release = verify();
  const storage = dataDir();
  const site = resolve(dirname(fileURLToPath(import.meta.url)), '../payload');
  const binary = '/usr/local/bin/workerd';
  const child = launch({ binary, site, storage, owner: process.env.SERVICE_ADMIN_KEY });
  relayLog(child.stdout, process.env.SERVICE_ADMIN_KEY);
  relayLog(child.stderr, process.env.SERVICE_ADMIN_KEY);
  let accepting = false,
    ending = false;
  let server;
  const connections = new Set();
  function close(code) {
    if (ending) return;
    ending = true;
    accepting = false;
    process.exitCode = code;
    server?.close();
    for (const c of connections) c.destroy();
    if (child.exitCode === null && !child.signalCode && child.pid) {
      child.kill('SIGTERM');
      const guard = setTimeout(() => child.kill('SIGKILL'), shutdownLimitMs);
      guard.unref();
      child.once('exit', (status, signal) => {
        clearTimeout(guard);
        // Do not report an abnormal or forced child exit as a clean stop.
        if (status !== 0 || signal) process.exitCode = 1;
      });
    }
  }
  process.once('SIGTERM', () => {
    if (ending) return;
    const began = performance.now();
    // Railway can mark a deployment removed after either a clean exit or a forced kill.
    process.once('exit', (code) => {
      if (code === 0 && child.exitCode === 0 && !child.signalCode)
        fs.writeSync(
          1,
          'WatchSesh stopped cleanly after SIGTERM in ' +
            Math.round(performance.now() - began) +
            ' ms\n',
        );
    });
    close(0);
  });
  process.once('SIGINT', () => close(0));
  child.on('error', () => close(1));
  child.on('exit', (code, signal) => {
    if (!ending) console.error('WatchSesh server stopped by itself:', signal ?? code);
    close(1);
  });
  try {
    const localPort = await childPort(child);
    server = gateway(host, localPort, () => accepting);
    server.on('error', () => close(1));
    server.on('connection', (s) => {
      connections.add(s);
      s.once('close', () => connections.delete(s));
    });
    await ready(localPort, process.env.SERVICE_ADMIN_KEY, () => !ending, release);
    if (ending) return;
    delete process.env.SERVICE_ADMIN_KEY;
    accepting = true;
    server.listen(port, '0.0.0.0');
    await once(server, 'listening');
    console.log('WatchSesh ready', release.version, release.commit);
  } catch (error) {
    if (!ending) {
      console.error('WatchSesh startup failed:', reason(error));
      close(1);
    }
  }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  start().catch((error) => {
    console.error(
      'WatchSesh refused startup. Check the domain, volume, dashboard password and edge validation:',
      reason(error),
    );
    process.exitCode = 1;
  });
}
