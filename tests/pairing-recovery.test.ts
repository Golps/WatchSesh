import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as policy from '../apps/extension/src/storage/host-policy';
import type { Sesh } from '../apps/extension/src/sesh/sesh';
import { deferred, flush, loadRuntime } from './helpers/runtime';

const first = 'https://first.example';
const next = 'https://next.example';
const popup = 'chrome-extension://fixture/popup.html';
const firstPattern = policy.hostPattern(new URL(first));
const descriptor = {
  app: 'WatchSesh',
  protocol: 1,
  edition: 'community',
  admission: 'invite-only',
  guestAccess: 'room-code',
  calls: false,
};

type PairHandler = (message: {
  data: { url: string; tabId: number };
  sender: { id: string; url: string; frameId: number };
}) => Promise<void>;
type UpdateHost = (previous: policy.PairedHost | null) => policy.PairedHost | null;

function fixture(pendingAdmission?: Promise<void>) {
  let selected: policy.PairedHost | null = { origin: first, calls: true };
  let matches: string[] = [];
  let reloads = 0;
  let pair!: PairHandler;
  let removed!: () => Promise<void>;
  let firstAllowed = true;
  let nextAllowed = true;
  let pauseLookup = false;
  const oldPermission = deferred<boolean>();
  const discovery = deferred<Response>();
  const started = deferred<void>();

  const pairingFile = new URL('../apps/extension/src/storage/pairing.ts', import.meta.url);
  const { configurePairing } = loadRuntime<typeof import('../apps/extension/src/storage/pairing')>(
    pairingFile,
    {
      '@watchsesh/shared': {
        readBeforeJoin: () => {
          started.resolve();
          return discovery.promise;
        },
      },
      'wxt/browser': {
        browser: {
          runtime: {
            id: 'fixture',
            getURL: () => popup,
            reload: () => reloads++,
          },
          permissions: {
            async contains({ origins }: { origins: string[] }) {
              if (origins.includes(firstPattern)) {
                return pauseLookup ? oldPermission.promise : firstAllowed;
              }
              return nextAllowed;
            },
            remove: async () => true,
            onRemoved: {
              addListener(fn: typeof removed) {
                removed = fn;
              },
            },
          },
          scripting: {
            getRegisteredContentScripts: async () => (matches.length ? [{ matches }] : []),
            unregisterContentScripts: async () => {
              matches = [];
            },
            registerContentScripts: async ([script]: { matches: string[] }[]) => {
              assert.deepEqual(matches, []);
              matches = script!.matches;
            },
          },
          tabs: {
            get: async () => null,
            create: async () => undefined,
          },
        },
      },
      './host-policy': policy,
      './host': {
        pairingItem: {
          getValue: async () => selected,
          removeValue: async () => {
            selected = null;
          },
        },
        changeHost: async (update: UpdateHost) => {
          selected = update(selected);
        },
      },
      '../messaging': {
        onMessage(name: string, fn: PairHandler) {
          assert.equal(name, 'host:pair');
          pair = fn;
        },
      },
    },
  );
  configurePairing({
    async whenIdleForPairing(work: () => Promise<void>) {
      if (pendingAdmission) await pendingAdmission;
      await work();
    },
  } as Sesh);
  return {
    selected: () => selected,
    bridge: () => matches,
    reloads: () => reloads,
    pair: () =>
      pair({
        data: { url: next, tabId: 7 },
        sender: { id: 'fixture', url: popup, frameId: 0 },
      }),
    finishDiscovery: () => discovery.resolve(Response.json(descriptor)),
    discoveryStarted: started.promise,
    revoke(delay = false) {
      firstAllowed = false;
      pauseLookup = delay;
      return removed();
    },
    revokeNext() {
      nextAllowed = false;
      return removed();
    },
    finishPermissionCheck: () => oldPermission.resolve(false),
  };
}

test('revoking the former host during discovery cannot erase the new pairing', async () => {
  const setup = fixture();
  await flush();
  assert.deepEqual(setup.bridge(), ['https://first.example/*']);

  const pairing = setup.pair();
  await setup.discoveryStarted;
  const revocation = setup.revoke(true);
  await flush();

  setup.finishDiscovery();
  await pairing;
  assert.equal(setup.selected()?.origin, next);

  setup.finishPermissionCheck();
  await revocation;
  assert.equal(setup.selected()?.origin, next);
  assert.deepEqual(setup.bridge(), ['https://next.example/*']);
  assert.equal(setup.reloads(), 0);
});

test('revoking the selected host clears its bridge and reloads the extension', async () => {
  const setup = fixture();
  await flush();
  await setup.revoke();
  assert.equal(setup.selected(), null);
  assert.deepEqual(setup.bridge(), []);
  assert.equal(setup.reloads(), 1);
});

test('revoking the new host during discovery leaves the former host paired', async () => {
  const setup = fixture();
  const pairing = assert.rejects(setup.pair(), /Allow access to this host/);
  await setup.discoveryStarted;

  const revocation = setup.revokeNext();
  setup.finishDiscovery();
  await pairing;
  await revocation;

  assert.equal(setup.selected()?.origin, first);
  assert.deepEqual(setup.bridge(), ['https://first.example/*']);
  assert.equal(setup.reloads(), 0);
});

test('revocation clears an active host while another pairing waits on admission', async () => {
  const admission = deferred<void>();
  const setup = fixture(admission.promise);
  const pairing = assert.rejects(setup.pair(), /Leave the current sesh/);
  await flush();

  await setup.revoke();
  assert.equal(setup.selected(), null);
  assert.deepEqual(setup.bridge(), []);
  assert.equal(setup.reloads(), 1);

  admission.reject(new Error('Leave the current sesh.'));
  await pairing;
});
