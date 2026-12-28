import assert from 'node:assert/strict';
import test from 'node:test';
import { html5ControlSlot } from '../apps/extension/src/overlay/html5-overlay';
import { PLAYERS } from '../apps/extension/src/player/players';

function button(laidOut: boolean) {
  return {
    classList: Object.assign(['native-button'], { contains: () => false }),
    getClientRects: () => (laidOut ? [{}] : []),
  };
}

for (const spec of Object.values(PLAYERS)) {
  test(`${spec.id}: the active control can follow a hidden control with the same selector`, (t) => {
    const retired = button(false);
    const active = button(true);
    const selector = spec.references[0];
    const root = {
      getClientRects: () => [{}],
      querySelector: (name: string) => (name === selector ? retired : null),
      querySelectorAll: (name: string) => (name === selector ? [retired, active] : []),
    };
    const saved = Object.getOwnPropertyDescriptor(globalThis, 'document');
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: { querySelectorAll: () => [root] },
    });
    t.after(() => {
      if (saved) Object.defineProperty(globalThis, 'document', saved);
      else Reflect.deleteProperty(globalThis, 'document');
    });
    assert.equal(html5ControlSlot(spec)?.reference, active);
  });
}
