import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

export function checkEnvironment(env) {
  if (
    Object.keys(env).some(
      (key) =>
        env[key] &&
        /^(CF_|CLOUDFLARE_|WRANGLER_(?!SEND_METRICS$|WRITE_LOGS$)|SERVICE_ADMIN_KEY$|NODE_(OPTIONS|TLS_REJECT_UNAUTHORIZED|EXTRA_CA_CERTS|DEBUG)$|SSLKEYLOGFILE$)/i.test(
          key,
        ),
    )
  )
    throw new Error('Start in a clean shell without Cloudflare, Wrangler or Node overrides');
}

// login and logout always act on the default profile in the pinned Wrangler.
// Use its file backend in a private temporary home, never the system keychain,
// the user's workspace, their own default profile or an inherited token.
export function scopedOptions(home, env) {
  const isolated = {};
  for (const key of [
    'PATH',
    'SystemRoot',
    'LANG',
    'TERM',
    'LC_ALL',
    'DISPLAY',
    'WAYLAND_DISPLAY',
    'XDG_RUNTIME_DIR',
    'DBUS_SESSION_BUS_ADDRESS',
  ]) {
    if (env[key]) isolated[key] = env[key];
  }
  return {
    cwd: home,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 30000,
    env: {
      ...isolated,
      HOME: home,
      USERPROFILE: home,
      XDG_CONFIG_HOME: home,
      XDG_STATE_HOME: home,
      XDG_CACHE_HOME: home,
      APPDATA: home,
      LOCALAPPDATA: home,
      TMPDIR: home,
      TEMP: home,
      TMP: home,
      CLOUDFLARE_AUTH_USE_KEYRING: 'false',
      WRANGLER_WRITE_LOGS: 'false',
      WRANGLER_SEND_METRICS: 'false',
      DO_NOT_TRACK: '1',
    },
  };
}

export async function withLogin(cli, use, show, run = spawnSync, env = process.env) {
  checkEnvironment(env);
  const home = mkdtempSync(join(tmpdir(), 'watchsesh-login-'));
  const options = scopedOptions(home, env);
  const wrangler = (args, extra) => run(process.execPath, [cli, ...args], { ...options, ...extra });
  try {
    show(
      'Use the Cloudflare page opened by Wrangler. Only approve your own request. Never share a device code.',
    );
    // Device login works without an inbound listener. Only the human at
    // their own interactive terminal should see Wrangler's short-lived code.
    const login = wrangler(
      ['login', '--device', '--scopes', 'account:read', 'workers_scripts:write'],
      { stdio: 'inherit', timeout: 15 * 60 * 1000 },
    );
    if (login.status !== 0) throw new Error('Cloudflare login cancelled');
    const result = wrangler(['auth', 'token', '--json']);
    let auth;
    try {
      if (result.status === 0) auth = JSON.parse(result.stdout);
    } catch {
      // A child-process error or parse failure can contain credentials.
    }
    if (auth?.type !== 'oauth' || typeof auth.token !== 'string' || !auth.token)
      throw new Error('Could not confirm this login');
    return await use(auth.token);
  } finally {
    let loggedOut = false;
    try {
      const logout = wrangler(['logout']);
      loggedOut = logout.status === 0 && logout.stdout?.includes('Successfully logged out.');
    } catch {
      // Keep the failure visible without printing a child error or stdout.
    }
    if (!loggedOut)
      show('Wrangler could not confirm logout. Check authorization in Cloudflare before retrying.');
    try {
      rmSync(home, { recursive: true, force: true });
    } catch {
      show('Remove the temporary sign-in folder on this computer: ' + home);
    }
  }
}
