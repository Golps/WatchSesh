import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ERROR_AREAS,
  ERROR_CODES,
  ERRORS,
  toUserError,
  WatchSeshError,
} from '../packages/shared/src/errors';

test('every error code is an area letter and two digits, with a short message', () => {
  for (const code of ERROR_CODES) {
    assert.match(code, /^[A-Z]\d{2}$/);
    assert.ok(code.charAt(0) in ERROR_AREAS, `${code} has no area`);
    assert.ok(ERRORS[code].message.length <= 48, `${code} message is too long`);
  }
});

test('an error shows its own code, wherever it came from', () => {
  const thrown = new WatchSeshError('J01');
  assert.deepEqual(toUserError(thrown, 'S01'), { code: 'J01', message: ERRORS.J01.message });
  // Extension messaging rebuilds errors as plain Errors carrying the same fields.
  const relayed = Object.assign(new Error(thrown.message), { code: thrown.code });
  assert.equal(toUserError(relayed, 'S01').code, 'J01');
  assert.equal(toUserError('N02', 'S01').code, 'N02');
});

test('anything without a known code falls back', () => {
  const warn = console.warn;
  console.warn = () => undefined;
  try {
    assert.equal(toUserError(new TypeError('Failed to fetch'), 'C06').code, 'C06');
    assert.equal(toUserError({ code: 'Z99' }, 'S01').code, 'S01');
    assert.equal(toUserError('Leave your current room first.', 'S01').code, 'S01');
  } finally {
    console.warn = warn;
  }
});

test('an invalidated extension context explains that the page must reload', () => {
  for (const message of [
    'Extension context invalidated.',
    'Could not establish connection. Receiving end does not exist.',
  ])
    assert.equal(toUserError(new Error(message), 'S01').code, 'E04');
  assert.equal(toUserError(new WatchSeshError('J18'), 'S01').code, 'J18');
});
