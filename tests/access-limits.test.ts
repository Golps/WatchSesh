import assert from 'node:assert/strict';
import test from 'node:test';
import type { AccessEnv } from '../apps/server/src/service-access';
import type { ServicePolicy } from '../packages/shared/src/index';
import { deferred, loadRuntime } from './helpers/runtime';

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
