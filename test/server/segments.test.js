import test from 'node:test';
import assert from 'node:assert/strict';
import { startSegment, endOpenSegment, stepTotals } from '../../server/runs/segments.js';

const t = (s) => new Date(Date.UTC(2026, 0, 1, 0, 0, s)).toISOString();

test('segments sum to totals', () => {
  const step = { segments: [] };
  startSegment(step, 'agent', undefined, t(0));
  startSegment(step, 'waiting_answer', 'q1', t(10));
  startSegment(step, 'agent', undefined, t(15));
  endOpenSegment(step, t(18));
  assert.deepEqual(stepTotals(step), { agent: 13, waiting_answer: 5, waiting_approval: 0, idle: 0, total: 18 });
  assert.equal(step.segments[1].detail, 'q1');
});
test('startSegment closes the open segment at the same instant', () => {
  const step = {};
  startSegment(step, 'agent', undefined, t(0));
  startSegment(step, 'waiting_approval', undefined, t(4));
  assert.equal(step.segments[0].endedAt, t(4));
  assert.equal(step.segments[1].endedAt, undefined);
});
test('endOpenSegment is a no-op without an open segment', () => {
  const step = { segments: [] };
  endOpenSegment(step, t(1));
  assert.deepEqual(step.segments, []);
});
test('stepTotals ignores open segments and rounds to 1 decimal', () => {
  const step = { segments: [
    { kind: 'agent', startedAt: t(0), endedAt: new Date(Date.UTC(2026, 0, 1, 0, 0, 0, 1234)).toISOString() },
    { kind: 'agent', startedAt: t(5) },
  ] };
  assert.deepEqual(stepTotals(step), { agent: 1.2, waiting_answer: 0, waiting_approval: 0, idle: 0, total: 1.2 });
});
test('startSegment rejects unknown kind', () => {
  assert.throws(() => startSegment({}, 'nap'), /kind/);
});
