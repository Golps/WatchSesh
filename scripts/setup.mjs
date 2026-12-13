// Standalone terminal entry point. No WatchSesh service or browser listener.
import { execFileSync } from 'node:child_process';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { join } from 'node:path';
import { stdin, stdout } from 'node:process';
import { withLogin, checkEnvironment } from './setup/login.mjs';
import { build, checkSource, version } from './setup/release.mjs';
import { Conflict } from './setup/cloudflare.mjs';
import { setup, journal } from './setup/flow.mjs';

const show = (line) => console.log(line);

export async function published(commit, send = fetch, git = execFileSync) {
  const tag = 'v' + version;
  const response = await send('https://api.github.com/repos/Golps/WatchSesh/releases/tags/' + tag, {
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) return false;
  const release = await response.json();
  if (
    release.tag_name !== tag ||
    release.draft !== false ||
    release.prerelease !== false ||
    release.html_url !== 'https://github.com/Golps/WatchSesh/releases/tag/' + tag
  )
    return false;
  const ref = 'refs/tags/' + tag;
  const remote = git(
    'git',
    [
      'ls-remote',
      '--exit-code',
      '--tags',
      'https://github.com/Golps/WatchSesh.git',
      ref,
      ref + '^{}',
    ],
    {
      encoding: 'utf8',
      timeout: 30000,
      stdio: ['ignore', 'pipe', 'ignore'],
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    },
  );
  const refs = new Map(
    remote
      .trim()
      .split('\n')
      .map((line) => line.split('\t').toReversed()),
  );
  return (refs.get(ref + '^{}') ?? refs.get(ref)) === commit;
}

function terminal(controller) {
  const { signal } = controller;
  const cancel = () => controller.abort();
  async function ask(question, silent = false) {
    signal.throwIfAborted();
    const output = silent
      ? new Writable({
          write(_chunk, _type, done) {
            done();
          },
        })
      : stdout;
    stdout.write(question + ' ');
    const input = createInterface({ input: stdin, output, terminal: true, historySize: 0 });
    input.once('SIGINT', cancel);
    input.once('close', cancel);
    try {
      return await input.question('', { signal });
    } finally {
      input.removeListener('close', cancel);
      input.close();
      if (silent) stdout.write('\n');
    }
  }
  return {
    show,
    async choose(choices) {
      choices.forEach(({ name, id }, i) => show(i + 1 + '. ' + name + ' (' + id + ')'));
      const n = await ask(
        'Enter the number of your Cloudflare account, or press Ctrl+C to cancel.',
      );
      return /^[1-9][0-9]*$/.test(n) ? Number(n) - 1 : -1;
    },
    confirm: async (question, word) =>
      (await ask(question + ' Type ' + word + ' to continue.')) === word,
    async password() {
      show(
        'Save a new dashboard password in your password manager. Use 32–256 random letters and digits. Do not use your Cloudflare password.',
      );
      const password = await ask('Dashboard password (hidden)', true);
      if (
        !/^[A-Za-z0-9]{32,256}$/.test(password) ||
        password !== (await ask('Repeat dashboard password (hidden)', true))
      ) {
        show('Password format or confirmation did not match. No deployment started.');
        throw new Error('Password not confirmed');
      }
      return password;
    },
  };
}

async function main() {
  process.umask(0o077);
  const [commit, flag, ...extra] = process.argv.slice(2);
  const preview = flag === '--check';
  let message =
    'Use the exact setup command from the released site in a clean checkout with Node 24, Git and pnpm 11.25.0.';
  const controller = new AbortController();
  const ui = terminal(controller);
  const abort = () => controller.abort();
  let result;
  let unlock;
  try {
    if (extra.length || (flag && !preview) || Number(process.versions.node.split('.')[0]) !== 24)
      throw new Error();
    checkSource(commit, preview);
    message =
      'Use a clean terminal without Cloudflare credentials, custom Wrangler settings or Node overrides.';
    checkEnvironment(process.env);
    if (!preview) {
      message =
        'Run setup yourself in a private interactive terminal. Do not use an agent transcript or redirect output.';
      if (!stdin.isTTY || !stdout.isTTY || !process.stderr.isTTY || process.env.CI)
        throw new Error();
      message =
        'Could not confirm the public release tag and commit. Stop until the matching release is published.';
      if (!(await published(commit))) throw new Error();
    }
    message =
      'Build stopped. Check Git, Node 24, pnpm 11.25.0 and your connection. No sign-in attempted.';
    show('Preparing WatchSesh ' + version + ' from ' + commit + ' on this computer.');
    result = await build(commit, preview);
    show('Checked release package SHA-256 ' + result.digest);
    if (preview) return;
    const record = journal(join('.git', 'watchsesh-setup.json'));
    message =
      'Setup is already running or was interrupted. Check docs/self-hosting.md before unlocking it.';
    unlock = record.lock();
    process.once('SIGTERM', abort);
    process.once('SIGINT', abort);
    show(
      'Wrangler needs account read and Workers script access. These permissions may cover multiple accounts. Setup only writes to the one you confirm.',
    );
    show(
      'Wrangler keeps temporary credentials in a private folder and requests logout on exit. Press Ctrl+C to stop. Cancelling cannot undo an accepted write.',
    );
    message =
      'Setup stopped. Check login and permissions. A site may already exist. Retry from this same folder to check it safely.';
    const link = await withLogin(
      result.cli,
      (token) =>
        setup({
          token,
          commit,
          release: result.release,
          record,
          ui,
          signal: controller.signal,
        }),
      show,
    );
    if (!link) {
      show('Setup stopped before deployment.');
      process.exitCode = 1;
      return;
    }
    show('Your site passed its checks. Bookmark ' + link);
    show(
      'Connect your desktop extension, open Host dashboard, create a room and connect your video first. Share only the invite link.',
    );
  } catch (error) {
    process.exitCode = 1;
    if (error instanceof Conflict)
      message =
        'Account, address or site conflict. Check Workers & Pages. Never overwrite an existing Worker.';
    if (controller.signal.aborted)
      message = 'Stopped. A request may already have succeeded. Retry from the same folder.';
    show(message);
    if (unlock) show('Retry from here with node scripts/setup.mjs ' + commit);
  } finally {
    process.off('SIGTERM', abort);
    process.off('SIGINT', abort);
    unlock?.();
    result?.close();
  }
}

if (import.meta.main) await main();
