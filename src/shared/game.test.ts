import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CIRCUIT_KEYS,
  FREE_CIRCUIT,
  LAUNCH_DAY,
  circuitOfDay,
  applyPlay,
  checkFinish,
  dayKey,
  earnedToday,
  isBoardScope,
  isUnlocked,
  newProgress,
  nextCircuit,
  unlockedCount,
} from './game.ts';

void test('dayKey uses the UTC calendar day', () => {
  assert.equal(dayKey(new Date('2026-11-17T23:59:59Z')), '2026-11-17');
  assert.equal(dayKey(new Date('2026-11-18T00:00:00Z')), '2026-11-18');
});

void test('day zero: the first circuit is free for everyone with no race needed', () => {
  const p = newProgress();
  assert.equal(FREE_CIRCUIT, 'figure8');
  assert.equal(isUnlocked(p, 'figure8'), true);
  assert.equal(isUnlocked(p, 'us-2012'), false);
  assert.equal(unlockedCount(p), 1);
  assert.equal(nextCircuit(p), 'us-2012');
});

void test('newProgress returns a fresh object each time', () => {
  const a = newProgress();
  a.unlocked.push('us-2012');
  assert.deepEqual(newProgress().unlocked, ['figure8']);
});

void test('the first race of a day unlocks the next circuit, in order', () => {
  const { progress, newDay, unlockedCircuit } = applyPlay(newProgress(), '2026-11-17');
  assert.equal(newDay, true);
  assert.equal(unlockedCircuit, 'us-2012');
  assert.deepEqual(progress, { lastDay: '2026-11-17', daysPlayed: 1, unlocked: ['figure8', 'us-2012'] });
  assert.equal(earnedToday(progress, '2026-11-17'), true);
  assert.equal(earnedToday(progress, '2026-11-18'), false);
});

void test('a second race on the same day changes nothing', () => {
  const day1 = applyPlay(newProgress(), '2026-11-17').progress;
  const again = applyPlay(day1, '2026-11-17');
  assert.equal(again.newDay, false);
  assert.equal(again.unlockedCircuit, null);
  assert.deepEqual(again.progress, day1);
});

void test('unlocks are permanent: missing days never takes a circuit away', () => {
  let p = applyPlay(newProgress(), '2026-11-17').progress;
  p = applyPlay(p, '2026-11-18').progress;
  const before = [...p.unlocked];
  p = applyPlay(p, '2026-12-25').progress; // a long gap
  assert.deepEqual(p.unlocked.slice(0, before.length), before);
  assert.equal(p.unlocked.length, before.length + 1);
  assert.equal(isUnlocked(p, 'us-2012'), true);
  assert.equal(isUnlocked(p, 'az-2016'), true);
});

void test('one circuit per day: no back-fill for missed days', () => {
  let p = applyPlay(newProgress(), '2026-11-01').progress;
  p = applyPlay(p, '2026-11-20').progress;
  assert.equal(unlockedCount(p), 3);
});

void test('after the last circuit nothing more unlocks, but days still count', () => {
  const full = { lastDay: '2026-11-17', daysPlayed: 40, unlocked: [...CIRCUIT_KEYS] };
  assert.equal(nextCircuit(full), null);
  const r = applyPlay(full, '2026-11-18');
  assert.equal(r.unlockedCircuit, null);
  assert.equal(r.progress.unlocked.length, CIRCUIT_KEYS.length);
  assert.equal(r.progress.daysPlayed, 41);
});

void test('isBoardScope accepts only daily and all', () => {
  assert.equal(isBoardScope('daily'), true);
  assert.equal(isBoardScope('all'), true);
  assert.equal(isBoardScope('weekly'), false);
  assert.equal(isBoardScope(undefined), false);
});

void test('checkFinish accepts a believable race', () => {
  const r = checkFinish({ circuit: 'figure8', laps: 3, bestLapMs: 8123.4, totalMs: 26000 });
  assert.deepEqual(r, { ok: true, value: { circuit: 'figure8', laps: 3, bestLapMs: 8123, totalMs: 26000 } });
});

void test('checkFinish accepts a lost VS race and a race with no clean lap', () => {
  assert.equal(checkFinish({ circuit: 'figure8', laps: 5, bestLapMs: 8000, totalMs: 17000 }).ok, true);
  assert.deepEqual(checkFinish({ circuit: 'figure8', laps: 3, bestLapMs: null, totalMs: 30000 }), {
    ok: true,
    value: { circuit: 'figure8', laps: 3, bestLapMs: null, totalMs: 30000 },
  });
});

void test('checkFinish rejects bad input', () => {
  const bad = [
    null,
    'x',
    { circuit: 'nowhere', laps: 3, bestLapMs: 8000, totalMs: 26000 },
    { circuit: 'figure8', laps: 4, bestLapMs: 8000, totalMs: 26000 },
    { circuit: 'figure8', laps: 3, bestLapMs: 500, totalMs: 26000 },
    { circuit: 'figure8', laps: 3, bestLapMs: Number.NaN, totalMs: 26000 },
    { circuit: 'figure8', laps: 3, bestLapMs: 8000, totalMs: 7000 }, // race shorter than its best lap
    { circuit: 'figure8', laps: 3, totalMs: 26000 }, // bestLapMs missing
    { circuit: 'figure8', laps: 3, bestLapMs: '8000', totalMs: 26000 },
  ];
  for (const body of bad) assert.equal(checkFinish(body).ok, false, JSON.stringify(body));
});

void test('circuitOfDay: launch day is the Figure-8, then one circuit per day in order', () => {
  assert.equal(circuitOfDay(LAUNCH_DAY), 'figure8');
  assert.equal(circuitOfDay('2026-11-18'), 'us-2012');
  assert.equal(circuitOfDay('2026-11-19'), 'az-2016');
  assert.equal(circuitOfDay('2026-11-17', 2), 'az-2016');
});

void test('circuitOfDay wraps after the last circuit and covers every circuit once per cycle', () => {
  const seen = new Set<string>();
  for (let i = 0; i < CIRCUIT_KEYS.length; i++) seen.add(circuitOfDay(LAUNCH_DAY, i));
  assert.equal(seen.size, CIRCUIT_KEYS.length);
  assert.equal(circuitOfDay(LAUNCH_DAY, CIRCUIT_KEYS.length), 'figure8');
  assert.equal(circuitOfDay('2026-11-16'), CIRCUIT_KEYS[CIRCUIT_KEYS.length - 1]);
});
