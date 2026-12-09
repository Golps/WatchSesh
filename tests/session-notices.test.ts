import assert from 'node:assert/strict';
import test from 'node:test';
import { sessionNotice, type SessionPeople } from '../apps/extension/src/utils/session-notices';
const alone: SessionPeople = { code: 'ABCD2345EF', members: ['me', 'sam'], callers: [] };
test('an incoming call rings without a preference; a third participant joins with a ping', () => {
  const ringing = { ...alone, callers: ['sam'] };
  assert.equal(sessionNotice(alone, ringing, false), 'ring');
  assert.equal(sessionNotice(alone, ringing, true), 'ping');
  const third = { ...ringing, members: ['me', 'sam', 'ana'], callers: ['sam', 'ana'] };
  assert.equal(sessionNotice(ringing, third, true), 'ping');
  assert.equal(sessionNotice(ringing, third, false), 'ping');
  assert.equal(sessionNotice(third, ringing, true), 'ping');
});
test('initial state, a new session, reordered people and playback changes make no member sound', () => {
  assert.equal(sessionNotice(null, alone, false), null);
  assert.equal(sessionNotice(alone, null, false), null);
  assert.equal(sessionNotice(alone, { ...alone, code: 'DIFFERENT' }, false), null);
  assert.equal(sessionNotice(alone, { ...alone, members: ['sam', 'me'] }, false), null);
  assert.equal(sessionNotice(alone, alone, false), null);
});
test('room and call departures ping once, including when both happen in the same snapshot', () => {
  const active = { ...alone, callers: ['sam'] };
  assert.equal(sessionNotice(active, alone, true), 'ping');
  assert.equal(sessionNotice(active, { ...alone, members: ['me'] }, true), 'ping');
  assert.equal(sessionNotice(alone, { ...alone, members: ['me'] }, false), 'ping');
});
