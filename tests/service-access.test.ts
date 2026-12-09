import assert from 'node:assert/strict';
import test from 'node:test';
import * as shared from '../packages/shared/src/index';
import { callAllowance } from '../apps/server/src/call-usage';
import { loadRuntime } from './helpers/runtime';

const { requestPass } = loadRuntime<{ requestPass(request: Request): string | null }>(
  new URL('../apps/server/src/access-http.ts', import.meta.url),
  { '@watchsesh/shared': shared, './service-access': {} },
);
const pass = 'wsb_' + 'a'.repeat(43);

test('private access policy does not reduce or configure the existing allowance', () => {
  assert.deepEqual(shared.PRIVATE_POLICY, { mode: 'private', callsEnabled: true });
  assert.equal(
    shared.servicePolicySchema.safeParse({ ...shared.PRIVATE_POLICY, videoGB: 10 }).success,
    false,
  );
  const now = Date.now();
  assert.equal(callAllowance({ at: now, bytes: 100_000_000_000 }, [], now), 'video');
});

test('tester credentials use opaque header/protocol values, never URLs', () => {
  assert.equal(requestPass(new Request('https://watchsesh.test/?pass=' + pass)), null);
  assert.equal(
    requestPass(
      new Request('https://watchsesh.test/', { headers: { [shared.ACCESS_HEADER]: pass } }),
    ),
    pass,
  );
  assert.equal(
    requestPass(
      new Request('https://watchsesh.test/', {
        headers: { 'Sec-WebSocket-Protocol': shared.accessProtocols(pass).join(',') },
      }),
    ),
    pass,
  );
  assert.deepEqual(shared.accessProtocols('invalid pass'), []);
});

test('secure cookies and explicit invalid credentials cannot fall back to another identity', () => {
  const url = 'https://watchsesh.test/';
  assert.equal(
    requestPass(new Request(url, { headers: { Cookie: `watchsesh-access=${pass}` } })),
    null,
  );
  assert.equal(
    requestPass(new Request(url, { headers: { Cookie: `__Host-watchsesh-access=${pass}` } })),
    pass,
  );
  assert.equal(
    requestPass(
      new Request(url, {
        headers: { Cookie: `__Host-watchsesh-access=${pass}`, [shared.ACCESS_HEADER]: 'not valid' },
      }),
    ),
    null,
  );
});

test('service control bounds tester lifetime and refuses unknown policy fields', () => {
  assert.equal(
    shared.serviceAdminSchema.safeParse({ do: 'issue', label: 'Tester', days: 91 }).success,
    false,
  );
  assert.equal(
    shared.serviceAdminSchema.safeParse({ do: 'issue', label: 'Tester', days: 1 }).success,
    true,
  );
  assert.equal(
    shared.servicePolicySchema.safeParse({ mode: 'unknown', callsEnabled: true }).success,
    false,
  );
});

test('owner-named tester codes are short, case-insensitive and separate from issued passes', () => {
  for (const code of ['Team', 'Lab-2026', 'a1b2c3'])
    assert.equal(shared.testerPassSchema.safeParse(code).success, true, code);
  for (const code of ['abc', 'has space', '-dash', 'dash-', 'wsb_short', 'x'.repeat(33)])
    assert.equal(shared.testerPassSchema.safeParse(code).success, false, code);
  assert.equal(shared.testerPassKey('Lab-2026'), shared.testerPassKey('lab-2026'));
  assert.equal(shared.testerPassKey(pass), pass);
  assert.notEqual(shared.testerPassKey('LAB'), 'LAB');
  assert.deepEqual(shared.accessProtocols('Lab-2026'), [shared.ACCESS_PROTOCOL + 'Lab-2026']);
});
