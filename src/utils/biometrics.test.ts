import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateRecoveryScore,
  calculateSleepPerformance,
  calculateStrainScore,
  DEMO_DATASET_DAYS,
  DEMO_PROFILE_RECORD,
  DEMO_SERIES_7D,
  formatMinutesAsHoursMinutes,
  getDemoDashboardBundle,
} from './biometrics';

test('calculateRecoveryScore computes optimal readiness when HRV is elevated, RHR is below baseline, and sleep is high', () => {
  const result = calculateRecoveryScore({
    hrvMs: 76,
    baselineHrvMs: 66,
    rhrBpm: 50,
    baselineRhrBpm: 54,
    sleepPerformancePct: 96,
  });

  assert.equal(result.readinessState, 'Optimal');
  assert.ok(result.score >= 80 && result.score <= 100);
  assert.equal(result.hrvDeltaPct, 15);
  assert.equal(result.rhrDeltaBpm, -4);
});

test('calculateRecoveryScore drops to Low readiness under severe autonomic fatigue', () => {
  const result = calculateRecoveryScore({
    hrvMs: 42,
    baselineHrvMs: 66,
    rhrBpm: 62,
    baselineRhrBpm: 54,
    sleepPerformancePct: 58,
  });

  assert.equal(result.readinessState, 'Low');
  assert.ok(result.score >= 1 && result.score <= 33);
});

test('calculateStrainScore clamps within 0.0 to 21.0 and increases monotonically with HR load', () => {
  const restStrain = calculateStrainScore({ zone1: 0, zone2: 0, zone3: 0, zone4: 0, zone5: 0 });
  const easyStrain = calculateStrainScore({ zone1: 20, zone2: 20, zone3: 0, zone4: 0, zone5: 0 });
  const hardStrain = calculateStrainScore({ zone1: 15, zone2: 25, zone3: 20, zone4: 20, zone5: 10 });

  assert.equal(restStrain, 0);
  assert.ok(easyStrain > restStrain);
  assert.ok(hardStrain > easyStrain);
  assert.ok(hardStrain <= 21);
});

test('calculateSleepPerformance handles target sufficiency and efficiency bounds', () => {
  const full = calculateSleepPerformance(480, 480, 96);
  const short = calculateSleepPerformance(300, 480, 82);
  assert.ok(full >= 95 && full <= 100);
  assert.ok(short < full);
});

test('getDemoDashboardBundle and DEMO_SERIES_7D provide deterministic 7-day internally consistent demonstration records', () => {
  assert.equal(DEMO_DATASET_DAYS, 7);
  assert.equal(DEMO_SERIES_7D.length, 7);
  assert.ok(DEMO_SERIES_7D.every((r) => r.source === 'demonstration'));
  assert.deepEqual(
    DEMO_SERIES_7D.map((r) => r.date),
    ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13']
  );

  const bundle = getDemoDashboardBundle();
  assert.equal(bundle.profile.uid, DEMO_PROFILE_RECORD.uid);
  assert.equal(bundle.healthMetrics.length, 7);
  assert.equal(bundle.sleepRecords.length, 7);
  assert.equal(bundle.activityLogs.length, 7);
  assert.equal(bundle.nutritionLogs.length, 7);
  assert.equal(bundle.bodyMeasurements.length, 7);
  // 5 workouts across Strength, Running, Cycling, HIIT, Mobility + 2 rest days
  assert.equal(bundle.workouts.length, 5);
  assert.deepEqual(
    new Set(bundle.workouts.map((w) => w.category)),
    new Set(['Strength', 'Running', 'Cycling', 'HIIT', 'Mobility'])
  );

  // Sleep stage durations equal total actual sleep minutes on every day
  for (const s of bundle.sleepRecords) {
    assert.equal(s.deepMinutes + s.remMinutes + s.lightMinutes, s.sleepActualMinutes);
  }

  // Macro calories align closely with logged calories
  for (const n of bundle.nutritionLogs) {
    const macroKcal = n.proteinGrams * 4 + n.carbsGrams * 4 + n.fatGrams * 9;
    assert.ok(Math.abs(macroKcal - n.calories) <= 50, `Expected macro kcal near ${n.calories}, got ${macroKcal}`);
  }

  // Body weight progresses smoothly from 73.8 kg to 72.7 kg
  assert.equal(bundle.bodyMeasurements[0].weightKg, 73.8);
  assert.equal(bundle.bodyMeasurements[6].weightKg, 72.7);
  assert.ok(Boolean(bundle.deviceConnection.lastSyncedAt));
});

test('formatMinutesAsHoursMinutes formats durations cleanly', () => {
  assert.equal(formatMinutesAsHoursMinutes(468), '7h 48m');
  assert.equal(formatMinutesAsHoursMinutes(365), '6h 05m');
});
