import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WatchSeshError } from '../packages/shared/src/index';
import * as policy from '../apps/extension/src/storage/host-policy';
import { loadRuntime } from './helpers/runtime';

const a = 'https://first.example';
const b = 'https://other.example:444';
const descriptor = {
  app: 'WatchSesh',
  protocol: 1,
  edition: 'community',
  admission: 'invite-only',
  guestAccess: 'room-code',
  calls: false,
};
const hostFile = new URL('../apps/extension/src/storage/host.ts', import.meta.url);

test('pairing accepts only secure WatchSesh entry pages, with explicit development loopback', () => {
  assert.equal(policy.pairingUrl(a + '/join#room=ABC234DEFG')?.hash, '#room=ABC234DEFG');
  assert.equal(policy.pairingUrl(b + '/install/')?.origin, b);
  // A full stop or quotes from the message it was pasted from.
  assert.equal(policy.pairingUrl(a + '/join#room=ABC234DEFG.')?.hash, '#room=ABC234DEFG');
  assert.equal(policy.pairingUrl(`“${a}/join#room=ABC234DEFG”`)?.origin, a);
  for (const address of [
    'javascript:alert(1)',
    'file:///',
    'https://user:pw@other.example/',
    'https://other.example/random',
    'http://localhost',
    'http://other.example',
  ]) {
    assert.equal(policy.pairingUrl(address), null);
  }
  assert.equal(policy.pairingUrl('http://localhost:8787', true)?.port, '8787');
  assert.equal(policy.pairingUrl('http://other.example', true), null);
  assert.equal(policy.hostPattern(new URL(b)), 'https://other.example/*');
  assert.notEqual(
    policy.scopedKey('local:sesh', b),
    policy.scopedKey('local:sesh', 'https://other.example'),
  );
});

test('a host must advertise the supported protocol and admission contract', () => {
  assert.deepEqual(policy.communityHost(descriptor, b), { origin: b, calls: false });
  for (const wrong of [
    null,
    [],
    {},
    { ...descriptor, protocol: 2 },
    { ...descriptor, edition: 'hosted' },
    { ...descriptor, admission: 'public' },
    { ...descriptor, guestAccess: undefined },
    { ...descriptor, calls: 'off' },
  ]) {
    assert.equal(policy.communityHost(wrong, b), null);
  }
});

function storage() {
  const entries = new Map<string, unknown>();
  return {
    entries,
    defineItem<T>(key: string, { fallback }: { fallback: T }) {
      return {
        getValue: async () => (entries.get(key) as T) ?? fallback,
        setValue: async (value: T) => {
          entries.set(key, value);
        },
        removeValue: async () => {
          entries.delete(key);
        },
        watch: () => () => {},
      };
    },
  };
}

test('credentials and room state are bound to the host where their context started', async () => {
  const store = storage();
  const mocks = {
    'wxt/browser': { browser: { permissions: { contains: async () => true } } },
    'wxt/utils/storage': { storage: store },
    '@watchsesh/shared': { WatchSeshError },
    './host-policy': policy,
  };
  const boot = (site = '') =>
    loadRuntime<typeof import('../apps/extension/src/storage/host')>(hostFile, mocks, site);
  const guest = boot();
  const token = 'local:room-membership';
  const empty = guest.hostItem<string | null>(token, { fallback: null });
  assert.equal(await empty.getValue(), null);
  await assert.rejects(empty.setValue('discarded'));
  assert.throws(() => guest.hostOrigin());
  await guest.pairingItem.setValue({ origin: a, calls: true });
  const first = boot();
  const firstPass = first.hostItem<string | null>(token, { fallback: null });
  await firstPass.setValue('first-member');
  assert.equal(first.hostOrigin(), a);
  await first.pairingItem.setValue({ origin: b, calls: false });
  const second = boot();
  const secondPass = second.hostItem<string | null>(token, { fallback: null });
  assert.equal(await secondPass.getValue(), null);
  assert.equal(second.hostOrigin(), b);
  assert.equal(second.hostCalls(), false);
  // A late write from the first server still lands only under its own key.
  await secondPass.setValue('second-member');
  await firstPass.setValue('late-update');
  assert.equal(await secondPass.getValue(), 'second-member');
  assert.equal(await firstPass.getValue(), 'late-update');
  assert.equal(store.entries.has(token), false);
  // The current hosted build continues to use existing room membership after upgrade.
  const hosted = boot(a);
  await hosted.hostItem<string | null>(token, { fallback: null }).setValue('hosted-member');
  assert.equal(store.entries.get(token), 'hosted-member');
  assert.equal(await firstPass.getValue(), 'late-update');

  const pending = firstPass.setValue('before-switch');
  await first.changeHost(() => ({ origin: b, calls: false }));
  await pending;
  assert.equal(await firstPass.getValue(), 'second-member');
  assert.equal(first.hostOrigin(), b);
  const revision = first.hostRevision();
  await first.refreshHostCalls(a, true);
  assert.equal(first.hostCalls(), false);
  await first.refreshHostCalls(b, true);
  assert.equal(first.hostCalls(), true);
  assert.equal(first.hostRevision(), revision);
  assert.deepEqual(await first.pairingItem.getValue(), { origin: b, calls: true });

  const revoked = loadRuntime<typeof import('../apps/extension/src/storage/host')>(
    hostFile,
    {
      ...mocks,
      'wxt/browser': { browser: { permissions: { contains: async () => false } } },
    },
    '',
  );
  assert.equal(await revoked.loadHost(), null);
  assert.equal(await revoked.hostItem<string | null>(token, { fallback: null }).getValue(), null);
});

for (const supportsGetKeys of [true, false]) {
  test(
    'upgrade clears old access passes and saved calls but keeps rooms and preferences (getKeys=' +
      supportsGetKeys +
      ')',
    async () => {
      const old = [
        'watchsesh-call-intent',
        'watchsesh-call-intent$',
        'host:https%3A%2F%2Ffirst.example:watchsesh-call-intent',
        'host:https%3A%2F%2Fother.example:watchsesh-call-intent$',
        'tester-pass',
        'tester-pass$',
        'host:https%3A%2F%2Ffirst.example:tester-pass',
        'host:https%3A%2F%2Fother.example:tester-pass$',
      ];
      const kept = [
        'watchsesh-paired-instance',
        'watchsesh-notice-sounds',
        'other-watchsesh-call-intent',
        'host:https%3A%2F%2Ffirst.example:people-volumes',
        'host:https%3A%2F%2Ffirst.example:chat-log',
        'host:https%3A%2F%2Ffirst.example:sesh',
        'sesh',
        'name',
      ];
      const values = new Map([...old, ...kept].map((key) => [key, 'fixture']));
      const local = {
        ...(supportsGetKeys && { getKeys: async () => [...values.keys()] }),
        get: async () => Object.fromEntries(values),
        remove: async (keys: string[]) => {
          for (const key of keys) values.delete(key);
        },
      };
      const host = loadRuntime<typeof import('../apps/extension/src/storage/host')>(hostFile, {
        'wxt/browser': { browser: { storage: { local } } },
        'wxt/utils/storage': { storage: storage() },
        '@watchsesh/shared': { WatchSeshError },
        './host-policy': policy,
      });
      await host.removeRetiredSettings();
      await host.removeRetiredSettings();
      assert.deepEqual([...values.keys()], kept);
    },
  );
}
