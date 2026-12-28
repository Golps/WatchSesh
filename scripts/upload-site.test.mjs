import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import { officialConfig } from './upload-site.mjs';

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
  const change = (edit) => {
    const settings = live();
    edit(settings);
    return () => officialConfig(community, settings);
  };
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
