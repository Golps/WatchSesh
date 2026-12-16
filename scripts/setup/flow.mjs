import { existsSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { setTimeout as waitFor } from 'node:timers/promises';
import {
  accounts,
  connection,
  Conflict,
  install,
  prepare,
  ready,
  reconcile,
  target,
} from './cloudflare.mjs';
import { pinned } from './release.mjs';

// Only nonsecret identity and write checkpoints survive interruption. Never
// deserialize a target URL, password, token or deployment request from disk.
function checkpoint(plan, commit) {
  const { account, subdomain, tag, id, reserving, submitted } = plan;
  return { commit, account, subdomain, tag, id, reserving: !!reserving, submitted: !!submitted };
}

export function journal(file) {
  return {
    read: () => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null),
    save(record) {
      const temp = file + '.' + process.pid + '.new';
      writeFileSync(temp, JSON.stringify(record), { flag: 'wx', mode: 0o600 });
      renameSync(temp, file);
    },
    lock() {
      const lock = file + '.lock';
      writeFileSync(lock, String(process.pid), { flag: 'wx', mode: 0o600 });
      return () => unlinkSync(lock);
    },
  };
}

function resume(record, commit, account) {
  if (!record) return;
  if (
    record.account !== account ||
    record.commit !== commit ||
    !/^watchsesh-[a-f0-9]{32}$/.test(record.tag) ||
    (record.id !== undefined && !/^[a-f0-9]{32}$/.test(record.id)) ||
    typeof record.reserving !== 'boolean' ||
    typeof record.submitted !== 'boolean' ||
    (record.submitted && !record.id)
  )
    throw new Conflict();
  return { ...prepare(record.subdomain), ...checkpoint(record, commit) };
}

export async function setup({
  token,
  release,
  commit,
  record,
  ui,
  signal,
  send = fetch,
  wait = waitFor,
}) {
  pinned(release, commit);
  const saved = record.read();
  const choices = await accounts(send, signal, token);
  const index = await ui.choose(choices);
  const account = choices[index];
  if (!Number.isSafeInteger(index) || !account) throw new Conflict();
  const api = connection(send, account.id, token);
  const attempt = resume(saved, commit, account.id);
  const previous = attempt?.reserving || attempt?.id ? attempt : undefined;
  const dashboard = 'https://dash.cloudflare.com/' + account.id + '/workers-and-pages';
  ui.show('Selected ' + account.name + ' (' + account.id + ')');
  let result = await target(api, signal, account, previous);
  if (!result.current) {
    ui.show(
      'Open ' +
        dashboard +
        ' and check Account details → Subdomain. Wait for the address to settle. Choose a first free address only if prompted. Never edit an existing one.',
    );
    if (!(await ui.confirm('Recheck this account after the address appears?', 'CHECK'))) return;
    result = await target(api, signal, account);
    if (!result.current) {
      ui.show('No Workers address yet. No site created. Try again after the address appears.');
      return;
    }
  }
  const plan = previous ?? { ...prepare(result.current), account: account.id };
  const save = () => record.save(checkpoint(plan, commit));
  const { show } = ui;
  if (plan.reserving && !plan.id) throw new Conflict();
  if (!plan.submitted) {
    show('Check Workers Free in ' + dashboard + '. Stop if the plan is paid or unclear.');
    show(
      (previous ? 'Continue only this empty reservation' : 'Create one new site') +
        ' at ' +
        plan.host +
        '. Includes private rooms, synced playback, text chat and downloads.',
    );
    if (!(await ui.confirm('Confirm this exact account, address and Workers Free plan?', 'FREE')))
      return;
    plan.password = await ui.password();
    if (!/^[A-Za-z0-9]{32,256}$/.test(plan.password ?? '')) throw new Conflict();
    // Recheck the account and address after the user had time to change tabs.
    const current = await target(api, signal, account, previous);
    if (current.current !== plan.subdomain) throw new Conflict();
  } else show('Checking the existing deployment without writing again.');
  try {
    await install(api, signal, plan, release, show, save);
  } catch (error) {
    if (error instanceof Conflict || signal.aborted) throw error;
    if (!(plan.submitted || plan.reserving)) throw error;
    show('Checking whether Cloudflare accepted the last request.');
    if (!(await reconcile(api, signal, plan, save, wait))) throw error;
  } finally {
    delete plan.password;
  }
  show('Checking the site, pairing, dashboard, invitations and three downloads.');
  return ready(send, signal, plan, release, wait);
}
