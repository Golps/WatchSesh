import assert from 'node:assert/strict';
import test from 'node:test';
import {
  fullRoomNotice,
  sessionNotice,
  type SessionPeople,
} from '../apps/extension/src/utils/session-notices';

test('full rooms offer chat on sites with a web lobby only', () => {
  assert.doesNotMatch(fullRoomNotice('https://watchsesh.com', 10), /chat/);
  assert.match(fullRoomNotice('https://host.example', 4), /All 4 spots are taken.*website chat/);
});

const group: SessionPeople = { code: 'ABCD2345EF', members: ['me', 'sam'] };
test('a call starting or ending in older extensions makes no sound', () => {
  const calling = { ...group, callers: ['sam'] };
  assert.equal(sessionNotice(group, calling), null);
  assert.equal(sessionNotice(calling, group), null);
});

test('initial state, a new session, reordered people and playback changes make no member sound', () => {
  assert.equal(sessionNotice(null, group), null);
  assert.equal(sessionNotice(group, null), null);
  assert.equal(sessionNotice(group, { ...group, code: 'DIFFERENT' }), null);
  assert.equal(sessionNotice(group, { ...group, members: ['sam', 'me'] }), null);
  assert.equal(sessionNotice(group, group), null);
});

test('actual joins and departures still ping once', () => {
  const third = { ...group, members: ['me', 'sam', 'ana'], callers: ['ana'] };
  assert.equal(sessionNotice(group, third), 'ping');
  assert.equal(sessionNotice(third, group), 'ping');
});
