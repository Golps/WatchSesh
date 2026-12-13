import { setTimeout as wait } from 'node:timers/promises';
import {
  AddressTaken,
  authorize,
  Conflict,
  connection,
  confirmGrant,
  label,
  exchange,
  install,
  loopback,
  origin as httpsOrigin,
  prepare,
  random,
  revoke,
  target,
  verify,
} from './cloudflare.mjs';

export function originFor(config) {
  const { client, account, accountName, httpLoopback = false, hostedOrigin } = config;
  if (
    config.visibility !== 'private' ||
    config.environment !== 'isolated' ||
    typeof httpLoopback !== 'boolean' ||
    typeof accountName !== 'string' ||
    !accountName.trim() ||
    !/^[0-9a-f]{32}$/.test(account) ||
    !/^[A-Za-z0-9_-]{6,128}$/.test(client)
  ) {
    throw new Error('A private test client and a single isolated sandbox are required');
  }
  if (hostedOrigin === undefined) return httpLoopback ? loopback : httpsOrigin;
  const url = new URL(hostedOrigin);
  if (
    httpLoopback ||
    url.protocol !== 'https:' ||
    url.origin !== hostedOrigin ||
    !/^[a-z0-9.-]+\.[a-z]+$/.test(url.hostname) ||
    url.hostname.endsWith('.localhost') ||
    !url.hostname.split('.').every((part) => label.test(part))
  ) {
    throw new Error('Use the exact registered HTTPS origin');
  }
  return hostedOrigin;
}

// One browser, one active attempt. Only the fields in view() leave this closure.
export function session(config, release, send = fetch, pause = wait) {
  const { client, account, accountName } = config;
  const origin = originFor(config);
  const hosted = config.hostedOrigin !== undefined;
  const redirect = origin + '/callback';
  const id = random();
  let auth;
  let token;
  let destination;
  let plan;
  let stage = 'start';
  let message = '';
  let warning = false;
  let consented = false;
  let needsAddress = false;
  let controller = new AbortController();
  let deadline;
  let callbackDeadline;
  let task = Promise.resolve();

  function view() {
    return {
      stage,
      message,
      warning,
      consented,
      expected: accountName,
      account: destination?.account,
      current: destination?.current,
      host: plan?.host,
      password: stage === 'save' ? plan.password : undefined,
      url: stage === 'ready' ? 'https://' + plan.host + '/install#host' : undefined,
      addressSetup:
        stage === 'blocked' && needsAddress
          ? 'https://dash.cloudflare.com/' + account + '/workers/onboarding'
          : undefined,
    };
  }

  function change(next, text = '') {
    stage = next;
    message = text;
  }

  async function discard(grant) {
    if (!(await revoke(send, client, grant))) warning = true;
  }

  async function forget() {
    clearTimeout(deadline);
    auth = undefined;
    if (plan) plan.password = undefined;
    const grant = token;
    token = undefined;
    if (grant) await discard(grant);
  }

  async function cancel() {
    if (stage === 'stopping') return task;
    if (['ready', 'cancelled', 'denied', 'blocked', 'start'].includes(stage)) return;
    controller.abort();
    change('stopping');
    // A pending exchange can still deliver a token after cancellation.
    // Keep the page refreshing until that task has also finished revoking it.
    task = Promise.all([task, forget()]).then(() => {
      const detail = plan?.started
        ? 'Cloudflare may have kept the address or site. Check Workers & Pages before starting over.'
        : 'No site was created.';
      change('cancelled', detail);
    });
    return task;
  }

  async function stopWith(next, detail) {
    change('stopping');
    await forget();
    change(next, detail);
  }

  function run(work, fallback) {
    const { signal } = controller;
    task = work(signal).catch(async (error) => {
      if (signal.aborted) return;
      if (error instanceof AddressTaken) {
        plan = undefined;
        change('confirm', 'That address is taken. Choose another name and save the new password.');
      } else if (error instanceof Conflict) {
        await stopWith(
          'blocked',
          'The account did not match or the site or address changed. Check Workers & Pages before trying again.',
        );
      } else if (fallback === 'retry') {
        const detail = plan.addressPending
          ? 'Cloudflare has not confirmed the address. Retry only checks the original request. Check Workers & Pages before starting over.'
          : plan.reserving && !plan.id
            ? 'Cloudflare has not confirmed your site reservation. Retry checks for that reservation and continues only if it matches. Check Workers & Pages before starting over.'
            : plan.submitted
              ? 'Cloudflare has not confirmed the version. Retry only checks the original request. If it is still missing, check Workers & Pages.'
              : 'Setup was interrupted. Retry checks what Cloudflare already saved.';
        change('retry', detail);
      } else if (fallback === 'checking') {
        change('checking', 'The site has not answered all checks yet. Check again in a moment.');
      } else {
        await stopWith('denied', 'Sign-in did not finish. No site was created.');
      }
    });
  }

  async function check(signal) {
    change('busy', 'Checking the site, room service and downloads');
    for (const delay of [0, 1500, 3500, 6000]) {
      if (delay) await pause(delay, undefined, { signal });
      try {
        await verify(send, signal, plan.host, release);
        signal.throwIfAborted();
        change('ready');
        return;
      } catch {
        signal.throwIfAborted();
      }
    }
    throw new Error('Not ready');
  }

  function start() {
    if (!['start', 'cancelled', 'denied', 'blocked'].includes(stage)) return;
    controller = new AbortController();
    destination = plan = undefined;
    needsAddress = false;
    auth = authorize(client, redirect);
    callbackDeadline = Date.now() + 5 * 60000;
    deadline = setTimeout(cancel, 10 * 60000).unref();
    change('waiting');
    return auth.url;
  }

  function callback(fields) {
    if (
      !auth ||
      stage !== 'waiting' ||
      Date.now() >= callbackDeadline ||
      fields.getAll('state').length !== 1 ||
      fields.get('state') !== auth.state
    ) {
      return false;
    }
    const { verifier } = auth;
    auth = undefined;
    if (fields.has('error') || fields.getAll('code').length !== 1 || !fields.get('code')) {
      clearTimeout(deadline);
      change('denied', 'Cloudflare sign-in was cancelled. No site was created.');
      return true;
    }
    consented = true;
    change('busy', 'Checking the selected Cloudflare account');
    run(async (signal) => {
      const grant = await exchange(send, client, redirect, verifier, fields.get('code'), discard);
      if (signal.aborted) return discard(grant);
      token = grant;
      if (hosted) await confirmGrant(send, signal, token, account, accountName);
      const selected = await target(connection(send, account, token), signal, account, accountName);
      signal.throwIfAborted();
      if (hosted && !selected.current) {
        needsAddress = true;
        await stopWith(
          'blocked',
          'No site was created. This Cloudflare account needs its first workers.dev address.',
        );
        return;
      }
      destination = selected;
      change('confirm');
    }, 'denied');
    return true;
  }

  function choose(value) {
    if (stage !== 'confirm') return false;
    plan = prepare(value, destination.current);
    change('save');
    return true;
  }

  function proceed() {
    if (stage === 'checking') {
      run(check, 'checking');
      return true;
    }
    if (stage !== 'save' && stage !== 'retry') return false;
    run(async (signal) => {
      await install(connection(send, account, token), signal, plan, release, (line) => {
        if (!signal.aborted) change('busy', line);
      });
      signal.throwIfAborted();
      change('busy', 'Revoking the setup token');
      await forget();
      signal.throwIfAborted();
      run(check, 'checking');
    }, 'retry');
    return true;
  }

  return {
    id,
    hosted,
    origin,
    view,
    start,
    callback,
    choose,
    proceed,
    cancel,
    async settled() {
      await task;
      await task;
    },
  };
}
