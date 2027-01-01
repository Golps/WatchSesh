import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import { analyticsSwitch, officialConfig, withUploadConfig } from './upload-site.mjs';

const { config: community } = ts.parseConfigFileTextToJson(
  'wrangler.jsonc',
  readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8'),
);
const live = () => ({
  compatibility_date: community.compatibility_date,
  migration_tag: 'v9',
  bindings: [
    { type: 'assets', name: 'ASSETS' },
    { type: 'secret_text', name: 'SERVICE_ADMIN_KEY' },
    { type: 'secret_text', name: 'REALTIME_SFU_APP_TOKEN' },
    { type: 'plain_text', name: 'WATCHSESH_EDITION', text: 'community' },
    ...community.ratelimits.map((limit, index) => ({
      ...limit,
      type: 'ratelimit',
      namespace_id: String(index + 1),
    })),
    ...community.durable_objects.bindings.map((binding) => ({
      ...binding,
      type: 'durable_object_namespace',
      namespace_id: 'fixture',
    })),
  ],
});

const change = (edit) => {
  const settings = live();
  edit(settings);
  return () => officialConfig(community, settings);
};

test('the live configuration is private and temporary, even when an upload fails', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'upload-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'wrangler.official.json');
  const config = officialConfig(community, live());
  const inspect = () => {
    assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), config);
    if (process.platform !== 'win32') assert.equal(statSync(path).mode & 0o077, 0);
  };
  withUploadConfig(path, config, inspect);
  assert.equal(existsSync(path), false);
  assert.throws(
    () =>
      withUploadConfig(path, config, () => {
        inspect();
        throw new Error('Upload failed');
      }),
    /Upload failed/,
  );
  assert.equal(existsSync(path), false);
  writeFileSync(path, 'existing file');
  assert.throws(() => withUploadConfig(path, config, inspect), { code: 'EEXIST' });
  assert.equal(readFileSync(path, 'utf8'), 'existing file');
});

test('uploads keep the settings of the live Worker', () => {
  const config = officialConfig(community, live());
  assert.equal(config.name, 'watchsesh');
  assert.equal(config.workers_dev, false);
  assert.deepEqual(config.migrations, [{ tag: 'v9' }]);
  assert.deepEqual(config.vars, { WATCHSESH_EDITION: 'community' });
  assert.deepEqual(
    config.ratelimits.map(({ namespace_id }) => namespace_id),
    ['1', '2', '3'],
  );
  assert.deepEqual(config.assets, community.assets);
  assert.ok(!JSON.stringify(config).includes('REALTIME_SFU_APP_TOKEN'));
});

test('uploads stop when the live Worker differs from the release', () => {
  const without = (type) => change((s) => (s.bindings = s.bindings.filter((b) => b.type !== type)));
  assert.throws(
    change((s) => s.bindings.push({ type: 'kv_namespace', name: 'NEW' })),
    /does not know/,
  );
  assert.throws(
    change((s) => (s.compatibility_date = '2020-01-01')),
    /Compatibility/,
  );
  assert.throws(
    change((s) => delete s.migration_tag),
    /migration/,
  );
  assert.throws(without('durable_object_namespace'), /Durable Objects changed/);
  assert.throws(without('ratelimit'), /Rate limits/);
  assert.throws(without('secret_text'), /missing SERVICE_ADMIN_KEY/);
});

test('product counts follow the release switch, whatever the live Worker has', () => {
  const counting = live();
  counting.bindings.push(
    { type: 'plain_text', name: 'HOSTED_ANALYTICS', text: 'watchsesh.com' },
    { type: 'analytics_engine', name: 'PRODUCT_ANALYTICS', dataset: 'watchsesh_product' },
  );
  for (const settings of [live(), counting]) {
    const off = officialConfig(community, settings);
    assert.doesNotMatch(JSON.stringify(off), /analytics/i);
    const on = officialConfig(community, settings, true);
    assert.deepEqual(on.vars, {
      WATCHSESH_EDITION: 'community',
      HOSTED_ANALYTICS: 'watchsesh.com',
    });
    assert.deepEqual(on.analytics_engine_datasets, [
      { binding: 'PRODUCT_ANALYTICS', dataset: 'watchsesh_product' },
    ]);
    for (const config of [off, on]) assert.deepEqual(config.observability, { enabled: false });
  }
  assert.throws(
    change((s) => s.bindings.push({ type: 'analytics_engine', name: 'OTHER' })),
    /unknown dataset/,
  );
});

test('an upload stops when the privacy page and the analytics switch disagree', () => {
  const told = '<h2>Counts on WatchSesh.com</h2>';
  assert.equal(analyticsSwitch('{ "enabled": true }', told), true);
  assert.equal(analyticsSwitch('{ "enabled": false }', ''), false);
  assert.equal(analyticsSwitch(null, ''), false);
  assert.throws(() => analyticsSwitch('{ "enabled": true }', ''), /privacy page/);
  assert.throws(() => analyticsSwitch('{ "enabled": false }', told), /privacy page/);
  assert.throws(() => analyticsSwitch(null, told), /privacy page/);
});
