import assert from 'node:assert/strict';
import test from 'node:test';
import { createYouTubePageAction } from '../apps/extension/src/overlay/youtube-page-action';
import type { PageActionState } from '../apps/extension/src/overlay/player-overlay';

class Node extends EventTarget {
  parentElement: Node | null = null;
  children: Node[] = [];
  attributes = new Map<string, string>();
  dataset: Record<string, string> = {};
  type = '';
  id = '';
  innerHTML = '';
  append(node: Node) {
    node.remove();
    this.children.push(node);
    node.parentElement = this;
  }
  remove() {
    if (this.parentElement)
      this.parentElement.children = this.parentElement.children.filter((n) => n !== this);
    this.parentElement = null;
  }
  setAttribute(name: string, value: string) {
    this.attributes.set(name, value);
  }
  get isConnected() {
    return this.parentElement !== null;
  }
}

test('minimized chat retains a labeled page action through player fades and repairs replaced metadata', () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: { createElement: () => new Node() },
  });
  let owner: Node | null = new Node();
  const page = createYouTubePageAction(() => owner as unknown as Element);
  let opened = 0;
  const state: PageActionState = {
    ready: true,
    open: () => opened++,
  };
  try {
    assert.equal(page.render({ kind: 'start' }, state), true);
    assert.equal(owner.children.length, 1);
    const start = owner.children[0]!;
    assert.equal(start.attributes.get('aria-label'), 'Watch together');
    start.dispatchEvent(new Event('click'));
    assert.equal(opened, 1, 'native start requests setup in the existing frame');
    page.render({ kind: 'start' }, state);
    assert.equal(owner.children[0], start, 'rendering again never replaces the native action');
    opened = 0;
    page.render({ kind: 'launcher', unread: 2 }, state);
    const button = owner.children[0]!;
    assert.equal(button, start, 'start and reopen share one native flow position');
    assert.equal(button.attributes.get('aria-label'), 'Open chat, 2 new messages');
    assert.equal(button.attributes.has('title'), false);
    button.dispatchEvent(new Event('click'));
    assert.equal(opened, 1);
    page.render({ kind: 'launcher' }, state);
    assert.equal(button.parentElement, owner, 'native fade never removes the page action');
    owner = new Node();
    page.render({ kind: 'launcher' }, state);
    assert.equal(button.parentElement, owner);
    page.render({ kind: 'hidden' }, state);
    assert.equal(button.parentElement, null, 'native modal removes both entry points');
    page.render({ kind: 'launcher' }, state);
    assert.equal(owner.children.length, 1);
    page.render({ kind: 'panel', closing: false }, state);
    assert.equal(owner.children.length, 0);
    page.render({ kind: 'launcher' }, { ...state, ready: false });
    assert.equal(owner.children.length, 0);
  } finally {
    page.dispose();
    if (original) Object.defineProperty(globalThis, 'document', original);
    else Reflect.deleteProperty(globalThis, 'document');
  }
});
