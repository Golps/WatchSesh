import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AVATAR_MAX,
  avatarSchema,
  avatarIcon,
  FRAME_LIMIT,
  member,
  openRoom,
  readRequest,
  step,
  viewOf,
} from '../packages/shared/src/index';

const setup = {
  service: 'netflix',
  mediaId: '81234567',
  title: 'Test',
  pos: 10,
  playing: true,
  control: 'everyone',
} as const;
const joined = () =>
  step(
    openRoom('ABCD2345EF', setup, 0),
    { kind: 'join', id: 'a', name: 'Alex', key: 'secret-key' },
    0,
  );

test('profile updates preserve membership, playback, calls and room deadlines', () => {
  const called = step(
    joined(),
    {
      kind: 'call',
      id: 'a',
      call: { audio: { sessionId: 's', trackName: 'audio' }, video: null, muted: false },
    },
    1,
  );
  const next = step(called, { kind: 'profile', id: 'a', name: ' Sam ', avatar: 'fox' }, 2);
  assert.equal(member(next, 'a')?.name, 'Sam');
  assert.equal(member(next, 'a')?.avatar, 'fox');
  assert.equal(member(next, 'a')?.key, 'secret-key');
  assert.equal(member(next, 'a')?.joinedAt, 0);
  assert.equal(member(next, 'a')?.call, member(called, 'a')?.call);
  assert.equal(next.timeline, called.timeline);
  assert.equal(next.closesAt, called.closesAt);
  assert.equal(viewOf(next, 2, 2).members[0]?.avatar, 'fox');
  assert.equal(
    step(next, { kind: 'profile', id: 'stranger', name: 'Oops', avatar: null }, 3),
    next,
  );
});

test('reconnect preserves a profile unless an explicit avatar choice is supplied', () => {
  const profiled = step(joined(), { kind: 'profile', id: 'a', name: 'Sam', avatar: 'robot' }, 2);
  const back = step(profiled, { kind: 'join', id: 'a', name: 'Sam', key: 'new-key' }, 3);
  assert.equal(member(back, 'a')?.avatar, 'robot');
  const reset = step(back, { kind: 'join', id: 'a', name: 'Sam', key: 'new-key', avatar: null }, 4);
  assert.equal(member(reset, 'a')?.avatar, null);
});

test('avatar input only accepts built-in IDs or bounded inline JPEGs', () => {
  for (const value of [
    'fox',
    'popcorn',
    'schnauzer',
    'aussiedoodle',
    'data:image/jpeg;base64,/9j/AAAA',
  ])
    assert.equal(avatarSchema.safeParse(value).success, true);
  for (const value of [
    'https://tracker.example/photo.jpg',
    'data:image/svg+xml;base64,AAAA',
    'data:image/jpeg;base64,AAAA',
    'data:image/jpeg;base64,/9j/' + 'A'.repeat(AVATAR_MAX),
  ])
    assert.equal(avatarSchema.safeParse(value).success, false);
  const photo = 'data:image/jpeg;base64,/9j/' + 'A'.repeat(5_972);
  assert.equal(avatarSchema.safeParse(photo).success, true);
  const frame = JSON.stringify({
    id: 1,
    op: 'profile',
    args: { name: 'N'.repeat(64), avatar: photo },
  });
  assert.ok(new TextEncoder().encode(frame).length < FRAME_LIMIT);
  assert.equal(readRequest(frame).ok, true);
});

test('profile requests cannot select another member or submit a blank name', () => {
  for (const args of [
    { name: '', avatar: null },
    { name: '   ', avatar: null },
    { name: 'Sam', avatar: 'unknown-icon' },
  ])
    assert.equal(readRequest(JSON.stringify({ id: 1, op: 'profile', args })).ok, false);
  const targeted = readRequest(
    JSON.stringify({
      id: 1,
      op: 'profile',
      args: { name: 'Sam', avatar: 'fox', id: 'another-member' },
    }),
  );
  // Strict arguments refuse an extra member id outright.
  assert.equal(targeted.ok, false);
  assert.equal(avatarIcon('fox')?.id, 'fox');
  assert.equal(avatarIcon(null), undefined);
});

test('avatar color is independent of name and survives reconnect and older profile updates', () => {
  const colored = step(
    joined(),
    { kind: 'profile', id: 'a', name: 'Sam', avatar: 'fox', avatarColor: '#e7c7db' },
    2,
  );
  const renamed = step(colored, { kind: 'profile', id: 'a', name: 'Alex', avatar: 'robot' }, 3);
  const back = step(renamed, { kind: 'join', id: 'a', name: 'Alex', key: 'new' }, 4);
  assert.equal(member(back, 'a')?.avatarColor, '#e7c7db');
  assert.equal(viewOf(back, 3, 4).members[0]?.avatarColor, '#e7c7db');
  assert.equal(
    readRequest(
      JSON.stringify({
        id: 1,
        op: 'profile',
        args: { name: 'Sam', avatar: 'fox', avatarColor: 'url(fake)' },
      }),
    ).ok,
    false,
  );
});
