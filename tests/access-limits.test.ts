import assert from 'node:assert/strict';
import test from 'node:test';
import type { AccessEnv } from '../apps/server/src/service-access';
import type { ServicePolicy } from '../packages/shared/src/index';
import { visitorKey } from '../apps/server/src/visitor';
import { deferred, loadRuntime } from './helpers/runtime';

test('one IPv6 network counts as one visitor, and IPv4 addresses stay separate', () => {
  const same = ['2001:db8:1:2::1', '2001:DB8:1:2:ffff::9', '2001:0db8:0001:0002:0:0:0:3'];
  assert.deepEqual([...new Set(same.map(visitorKey))], ['2001:db8:1:2::/64']);
  assert.notEqual(visitorKey('2001:db8:1:3::1'), visitorKey(same[0]!));
  assert.equal(visitorKey('2001:db8::1'), '2001:db8:0:0::/64');
  assert.equal(visitorKey('::1'), '0:0:0:0::/64');
  assert.equal(visitorKey('192.0.2.1'), '192.0.2.1');
  assert.equal(visitorKey('::ffff:192.0.2.1'), '192.0.2.1');
  assert.equal(visitorKey('unknown'), 'unknown');
});

test('simultaneous policy reads coalesce, but new admissions see maintenance and failures', async () => {
  let result = deferred<ServicePolicy>();
  let reads = 0;
  const env = { SERVICE_ACCESS: {} } as AccessEnv;
  const { admissionPolicy } = loadRuntime<{
    admissionPolicy(env: AccessEnv): Promise<ServicePolicy>;
  }>(new URL('../apps/server/src/access-http.ts', import.meta.url), {
    './service-access': {
      accessControl: () => ({
        policy: () => {
          reads++;
          return result.promise;
        },
      }),
    },
  });
  const first = admissionPolicy(env);
  const second = admissionPolicy(env);
  assert.equal(reads, 1);
  result.resolve({ mode: 'private', callsEnabled: false });
  assert.deepEqual(await first, await second);
  result = deferred();
  const stopped = admissionPolicy(env);
  result.resolve({ mode: 'maintenance', callsEnabled: false });
  assert.equal((await stopped).mode, 'maintenance');
  result = deferred();
  const failed = admissionPolicy(env);
  result.reject(new Error('offline'));
  await assert.rejects(failed, /offline/);
  assert.equal(reads, 3);
});
