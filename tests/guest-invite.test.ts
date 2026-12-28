import assert from 'node:assert/strict';
import test from 'node:test';
import * as shared from '../packages/shared/src/index';
import { flush, loadRuntime } from './helpers/runtime';
import { checkSequences } from './helpers/sequences';

const code = 'ABC234DEFG';
const left: shared.ExtensionStatus = {
  version: '1.7.3',
  link: 'off',
  code: null,
  name: null,
  notice: null,
};

class Element extends EventTarget {
  hidden = false;
  dataset: Record<string, string> = {};
  classList = { add() {} };
  firstChild = {};
  focus() {}
  setAttribute() {}
  querySelector() {
    return new Element();
  }
}

test('after Leave, only an explicit rejoin can reopen the room across missed status checks', async (t) => {
  let elements: Record<string, Element>;
  const get = (id: string) => (elements[id] ??= new Element());
  const browser = {
    __STATIC_SITE__: false,
    location: new URL('https://watchsesh.com/join#room=' + code),
    document: { getElementById: get },
  };
  for (const [key, value] of Object.entries(browser)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
  const { guestGuide } = loadRuntime<typeof import('../apps/web/src/guest-invite')>(
    new URL('../apps/web/src/guest-invite.ts', import.meta.url),
    { '@watchsesh/shared': shared, './reveal': { addReveal() {}, concealPassword() {} } },
  );

  await checkSequences(['missed', 'connected'], 6, async (trace) => {
    elements = {};
    const joins: string[] = [];
    let status: shared.ExtensionStatus | null = { ...left, code, link: 'live' };
    const guide = guestGuide({
      mobile: false,
      check: async () => {
        guide.update(status);
        return status;
      },
      join: async (room) => {
        joins.push(room);
      },
      panel: (step) => {
        get('install').dataset['panel'] = step;
      },
    });
    // An already seated viewer opens the invite, then leaves in the video tab.
    guide.refresh();
    await flush();
    assert.deepEqual(joins, [code]);
    status = left;
    guide.update(status);
    for (const event of trace) {
      status = event === 'missed' ? null : left;
      guide.update(status);
      await flush();
      assert.deepEqual(joins, [code]);
      assert.equal(get('invite-message').hidden, !status);
    }
    if (status) {
      const retry = get('invite-retry');
      assert.equal(retry.hidden, false);
      retry.dispatchEvent(new Event('submit', { cancelable: true }));
      await flush();
      assert.deepEqual(joins, [code, code]);
    }
  });
});
