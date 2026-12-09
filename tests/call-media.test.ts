import assert from 'node:assert/strict';
import test from 'node:test';
import { trackAttachments } from '../apps/extension/src/call/track-attachment';

test('unchanged camera retains its attachment through unrelated call updates', async (t) => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'MediaStream');
  class Stream {
    constructor(readonly tracks: unknown[]) {}
  }
  Object.defineProperty(globalThis, 'MediaStream', { value: Stream, configurable: true });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'MediaStream', original);
    else Reflect.deleteProperty(globalThis, 'MediaStream');
  });
  const attachment = trackAttachments();
  const camera = {} as MediaStreamTrack;
  const remoteCamera = {} as MediaStreamTrack;
  let plays = 0;
  const element = {
    srcObject: null,
    play: async () => {
      plays++;
    },
  } as unknown as HTMLVideoElement;
  const first = attachment(camera);
  const cleanup = first(element);
  const stream = element.srcObject;
  assert.equal(attachment(camera), first);
  assert.equal(element.srcObject, stream);
  assert.equal(plays, 1, 'a mute or room snapshot must not restart playback');
  const replace = attachment(remoteCamera)(element);
  cleanup();
  assert.notEqual(element.srcObject, null, 'stale cleanup cannot detach a newer camera');
  replace();
  assert.equal(element.srcObject, null);
});
