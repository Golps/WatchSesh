import assert from 'node:assert/strict';
import { test } from 'node:test';
import { matchesPassword, protectSession } from '../apps/server/src/session-password';
import { readRequest } from '../packages/shared/src/wire';

test('password verifier is salted, matches exact passwords, and never stores plaintext', async () => {
  const password = 'Movie Night 🐧';
  const first = await protectSession(password);
  const second = await protectSession(password);
  assert.notEqual(first.hash, second.hash);
  assert.notEqual(first.salt, second.salt);
  assert.equal(JSON.stringify(first).includes(password), false);
  assert.equal(await matchesPassword(password, first), true);
  assert.equal(await matchesPassword('movie night 🐧', first), false);
  assert.equal(await matchesPassword(password + ' ', first), false);
});

test('password inputs are bounded and profile colors accept only solid hex', () => {
  for (const password of ['', 'abc', 'x'.repeat(129)]) {
    assert.equal(
      readRequest(JSON.stringify({ id: 1, op: 'password', args: { password } })).ok,
      false,
    );
  }
  for (const color of ['#0088FF', '#173624']) {
    const parsed = readRequest(
      JSON.stringify({
        id: 1,
        op: 'profile',
        args: { name: 'Sam', avatar: null, avatarColor: color },
      }),
    );
    assert.equal(parsed.ok, true);
    if (parsed.ok && parsed.request.op === 'profile')
      assert.equal(parsed.request.args.avatarColor, color.toLowerCase());
  }
  for (const color of ['red', '#fff', '#ffffff00', 'url(https://example.com)', '#12zz45']) {
    assert.equal(
      readRequest(
        JSON.stringify({
          id: 1,
          op: 'profile',
          args: { name: 'Sam', avatar: null, avatarColor: color },
        }),
      ).ok,
      false,
    );
  }
});
