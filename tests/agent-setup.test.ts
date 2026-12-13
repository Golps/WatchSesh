import assert from 'node:assert/strict';
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  rmSync,
  copyFileSync,
  existsSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { config, fixture, release } from './setup-fixture.mjs';
import { digest } from '../scripts/setup/release.mjs';

const result = (value: unknown, extra = {}) =>
  Response.json({ success: true, result: value, ...extra });

// Execute the actual copied deployment module with a closed transport. No Cloudflare
// access, live authorization, credentials, subprocesses or provider downloads.
test('the copied setup deploys once, reconciles by reads and rejects uncertain ownership', async (t) => {
  const prompt = readFileSync(new URL('../apps/web/host-setup.txt', import.meta.url), 'utf8');
  const module = prompt.split('```js\n')[1].split('\n```')[0];
  const worker = 'watchsesh-123456abcdef';
  const pin = '35d43e0590462fcea7e6c804f169a437d06ddf5c';
  const data = JSON.stringify({
    ...release,
    commit: pin,
    stamp: { ...release.stamp, commit: pin.slice(0, 7) },
  });
  const adapter = readFileSync(new URL('../scripts/setup/cloudflare.mjs', import.meta.url), 'utf8')
    .replace("from './release.mjs'", "from './watchsesh/scripts/setup/release.mjs'")
    .replace("const name = 'watchsesh'", "const name = '" + worker + "'")
    .replace("host !== 'watchsesh.'", "host !== name + '.'");
  const cwd = process.cwd(),
    dir = mkdtempSync(join(tmpdir(), 'watchsesh-prompt-'));
  try {
    const dest = join(dir, 'watchsesh/scripts/setup');
    mkdirSync(dest, { recursive: true });
    for (const f of ['cloudflare.mjs', 'release.mjs', 'flow.mjs'])
      copyFileSync(join(cwd, 'scripts/setup', f), join(dest, f));
    writeFileSync(join(dir, 'run.mjs'), module);
    writeFileSync(join(dir, 'instance.mjs'), adapter);
    writeFileSync(join(dir, 'verified.json'), data);
    const { setup } = await import(pathToFileURL(join(dir, 'run.mjs')).href);
    process.chdir(dir);
    for (const mode of [
      'success',
      'lost upload response',
      'lost reservation response',
      'wrong account',
      'no address',
      'missing policy',
      'expired',
      'changed token ID',
      'changed subdomain',
      'other deployment',
      'incomplete policy',
      'overlong grant',
      'altered adapter',
      'missing page',
      'name taken',
      'cancel',
      'password mismatch',
      'changed bundle',
      'wrong traffic',
      'wrong storage',
      'wrong rate',
      'preview enabled',
    ]) {
      await t.test(mode, async () => {
        const f = fixture({ ...release, stamp: { ...release.stamp, commit: pin.slice(0, 7) } });
        const { state } = f;
        const tokenID = 'c'.repeat(32);
        const expires =
          Date.now() + (mode === 'expired' ? -1 : mode === 'overlong grant' ? 7200000 : 900000);
        const deployed = () => state.versions.length === 1;
        const url = 'https://' + worker + '.mountain.workers.dev';
        const api = 'https://api.cloudflare.com/client/v4/accounts/' + config.account;
        const id = 'f'.repeat(32);
        const namespaces = ['SeshRoom', 'ServiceAccess', 'RealtimeBudget'].map((c, i) => ({
          id: String(i + 1).repeat(32),
          script: worker,
          class: c,
          name: worker + '_' + c,
          use_sqlite: mode !== 'wrong storage',
        }));
        const list = (value: unknown[]) =>
          result(value, {
            result_info: { page: 1, total_count: value.length + (mode === 'missing page' ? 1 : 0) },
          });
        const route = { url, enabled: true, previews_enabled: mode === 'preview enabled' };
        if (mode === 'no address') state.address = null;
        let policyReads = 0;
        if (mode === 'name taken') state.worker = { id, name: worker, tags: [] };
        state.drop = mode === 'lost upload response';
        state.dropReservation = mode === 'lost reservation response';
        let reads = 0;
        const send = async (u: string, init: RequestInit) => {
          assert.equal(init.redirect, 'error');
          if (u.startsWith(url + '/')) {
            assert.equal(init.headers, undefined);
            reads++;
            return f.send(u.replace(worker, 'watchsesh'), init);
          }
          assert.ok(u === api || u.startsWith(api + '/'));
          const path = u.slice(api.length);
          if (path === '/tokens/verify') {
            policyReads++;
            if (mode === 'changed subdomain' && policyReads > 1) state.address = 'different';
            return result({
              id: mode === 'changed token ID' ? '1'.repeat(32) : tokenID,
              status: mode === 'incomplete policy' ? 'disabled' : 'active',
              expires_on: new Date(expires).toISOString(),
            });
          }
          if (path === '/workers/durable_objects/namespaces?per_page=100')
            return list(deployed() ? namespaces : []);
          if (path === '/workers/workers?per_page=100') return list([]);
          if (path === '/workers/workers/' + id && deployed())
            return result({ ...state.worker, subdomain: route });
          const script = '/workers/scripts/' + worker;
          if (path === script + '/subdomain') return result(route);
          if (path === script + '/deployments')
            return result({
              deployments: [
                {
                  versions: [
                    {
                      version_id: mode === 'other deployment' ? 'other' : state.versions[0].id,
                      percentage: mode === 'wrong traffic' ? 0 : 100,
                    },
                  ],
                },
              ],
            });
          if (path === script + '/settings') {
            const version = f.writes().find((r) => r.path.endsWith('?deploy=true')).body;
            const bindings = version.bindings.map(
              ({ type, name, class_name, namespace_id, simple }) => {
                if (type === 'secret_text') return { type, name };
                if (type === 'durable_object_namespace')
                  return {
                    type,
                    name,
                    namespace_id: namespaces.find((n) => n.class === class_name)?.id,
                  };
                if (type === 'ratelimit' && mode === 'wrong rate')
                  return { type, name, namespace_id, simple: { ...simple, period: 600 } };
                return { type, name, namespace_id, simple };
              },
            );
            return result({ bindings });
          }
          return f.send(u.replace(worker, 'watchsesh'), init);
        };
        const options = {
          account: {
            id: config.account,
            name: mode === 'wrong account' ? 'other' : config.accountName,
          },
          address: 'mountain',
          worker,
          token: state.grant,
          tokenID,
          expires,
          policyChecked: mode !== 'missing policy',
          adapterHash: mode === 'altered adapter' ? 'changed' : digest(adapter),
          bundleHash: mode === 'changed bundle' ? 'changed' : digest(data),
          send,
          confirm: () => mode !== 'cancel',
          passwordPair: () => [f.password, mode === 'password mismatch' ? 'different' : f.password],
        };
        if (mode === 'success' || mode === 'lost upload response') {
          assert.equal(await setup(options), url + '/install#host');
          assert.equal(reads, 11);
        } else await assert.rejects(setup(options));
        const reserved = [
          'success',
          'lost upload response',
          'lost reservation response',
          'wrong traffic',
          'wrong storage',
          'wrong rate',
          'preview enabled',
          'other deployment',
        ].includes(mode);
        assert.equal(existsSync('receipt.json'), reserved);
        if (existsSync('receipt.json')) {
          const receipt = readFileSync('receipt.json', 'utf8');
          assert.ok(
            !receipt.includes(f.password) &&
              !receipt.includes(state.grant) &&
              !receipt.includes(state.upload),
          );
          assert.equal(JSON.parse(receipt).id, id);
          const count = f.writes().length;
          await assert.rejects(setup(options));
          assert.equal(f.writes().length, count);
          assert.equal(f.writes().filter((r) => r.path === '/workers/workers').length, 1);
          assert.equal(
            f.writes().filter((r) => r.path.endsWith('?deploy=true')).length,
            mode === 'lost reservation response' ? 0 : 1,
          );
          rmSync('receipt.json');
        } else assert.equal(f.writes().length, 0);
      });
    }
  } finally {
    process.chdir(cwd);
    rmSync(dir, { recursive: true, force: true });
  }
});
