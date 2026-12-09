import assert from 'node:assert/strict';
import test from 'node:test';
import {
  callAllowance,
  callBytesPerSecond,
  MEASUREMENT_TRUSTED_FOR,
  RECENT_REPORTS_KEPT,
  REALTIME_BUDGET_BYTES,
  usageWindowStart,
  VIDEO_BUDGET_BYTES,
} from '../apps/server/src/call-usage';
import {
  ADMIT_WITHIN,
  BURST,
  awaitsAdmission,
  countFrame,
  hearsRoom,
  newSeat,
} from '../apps/server/src/seat';

test('only admitted connections hear the room', () => {
  const seat = newSeat(0);
  assert.equal(hearsRoom(seat, false), false);
  assert.equal(hearsRoom({ ...seat, lobbyName: 'Alex' }, false), true);
  assert.equal(hearsRoom({ ...seat, memberId: 'p' }, true), true);
  // A member the room has since removed hears nothing more.
  assert.equal(hearsRoom({ ...seat, memberId: 'p' }, false), false);
  assert.equal(hearsRoom(null, true), false);
  assert.ok(awaitsAdmission(seat));
  assert.ok(!awaitsAdmission({ ...seat, lobbyName: 'Alex' }));
  assert.equal(seat.admitBy, ADMIT_WITHIN);
});

test('a connection sending too fast is caught, and the window resets', () => {
  let seat = newSeat(0);
  for (let i = 0; i < BURST.limit; i++) {
    const counted = countFrame(seat, 100);
    assert.equal(counted.over, false);
    seat = counted.seat;
  }
  assert.equal(countFrame(seat, 100).over, true);
  assert.equal(countFrame(seat, BURST.window).over, false);
});

test('call usage counts only while two or more members are in the call', () => {
  const track = { sessionId: 's', trackName: 't' };
  const both = { audio: track, video: track, muted: false };
  assert.equal(callBytesPerSecond([{ call: both }, { call: null }]), 0);
  const listening = callBytesPerSecond([
    { call: both },
    { call: { audio: null, video: null, muted: false } },
  ]);
  assert.ok(listening > 0);
  assert.ok(
    callBytesPerSecond([{ call: both }, { call: { audio: track, video: null, muted: false } }]) >
      listening,
  );
  // Nobody receives their own tracks.
  const pair = callBytesPerSecond([{ call: both }, { call: both }]);
  assert.equal(callBytesPerSecond([{ call: both }, { call: both }, { call: both }]), pair * 3);
});

test('call allowance stops video, then voice, before the free allowance', () => {
  const now = 10 * RECENT_REPORTS_KEPT;
  const measured = (bytes: number) => ({ at: now, bytes });
  assert.equal(callAllowance(measured(0), [], now), 'video');
  assert.equal(callAllowance(measured(VIDEO_BUDGET_BYTES), [], now), 'voice');
  assert.equal(callAllowance(measured(REALTIME_BUDGET_BYTES), [], now), 'none');
  // Room estimates since the measurement count on top of it, old ones don't.
  const report = { at: now - 1, bytes: 2 };
  assert.equal(callAllowance(measured(VIDEO_BUDGET_BYTES - 1), [report], now), 'voice');
  const old = { at: now - RECENT_REPORTS_KEPT - 1, bytes: 2 };
  assert.equal(callAllowance(measured(VIDEO_BUDGET_BYTES - 1), [old], now), 'video');
  // Unknown usage is never assumed to be low.
  assert.equal(callAllowance(null, [], now), 'none');
  const stale = { at: now - MEASUREMENT_TRUSTED_FOR - 1, bytes: 0 };
  assert.equal(callAllowance(stale, [], now), 'none');
});

test('call usage is measured over the last 31 days', () => {
  assert.equal(usageWindowStart(Date.parse('2026-10-31T23:59:00Z')), '2026-10-01');
  assert.equal(usageWindowStart(Date.parse('2026-03-02T00:00:00Z')), '2026-01-31');
});
