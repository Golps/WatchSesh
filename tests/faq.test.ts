import assert from 'node:assert/strict';
import { test } from 'node:test';
import { initFaq } from '../apps/web/src/faq';

function fixture(reduced = false) {
  const listeners = new Map<string, () => void>();
  const items = Array.from({ length: 3 }, () => {
    const attributes = new Map<string, string>();
    let click: (event: { preventDefault(): void }) => void;
    const summary = {
      setAttribute: (key: string, value: string) => attributes.set(key, value),
      getBoundingClientRect: () => ({ height: 68 }),
      addEventListener: (_: string, callback: typeof click) => {
        click = callback;
      },
    };
    const answer = { id: '', inert: false };
    const animations: Array<{ cancelled: boolean; onfinish?: () => void; cancel(): void }> = [];
    const item = {
      open: false,
      dataset: {} as Record<string, string>,
      style: { overflow: '' },
      renderedHeight: null as number | null,
      querySelector: (selector: string) => (selector === 'summary' ? summary : answer),
      getBoundingClientRect: () => ({ height: item.renderedHeight ?? (item.open ? 180 : 70) }),
      animate: () => {
        const animation = {
          cancelled: false,
          onfinish: undefined as (() => void) | undefined,
          cancel() {
            this.cancelled = true;
            item.renderedHeight = null;
          },
        };
        animations.push(animation);
        return animation;
      },
    };
    return { item, answer, attributes, animations, click: () => click({ preventDefault() {} }) };
  });
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const previousMatch = Object.getOwnPropertyDescriptor(globalThis, 'matchMedia');
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      addEventListener: (event: string, callback: () => void) => listeners.set(event, callback),
    },
  });
  Object.defineProperty(globalThis, 'matchMedia', {
    configurable: true,
    value: () => ({
      matches: reduced,
      addEventListener: (event: string, callback: () => void) => listeners.set(event, callback),
    }),
  });
  initFaq({ querySelectorAll: () => items.map(({ item }) => item) } as unknown as HTMLElement);
  return {
    items,
    listeners,
    restore: () => {
      if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
      else Reflect.deleteProperty(globalThis, 'window');
      if (previousMatch) Object.defineProperty(globalThis, 'matchMedia', previousMatch);
      else Reflect.deleteProperty(globalThis, 'matchMedia');
    },
  };
}

test('FAQ switches answers, animating the previous one closed before removing it', () => {
  const f = fixture();
  try {
    const [a, b] = f.items;
    a!.click();
    a!.animations.at(-1)!.onfinish!();
    b!.click();
    assert.equal(a!.item.open, true, 'closing content remains mounted during motion');
    assert.equal(a!.attributes.get('aria-expanded'), 'false');
    assert.equal(a!.answer.inert, true);
    a!.animations.at(-1)!.onfinish!();
    b!.animations.at(-1)!.onfinish!();
    assert.deepEqual(
      f.items.map(({ item }) => item.open),
      [false, true, false],
    );
  } finally {
    f.restore();
  }
});

test('FAQ reverses an unfinished animation without a stale close winning', () => {
  const f = fixture();
  try {
    const a = f.items[0]!;
    a.click();
    const first = a.animations[0]!;
    a.item.renderedHeight = 120;
    a.click();
    const closing = a.animations[1]!;
    a.item.renderedHeight = 100;
    a.click();
    a.animations.at(-1)!.onfinish!();
    assert.equal(first.cancelled, true);
    assert.equal(closing.cancelled, true);
    assert.equal(a.item.open, true);
    assert.equal(a.attributes.get('aria-expanded'), 'true');
  } finally {
    f.restore();
  }
});

test('FAQ respects reduced motion while retaining exclusive open behavior', () => {
  const f = fixture(true);
  try {
    f.items[0]!.click();
    f.items[1]!.click();
    assert.deepEqual(
      f.items.map(({ item }) => item.open),
      [false, true, false],
    );
    assert.equal(
      f.items.reduce((sum, x) => sum + x.animations.length, 0),
      0,
    );
    f.items[1]!.click();
    assert.equal(f.items[1]!.item.open, false);
  } finally {
    f.restore();
  }
});

test('FAQ settles interrupted motion on viewport changes', () => {
  const f = fixture();
  try {
    f.items[0]!.click();
    f.items[1]!.click();
    f.listeners.get('resize')!();
    assert.deepEqual(
      f.items.map(({ item }) => item.open),
      [false, true, false],
    );
    assert.ok(f.items.every(({ item }) => item.style.overflow === ''));
  } finally {
    f.restore();
  }
});
