// Maintainer-only. Uploads the checked website in the current directory as a new version of the
// WatchSesh.com Worker, without sending it visitors. The settings come from the live Worker,
// so nothing private is kept in this repository.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { closeSync, existsSync, openSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const worker = 'watchsesh';
const names = (list = []) => list.map(({ name }) => name).toSorted();
const classes = (list) => list.map(({ name, class_name }) => name + ':' + class_name).toSorted();
const limitKey = ({ name, simple: { limit, period } }) => [name, limit, period].join(':');

// Counting use of WatchSesh.com. Self-hosted configurations never contain either of these.
const flag = 'HOSTED_ANALYTICS';
const dataset = { binding: 'PRODUCT_ANALYTICS', dataset: 'watchsesh_product' };

/**
 * Combines the public configuration with what the live Worker uses. Stops at any difference.
 * Product counts follow the release's switch, whatever the live Worker has.
 */
export function officialConfig(
  community,
  { bindings, compatibility_date, migration_tag },
  analytics = false,
) {
  const kinds = Map.groupBy(bindings, ({ type }) => type);
  const take = (type) => {
    const found = kinds.get(type) ?? [];
    kinds.delete(type);
    return found;
  };
  const limits = take('ratelimit');
  const objects = take('durable_object_namespace');
  const vars = take('plain_text').filter(({ name }) => name !== flag);
  for (const live of take('analytics_engine'))
    assert.equal(live.name, dataset.binding, 'The live Worker has an unknown dataset');
  const secrets = names(take('secret_text'));
  assert.deepEqual(names(take('assets')), [community.assets.binding], 'Website files changed');
  assert.deepEqual([...kinds.keys()], [], 'The live Worker has bindings this tool does not know');
  assert.equal(compatibility_date, community.compatibility_date, 'Compatibility date changed');
  assert.deepEqual(
    classes(objects),
    classes(community.durable_objects.bindings),
    'Durable Objects changed: release them by hand',
  );
  assert.deepEqual(
    limits.map(limitKey).toSorted(),
    community.ratelimits.map(limitKey).toSorted(),
    'Rate limits changed',
  );
  for (const name of community.secrets.required)
    assert.ok(secrets.includes(name), 'The live Worker is missing ' + name);
  assert.ok(migration_tag, 'Unknown Durable Object migration');
  const { $schema: _, secrets: __, ...shared } = community;
  return {
    ...shared,
    name: worker,
    workers_dev: false,
    vars: {
      ...Object.fromEntries(vars.map(({ name, text }) => [name, text])),
      ...(analytics && { [flag]: 'watchsesh.com' }),
    },
    ...(analytics && { analytics_engine_datasets: [dataset] }),
    ratelimits: limits.map(({ name, namespace_id, simple }) => ({ name, namespace_id, simple })),
    // The classes match, so naming the applied migration makes Wrangler apply none.
    migrations: [{ tag: migration_tag }],
  };
}

/** Counts are on only when the release's own switch is, and its privacy page says so. */
export function analyticsSwitch(settings, privacy) {
  const enabled = settings !== null && JSON.parse(settings).enabled === true;
  assert.equal(
    privacy.includes('Counts on WatchSesh.com'),
    enabled,
    'The privacy page does not match the analytics switch',
  );
  return enabled;
}

async function liveSettings() {
  const { CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_API_TOKEN: token } = process.env;
  assert.ok(account && token, 'Add both Cloudflare secrets to the repository first');
  const read = async (path) => {
    const res = await fetch(
      'https://api.cloudflare.com/client/v4/accounts/' + account + '/workers/scripts/' + path,
      { headers: { authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(30000) },
    );
    assert.equal(res.status, 200, 'Cloudflare refused to read the live Worker');
    return (await res.json()).result;
  };
  const { deployments } = await read(worker + '/deployments');
  const [serving, ...others] = deployments[0].versions;
  assert.ok(serving.percentage === 100 && !others.length, 'Another rollout is in progress');
  const { resources } = await read(worker + '/versions/' + serving.version_id);
  console.log('Serving version, for rollback:', serving.version_id);
  return { ...resources.script_runtime, bindings: resources.bindings };
}

// Wrangler resolves asset paths from this file, so keep it beside wrangler.jsonc.
// Never overwrite an operator's file or leave live settings behind on failure.
export function withUploadConfig(path, config, upload) {
  const fd = openSync(path, 'wx', 0o600);
  try {
    writeFileSync(fd, JSON.stringify(config));
    upload();
  } finally {
    closeSync(fd);
    unlinkSync(path);
  }
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  assert.ok(!args.length || (args.length === 1 && args[0] === '--dry-run'), 'Unexpected arguments');
  assert.ok(existsSync('apps/web/dist/index.html'), 'Prepare and check the website first');
  // This file can run from another checkout, so use the release's own packages.
  const { parseConfigFileTextToJson } = createRequire(resolve('package.json'))('typescript');
  const { config: community, error } = parseConfigFileTextToJson(
    'wrangler.jsonc',
    readFileSync('wrangler.jsonc', 'utf8'),
  );
  assert.ok(!error, 'Unreadable wrangler.jsonc');
  const settings = 'scripts/hosted-analytics.json';
  const analytics = analyticsSwitch(
    existsSync(settings) ? readFileSync(settings, 'utf8') : null,
    readFileSync('apps/web/dist/privacy.html', 'utf8'),
  );
  const config = officialConfig(community, await liveSettings(), analytics);
  const { version } = JSON.parse(readFileSync('apps/extension/package.json', 'utf8'));
  const commit = execFileSync('git', ['rev-parse', '--short=7', 'HEAD'], { encoding: 'utf8' });
  const message = 'WatchSesh ' + version + ' ' + commit.trim();
  const command = '--filter @watchsesh/server exec wrangler versions upload';
  const options = ['--config', '../../wrangler.official.json', '--message', message];
  withUploadConfig('wrangler.official.json', config, () => {
    execFileSync('pnpm', command.split(' ').concat(options, args), { stdio: 'inherit' });
  });
}
