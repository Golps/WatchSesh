import assert from 'node:assert/strict';
import test from 'node:test';
import { isPauseGesture } from '../apps/extension/src/player/seek-gesture';

const bar = '.watch-video--bottom-controls-container';
const pause = `${bar} button[data-uia="control-play-pause-pause"]`;

// Descendant clicks (e.g. an SVG path) resolve through the same closest()
// selectors as the Netflix fixture. A second player has a distinct root.
function player(selector: string) {
  const root = {} as Element;
  return (...matches: string[]) => {
    const node = {
      closest(query: string): Element | null {
        if (query === selector) return root;
        return query.split(',').some((part) => matches.includes(part)) ? node : null;
      },
    } as Element;
    return node;
  };
}

const click = { type: 'click', button: 0, isTrusted: true } as MouseEvent;
const key = { type: 'keydown', key: 'MediaPause', isTrusted: true } as KeyboardEvent;

test('only the active Netflix Pause button can cancel a start', () => {
  const netflix = player('.watch-video');
  const video = netflix('video');
  const control = netflix(pause);
  assert.ok(isPauseGesture('netflix', control, video, click));
  const other = player('.watch-video');
  assert.ok(!isPauseGesture('netflix', other(pause), video, click));
  for (const target of [
    netflix(),
    netflix(`${bar} button[data-uia="control-play-pause-play"]`),
    netflix(`${bar} button[data-uia="control-back10"]`),
    netflix('button[data-uia="control-play-pause-pause"]'),
    netflix(pause, ':disabled'),
    netflix(pause, '[aria-disabled="true"]'),
  ])
    assert.ok(!isPauseGesture('netflix', target, video, click));
  for (const event of [
    { ...click, type: 'pointerdown' },
    { ...click, button: 2 },
    { ...click, ctrlKey: true },
    { ...click, isTrusted: false },
    { ...click, defaultPrevented: true },
  ])
    assert.ok(!isPauseGesture('netflix', control, video, event));
  const youtube = player('#movie_player');
  assert.ok(!isPauseGesture('youtube', youtube(pause), youtube('video'), click));
});

test('dedicated Pause stays scoped to the active player and never guesses a toggle', () => {
  const youtube = player('#movie_player');
  const video = youtube('video');
  assert.ok(isPauseGesture('youtube', youtube(), video, key));
  assert.ok(isPauseGesture('youtube', video, video, key));
  const excluded = ['input', 'textarea', '[contenteditable]', '[role="textbox"]', 'video', 'audio'];
  for (const target of excluded) {
    assert.ok(!isPauseGesture('youtube', youtube(target), video, key));
  }
  assert.ok(!isPauseGesture('youtube', { closest: () => null }, video, key));
  for (const name of ['MediaPlayPause', 'MediaPlay', 'Pause', ' ', 'k', 'ArrowLeft'])
    assert.ok(!isPauseGesture('youtube', youtube(), video, { ...key, key: name }));
  for (const event of [
    { ...key, type: 'keyup' },
    { ...key, repeat: true },
    { ...key, isComposing: true },
    { ...key, altKey: true },
    { ...key, metaKey: true },
    { ...key, shiftKey: true },
    { ...key, isTrusted: false },
  ])
    assert.ok(!isPauseGesture('youtube', youtube(), video, event));
});
