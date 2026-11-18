import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CIRCUIT_KEYS,
  CYCLE_KEYS,
  LAUNCH_DAY,
  applyPlay,
  checkFinish,
  circuitOfDay,
  daysUntilFeatured,
  dayKey,
  earnedToday,
  isBoardScope,
  isUnlocked,
  newProgress,
  openFor,
  unlockedCount,
} from './game.ts';

void test('dayKey uses the UTC calendar day', () => {
  assert.equal(dayKey(new Date('2026-11-17T23:59:59Z')), '2026-11-17');
  assert.equal(dayKey(new Date('2026-11-18T00:00:00Z')), '2026-11-18');
});

void test('Figure-8 is free every day and needs no race', () => {
  const p = newProgress();
  assert.equal(isUnlocked(p, 'figure8', LAUNCH_DAY), true);
  assert.equal(isUnlocked(p, 'us-2012', LAUNCH_DAY), true);
  assert.equal(isUnlocked(p, 'az-2016', LAUNCH_DAY), false);
  assert.deepEqual(openFor(p, '2026-11-18'), ['figure8', 'az-2016']);
  assert.equal(unlockedCount(p), 1);
  assert.equal(daysUntilFeatured('figure8', LAUNCH_DAY), null);
});

void test('the calendar cycles the 40 F1 circuits, one per day, and wraps to the first', () => {
  assert.equal(CYCLE_KEYS.length, 40);
  assert.equal(CYCLE_KEYS.includes('figure8'), false);
  assert.equal(circuitOfDay(LAUNCH_DAY), CYCLE_KEYS[0]);
  assert.equal(circuitOfDay('2026-11-18'), CYCLE_KEYS[1]);
  assert.equal(circuitOfDay(LAUNCH_DAY, 40), CYCLE_KEYS[0]);
  assert.equal(circuitOfDay('2026-11-16'), CYCLE_KEYS[39]);
  assert.equal(new Set(CIRCUIT_KEYS.slice(1).map((k) => circuitOfDay(LAUNCH_DAY, CIRCUIT_KEYS.indexOf(k) - 1))).size, 40);
});

void test('every player sees the same track of the day', () => {
  const day = '2026-12-01';
  assert.equal(circuitOfDay(day), circuitOfDay(day));
});

void test('racing on the day unlocks that day\u2019s track for good', () => {
  const r = applyPlay(newProgress(), LAUNCH_DAY);
  assert.equal(r.newDay, true);
  assert.equal(r.unlockedCircuit, CYCLE_KEYS[0]);
  assert.equal(isUnlocked(r.progress, CYCLE_KEYS[0]!, LAUNCH_DAY), true);
  assert.equal(earnedToday(r.progress, LAUNCH_DAY), true);
  assert.equal(earnedToday(r.progress, '2026-11-18'), false);
});

void test('a second race on the same day changes nothing', () => {
  const day1 = applyPlay(newProgress(), LAUNCH_DAY).progress;
  const again = applyPlay(day1, LAUNCH_DAY);
  assert.equal(again.newDay, false);
  assert.equal(again.unlockedCircuit, null);
  assert.deepEqual(again.progress, day1);
});

void test('a missed day is not unlocked later: only the day\u2019s track opens that day', () => {
  // Player races on day 0 and day 2, skipping day 1.
  let p = applyPlay(newProgress(), LAUNCH_DAY).progress;
  const missed = CYCLE_KEYS[1]!;
  p = applyPlay(p, '2026-11-19').progress;
  assert.equal(isUnlocked(p, missed, '2026-11-19'), false);
  assert.equal(unlockedCount(p), 3); // Figure-8, day 0 track, day 2 track
});

void test('a missed track comes back when the calendar cycles to it', () => {
  const missed = CYCLE_KEYS[1]!;
  assert.equal(daysUntilFeatured(missed, '2026-11-18'), 0);
  assert.equal(daysUntilFeatured(missed, '2026-11-19'), 39);
  let p = newProgress();
  for (let k = 0; k < 40; k++) {
    const day = dayKey(new Date(Date.parse(`${LAUNCH_DAY}T00:00:00Z`) + k * 86_400_000));
    const featured = circuitOfDay(day);
    if (featured === missed && k === 1) continue; // the player misses that one day
    p = applyPlay(p, day).progress;
  }
  assert.equal(isUnlocked(p, missed, LAUNCH_DAY + ''), false, 'a missed day stays missed');
  const later = dayKey(new Date(Date.parse(`${LAUNCH_DAY}T00:00:00Z`) + 41 * 86_400_000));
  const r = applyPlay(p, later);
  assert.equal(r.unlockedCircuit, missed, 'racing on its next day unlocks it');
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
    { circuit: 'figure8', laps: 3, bestLapMs: 8000, totalMs: 7000 },
    { circuit: 'figure8', laps: 3, totalMs: 26000 },
    { circuit: 'figure8', laps: 3, bestLapMs: '8000', totalMs: 26000 },
  ];
  for (const body of bad) assert.equal(checkFinish(body).ok, false, JSON.stringify(body));
});

void test('a track raced on its day stays playable forever, and only that player keeps it', () => {
  const day0Track = CYCLE_KEYS[0]!;
  const raced = applyPlay(newProgress(), LAUNCH_DAY).progress;
  const later = '2027-06-01';
  assert.equal(isUnlocked(raced, day0Track, later), true);
  assert.equal(isUnlocked(newProgress(), day0Track, later), false, 'a player who never raced it does not have it');
  assert.equal(openFor(raced, later).includes('figure8'), true);
});
