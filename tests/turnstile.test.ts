import assert from 'node:assert/strict';
import { test } from 'node:test';
import { passesTurnstile } from '../apps/server/src/turnstile';

test('Turnstile binds production tokens to the protected action and exact hostname', async () => {
  const original = globalThis.fetch;
  const env = { TURNSTILE_SITE_KEY: 'production', TURNSTILE_SECRET_KEY: 'test-secret' };
  let calls = 0;
  const valid = { success: true, hostname: 'watchsesh.com', action: 'create-room' };
  let verdict: unknown = valid;
  globalThis.fetch = async () => {
    calls++;
    return Response.json(verdict);
  };
  try {
    assert.equal(await passesTurnstile('', env), false);
    assert.equal(await passesTurnstile('x'.repeat(2049), env), false);
    assert.equal(calls, 0);
    assert.equal(await passesTurnstile('token', env), true);
    for (const bad of [
      { ...valid, success: false },
      { ...valid, success: 'true' },
      { ...valid, hostname: 'localhost' },
      { ...valid, hostname: 'watchsesh.com.attacker.test' },
      { ...valid, hostname: '' },
      { ...valid, action: 'other-form' },
      { success: true },
      null,
    ]) {
      verdict = bad;
      assert.equal(await passesTurnstile('token', env), false);
    }
    verdict = valid;
    assert.equal(await passesTurnstile('replayed', env), true);
    verdict = { success: false, 'error-codes': ['timeout-or-duplicate'] };
    assert.equal(await passesTurnstile('replayed', env), false);
    globalThis.fetch = async () => new Response('unavailable', { status: 503 });
    assert.equal(await passesTurnstile('token', env), false);
    globalThis.fetch = async () => {
      throw new Error('network');
    };
    assert.equal(await passesTurnstile('token', env), false);
  } finally {
    globalThis.fetch = original;
  }
});

test('public testing-key exception cannot enter the production hostname policy', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () =>
    Response.json({
      success: true,
      hostname: 'example.com',
      metadata: { result_with_testing_key: true },
    });
  const testing = {
    TURNSTILE_SITE_KEY: '1x00000000000000000000AA',
    TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA',
  };
  try {
    assert.equal(await passesTurnstile('token', testing), false);
    assert.equal(
      await passesTurnstile('token', { ...testing, TURNSTILE_HOSTNAMES: 'localhost,127.0.0.1' }),
      true,
    );
    assert.equal(
      await passesTurnstile('token', {
        ...testing,
        TURNSTILE_HOSTNAMES: 'localhost,watchsesh.com',
      }),
      false,
    );
    assert.equal(
      await passesTurnstile('token', {
        ...testing,
        TURNSTILE_SECRET_KEY: 'production-secret',
        TURNSTILE_HOSTNAMES: 'localhost',
      }),
      false,
    );
  } finally {
    globalThis.fetch = original;
  }
});
