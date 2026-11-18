import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CIRCUIT_KEYS,
  NEW_PROGRESS,
  applyPlay,
  checkFinish,
  dayKey,
  daysBetween,
  isUnlocked,
  liveStreak,
  unlockedCount,
} from './game.ts';

void test('dayKey uses the UTC calendar day', () => {
  assert.equal(dayKey(new Date('2026-11-17T23:59:59Z')), '2026-11-17');
  assert.equal(dayKey(new Date('2026-11-18T00:00:00Z')), '2026-11-18');
});

void test('daysBetween counts whole days across month ends', () => {
  assert.equal(daysBetween('2026-11-30', '2026-12-01'), 1);
  assert.equal(daysBetween('2026-11-17', '2026-11-17'), 0);
  assert.equal(daysBetween('2026-11-17', '2026-11-20'), 3);
});

void test('first race ever starts a 1-day streak and unlocks the second circuit', () => {
  const { progress, newDay } = applyPlay(NEW_PROGRESS, '2026-11-17');
  assert.equal(newDay, true);
  assert.deepEqual(progress, { lastDay: '2026-11-17', streak: 1, bestStreak: 1, daysPlayed: 1 });
  assert.equal(unlockedCount(progress), 2);
});

void test('a second race on the same day changes nothing', () => {
  const day1 = applyPlay(NEW_PROGRESS, '2026-11-17').progress;
  const again = applyPlay(day1, '2026-11-17');
  assert.equal(again.newDay, false);
  assert.deepEqual(again.progress, day1);
});

void test('consecutive days extend the streak; a missed day restarts it but keeps unlocks', () => {
  let p = applyPlay(NEW_PROGRESS, '2026-11-17').progress;
  p = applyPlay(p, '2026-11-18').progress;
  p = applyPlay(p, '2026-11-19').progress;
  assert.equal(p.streak, 3);
  p = applyPlay(p, '2026-11-21').progress; // skipped the 20th
  assert.equal(p.streak, 1);
  assert.equal(p.bestStreak, 3);
  assert.equal(p.daysPlayed, 4);
  assert.equal(unlockedCount(p), 5);
});

void test('liveStreak survives until a whole day is missed', () => {
  const p = applyPlay(applyPlay(NEW_PROGRESS, '2026-11-17').progress, '2026-11-18').progress;
  assert.equal(liveStreak(p, '2026-11-18'), 2);
  assert.equal(liveStreak(p, '2026-11-19'), 2);
  assert.equal(liveStreak(p, '2026-11-20'), 0);
  assert.equal(liveStreak(NEW_PROGRESS, '2026-11-20'), 0);
});

void test('unlocks follow CIRCUIT_KEYS order and stop at the last circuit', () => {
  assert.equal(isUnlocked(NEW_PROGRESS, 'figure8'), true);
  assert.equal(isUnlocked(NEW_PROGRESS, 'us-2012'), false);
  const veteran = { ...NEW_PROGRESS, daysPlayed: 500 };
  assert.equal(unlockedCount(veteran), CIRCUIT_KEYS.length);
  assert.equal(isUnlocked(veteran, 'nl-1948'), true);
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
