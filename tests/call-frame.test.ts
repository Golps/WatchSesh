import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

// Run the production trust boundary with only the extension URL helper mocked.
const source = ts.transpileModule(
  readFileSync(new URL('../apps/extension/src/call/frame-messages.ts', import.meta.url), 'utf8'),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
).outputText;
const api: Record<string, (...args: any[]) => any> = {};
vm.runInNewContext(source, {
  exports: api,
  require: () => ({ browser: { runtime: { getURL: (path: string) => path } } }),
});

test('restoring a call never sends a device choice to the frame', () => {
  assert.equal(api.callFrameUrl!(), '/call.html');
  assert.equal(api.callFrameUrl!('voice'), '/call.html#voice');
  assert.equal(api.callFrameUrl!('video'), '/call.html#video');
  assert.equal(api.callFrameUrl!(), '/call.html');
});

test('call state messages reject the wrong frame and malformed values', () => {
  const contentWindow = {};
  const frame = { contentWindow };
  const event = {
    source: contentWindow,
    data: { source: 'watchsesh-call', type: 'profile', memberId: 'sam' },
  };
  assert.equal(api.readCallFrameMessage!(event, frame)?.memberId, 'sam');
  assert.equal(api.readCallFrameMessage!({ ...event, source: {} }, frame), null);
  assert.equal(
    api.readCallFrameMessage!({ ...event, data: { ...event.data, memberId: '' } }, frame),
    null,
  );
  assert.equal(
    api.readCallFrameMessage!(
      { ...event, data: { source: 'watchsesh-call', type: 'size', height: NaN } },
      frame,
    ),
    null,
  );
});

test('only a fresh join can enable devices, even when just the call frame reloads', () => {
  for (const mode of ['voice', 'video']) {
    const url = new URL(api.callFrameUrl!(mode), 'https://extension.test');
    const frame = {
      frameElement: {},
      location: url,
      history: { replaceState: () => (url.hash = '') },
    };
    const start = api.takeCallStart!(frame);
    assert.equal(start.withVideo, mode === 'video');
    assert.equal(start.startMuted, false);
    const reload = api.takeCallStart!(frame);
    assert.equal(reload.startMuted, true);
    assert.equal(reload.withVideo, false);
    assert.equal(api.callFrameUrl!(), '/call.html');
  }
  const standalone = { frameElement: null, location: { hash: '#video' } };
  assert.equal(api.readCallStart!(standalone).startMuted, true);
});
