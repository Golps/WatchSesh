import assert from 'node:assert/strict';
import test from 'node:test';
import { reactions } from '../apps/web/src/demo/cams';

function fixture(id: 'pip' | 'bun' | 'mo' | 'dot') {
  const video = { playbackRate: 0.96, currentTime: 0, readyState: 2, seeking: false };
  const cam = reactions(id, video as HTMLVideoElement);
  return { cam, video };
}

test('the four takes reserve the laugh for the film, never buffering or a lost peer', () => {
  const starts = new Set<number>();
  for (const id of ['pip', 'bun', 'mo', 'dot'] as const) {
    const { cam, video } = fixture(id);
    video.currentTime = 5.1;
    assert.equal(cam.nextFrame(), false);
    assert.ok(video.currentTime < 4 || video.currentTime > 7);
    cam.feel('buffering', 2);
    const waiting = video.currentTime;
    assert.ok(waiting < 4);
    starts.add(waiting);
    cam.talk(1);
    assert.equal(video.currentTime, waiting);
    cam.feel('disconnect', 2);
    assert.notEqual(video.currentTime, waiting);
    assert.ok(video.currentTime < 4);
    cam.feel('relief', 1.5);
    assert.ok(video.currentTime > 5.5);
    video.currentTime = 8.1;
    cam.nextFrame();
    assert.equal(video.playbackRate, 0.96);
  }
  assert.equal(starts.size, 4);
});

test('a single film beat can trigger several cues without restarting a reaction', () => {
  const { cam, video } = fixture('bun');
  cam.feel('wow', 1.5);
  const start = video.currentTime;
  assert.ok(start > 4 && start < 4.6);
  video.currentTime += 0.2;
  cam.hop();
  cam.feel('happy', 1.2);
  cam.talk(1);
  assert.equal(video.currentTime, start + 0.2);
  cam.laugh(1);
  assert.ok(video.currentTime > start + 0.2);
});

test('only draw fresh frames, never an incomplete seek or the same paused frame', () => {
  const { cam, video } = fixture('mo');
  cam.feel('surprise', 1.4);
  video.seeking = true;
  assert.equal(cam.nextFrame(), false);
  video.seeking = false;
  video.readyState = 1;
  assert.equal(cam.nextFrame(), false);
  video.readyState = 2;
  assert.equal(cam.nextFrame(), true);
  assert.equal(cam.nextFrame(), false);
  video.currentTime += 1 / 24;
  assert.equal(cam.nextFrame(), true);
});
