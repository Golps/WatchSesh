import assert from 'node:assert/strict';
import test from 'node:test';
import * as shared from '../packages/shared/src/index';
import { loadRuntime } from './helpers/runtime';
import type { AccessEnv } from '../apps/server/src/service-access';

const issuedPass = 'wsb_' + 'a'.repeat(43);

function endpoint() {
  let attempts = 0;
  let evaluations = 0;
  const env = {
    CONNECTION_LIMITER: { limit: async () => ({ success: ++attempts <= 20 }) },
  } as unknown as AccessEnv;
  const { accessEndpoint } = loadRuntime<{
    accessEndpoint(request: Request, env: AccessEnv): Promise<Response>;
  }>(new URL('../apps/server/src/access-http.ts', import.meta.url), {
    '@watchsesh/shared': shared,
    './service-access': {
      testerHash: async (pass: string) => pass,
      accessControl: () => ({
        policy: async () => shared.PRIVATE_POLICY,
        authorize: async (hash: string | null) => {
          evaluations++;
          const allowed = hash === 'Good-Code-1' || hash === issuedPass;
          return { policy: shared.PRIVATE_POLICY, allowed, testerId: allowed ? 'tester' : null };
        },
      }),
    },
  });
  const check = (pass: string, method = 'GET', cookie = false) =>
    accessEndpoint(
      new Request('https://watchsesh.test/api/access', {
        method,
        headers: cookie
          ? { Cookie: '__Host-watchsesh-access=' + pass }
          : { [shared.ACCESS_HEADER]: pass, 'Content-Type': 'application/json' },
        ...(method === 'POST' ? { body: JSON.stringify({ pass }) } : {}),
      }),
      env,
    );
  return { check, attempts: () => attempts, evaluations: () => evaluations };
}

test('issued-pass status checks do not consume the short-code guessing budget', async () => {
  const { check, attempts } = endpoint();
  for (let i = 0; i < 30; i++) assert.equal((await check(issuedPass)).status, 200);
  assert.equal(attempts(), 0);
});

test('short-code lockout happens before evaluation, including correct guesses and cookies', async () => {
  const { check, evaluations } = endpoint();
  for (let i = 0; i < 20; i++) assert.equal((await check('Wrong-Code-1')).status, 200);
  assert.equal(evaluations(), 20);
  for (const cookie of [false, true]) {
    const denied = await check('Good-Code-1', 'GET', cookie);
    assert.equal(denied.status, 429);
    assert.equal(denied.headers.get('Retry-After'), '60');
  }
  assert.equal((await check(issuedPass, 'POST')).status, 429);
  assert.equal(evaluations(), 20, 'Over-limit submissions must not evaluate credentials');
  const allowed = await check(issuedPass);
  assert.equal(allowed.status, 200);
  assert.equal((await allowed.json()).allowed, true);
});

test('an approved issued-pass GET renews the secure download cookie', async () => {
  const { check } = endpoint();
  const response = await check(issuedPass);
  assert.equal(response.status, 200);
  const cookie = response.headers.get('Set-Cookie');
  assert.ok(cookie?.includes('__Host-watchsesh-access='));
  assert.ok(cookie?.includes('HttpOnly; SameSite=Strict; Max-Age=2592000; Secure'));
});
