import assert from 'node:assert/strict';
import test from 'node:test';
import {
  openRoom,
  photoIn,
  photosOf,
  readRequest,
  readSeshCode,
  readServerFrame,
  replyValue,
  Requests,
  servicePage,
  setPhotos,
  siteCommandSchema,
  step,
  viewOf,
  withPhotos,
} from '../packages/shared/src/index';

const frame = (value: unknown) => JSON.stringify(value);

test('older extensions get a recognized operation with its telemetry stripped', () => {
  const result = readRequest(
    frame({
      id: 7,
      op: 'diagnostics',
      args: {
        browser: 'safari',
        build: 'old-version',
        events: [{ code: 'DRIFT_MS', count: 1 }],
      },
    }),
  );
  assert.deepEqual(result, { ok: true, request: { id: 7, op: 'diagnostics', args: {} } });
});

test('sesh codes are found in pasted links and loosely typed codes', () => {
  assert.equal(readSeshCode('ABCD2345EF'), 'ABCD2345EF');
  assert.equal(readSeshCode(' abcd-2345 ef '), 'ABCD2345EF');
  assert.equal(readSeshCode('https://watchsesh.com/join#room=ABCD2345EF'), 'ABCD2345EF');
  assert.equal(readSeshCode('Join me! https://watchsesh.com/?room=abcd2345ef'), 'ABCD2345EF');
  // Pasted from a sentence or a chat bubble.
  assert.equal(readSeshCode('ABCD2345EF.'), 'ABCD2345EF');
  assert.equal(readSeshCode('“ABCD-2345-EF”'), 'ABCD2345EF');
  assert.equal(readSeshCode('(https://watchsesh.com/join#room=ABCD2345EF).'), 'ABCD2345EF');
  assert.equal(readSeshCode('ABCD2345E'), null);
  assert.equal(readSeshCode('ABCD2345E0'), null);
  assert.equal(readSeshCode('https://www.netflix.com/watch/81234567'), null);
});

test('watch pages name their service and media', () => {
  assert.deepEqual(
    (({ service, mediaId }) => [service.id, mediaId])(
      servicePage('https://www.netflix.com/watch/81234567?t=3')!,
    ),
    ['netflix', '81234567'],
  );
  assert.equal(servicePage('https://www.netflix.com/browse')?.mediaId, null);
  assert.equal(servicePage('https://example.com/watch/81234567'), null);
  assert.equal(servicePage('not a url'), null);
});

test('the room refuses malformed requests and still answers those it can', () => {
  const intent = { mediaId: '81234567', pos: 10, playing: true, rolling: false, at: 0 };
  assert.equal(readRequest(frame({ id: 1, op: 'intent', args: intent })).ok, true);
  assert.deepEqual(readRequest(frame({ id: 2, op: 'intent', args: { ...intent, pos: null } })), {
    ok: false,
    id: 2,
  });
  assert.deepEqual(readRequest(frame({ id: 3, op: 'chat', args: { text: 'x'.repeat(501) } })), {
    ok: false,
    id: 3,
  });
  assert.deepEqual(readRequest(frame({ id: 4, op: 'chat', args: { text: '   ' } })), {
    ok: false,
    id: 4,
  });
  assert.deepEqual(readRequest(frame({ id: 5, op: 'join', args: { code: 'ABC123', name: 'A' } })), {
    ok: false,
    id: 5,
  });
  // Old-style frames get no id back, so the room closes them as outdated.
  assert.deepEqual(readRequest(frame({ type: 'chat:send', rid: 'a' })), { ok: false, id: null });
  assert.deepEqual(readRequest('{'), { ok: false, id: null });
  // Codes are read loosely.
  const join = readRequest(frame({ id: 6, op: 'join', args: { code: ' abcd2345ef', name: 'A' } }));
  assert.ok(join.ok && join.request.op === 'join' && join.request.args.code === 'ABCD2345EF');
});

test('replies are checked against what their op promises', () => {
  assert.deepEqual(replyValue('time', { re: 1, ok: true, value: { now: 5 } }), {
    ok: true,
    value: { now: 5 },
  });
  assert.deepEqual(replyValue('time', { re: 1, ok: true, value: { later: 5 } }), {
    ok: false,
    code: 'S03',
  });
  assert.deepEqual(replyValue('chat', { re: 1, ok: false, code: 'J09' }), {
    ok: false,
    code: 'J09',
  });
  assert.equal(readServerFrame(frame({ re: 1, ok: false, code: 'NOPE' })), null);
  assert.deepEqual(readServerFrame(frame({ ev: 'closed' })), { ev: 'closed' });
  assert.equal(readServerFrame(new ArrayBuffer(2)), null);
});

test('each reply settles the request it answers, and closing fails the rest', async () => {
  const sent: string[] = [];
  const requests = new Requests((text) => sent.push(text));
  const time = requests.send('time');
  const chat = requests.send('chat', { text: 'hi' });
  assert.deepEqual(
    sent.map((text) => JSON.parse(text)),
    [
      { id: 0, op: 'time' },
      { id: 1, op: 'chat', args: { text: 'hi' } },
    ],
  );
  requests.settle({ re: 0, ok: true, value: { now: 7 } });
  assert.deepEqual(await time, { ok: true, value: { now: 7 } });
  requests.settle({ re: 0, ok: true, value: { now: 8 } });
  requests.failAll('N02');
  assert.deepEqual(await chat, { ok: false, code: 'N02' });
});

test('website commands to the extension are checked', () => {
  assert.equal(
    siteCommandSchema.safeParse({ do: 'join', code: 'ABC123', tab: 'new' }).success,
    false,
  );
  // An invite joins in its own tab with the name saved earlier.
  assert.equal(
    siteCommandSchema.safeParse({ do: 'join', code: 'ABCD2345EF', tab: 'here' }).success,
    true,
  );
  const code = 'QA234DEFGH';
  for (const command of [{ do: 'leave' }, { do: 'remote', press: 'play' }]) {
    assert.equal(siteCommandSchema.safeParse(command).success, false);
    assert.equal(siteCommandSchema.safeParse({ ...command, code: 'bad' }).success, false);
    assert.deepEqual(siteCommandSchema.parse({ ...command, code }), { ...command, code });
  }
  assert.equal(siteCommandSchema.safeParse({ do: 'remote', code, press: 'skip' }).success, false);
});

test('room views leave photos out, and clients put back the ones they have', () => {
  const photo = 'data:image/jpeg;base64,/9j/4AAQ';
  let room = openRoom(
    'ABCD2345EF',
    {
      service: 'netflix',
      mediaId: '81234567',
      title: '',
      pos: 0,
      playing: false,
      control: 'everyone',
    },
    0,
  );
  room = step(room, { kind: 'join', id: 'a', name: 'Alex', key: 'ka', avatar: photo }, 0);
  room = step(room, { kind: 'join', id: 'b', name: 'Sam', key: 'kb', avatar: 'fox' }, 0);
  const view = viewOf(room, 1, 0);
  assert.deepEqual(
    view.members.map((each) => each.avatar),
    [null, 'fox'],
  );
  assert.deepEqual(photosOf(room), { a: photo });

  const shown = withPhotos(view, (id) => photosOf(room)[id]);
  assert.deepEqual(
    shown.members.map((each) => each.avatar),
    [photo, 'fox'],
  );
  assert.equal(photoIn(shown, 'a'), photo);
  assert.equal(photoIn(shown, 'b'), null);

  // A new photo replaces an icon; a removed one clears only a photo.
  const changed = setPhotos(shown, { a: null, b: photo });
  assert.deepEqual(
    changed.members.map((each) => each.avatar),
    [null, photo],
  );
  assert.equal(setPhotos(view, { b: null }).members[1]?.avatar, 'fox');
});

test('a transport send failure settles the request as connection lost and removes its timer', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const requests = new Requests(() => {
    throw new Error('Socket stopped accepting messages');
  });
  assert.deepEqual(await requests.send('time'), { ok: false, code: 'N02' });
  requests.failAll('N05');
  t.mock.timers.tick(8_000);
});
