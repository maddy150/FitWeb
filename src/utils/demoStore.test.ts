import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addDemoActivityLog,
  addDemoBodyMeasurement,
  addDemoHealthMetric,
  addDemoNutritionLog,
  addDemoSleepRecord,
  addDemoWorkout,
  createInitialDemoBundle,
  deleteDemoActivityLog,
  deleteDemoBodyMeasurement,
  deleteDemoHealthMetric,
  deleteDemoNutritionLog,
  deleteDemoSleepRecord,
  deleteDemoWorkout,
  getLatestDateFromDemoBundle,
  isValidIsoCalendarDate,
  sanitizeDemoBundlePayload,
  updateDemoActivityLog,
  updateDemoBodyMeasurement,
  updateDemoHealthMetric,
  updateDemoNutritionLog,
  updateDemoProfile,
  updateDemoSleepRecord,
  updateDemoWorkout,
} from './demoStore';
import { mergeUserRecordsToDailyBiometrics } from '../services/firebase/validation';
import { buildAnalyticsTimelineFromUserRecords } from './analyticsEngine';

test('isValidIsoCalendarDate rejects malformed and non-existent calendar dates', () => {
  assert.equal(isValidIsoCalendarDate('2026-12-14'), true);
  assert.equal(isValidIsoCalendarDate('2024-02-29'), true);
  assert.equal(isValidIsoCalendarDate('2026-02-29'), false);
  assert.equal(isValidIsoCalendarDate('2026-02-30'), false);
  assert.equal(isValidIsoCalendarDate('2026-13-01'), false);
  assert.equal(isValidIsoCalendarDate('bad-date'), false);
});

test('Demo Store supports add, edit, delete and duplicate-date protection across all daily collections', () => {
  const initial = createInitialDemoBundle();
  assert.equal(initial.healthMetrics.length, 7);

  // 1. Health Metrics (HRV & RHR)
  const withHm = addDemoHealthMetric(initial, {
    date: '2026-12-14',
    hrvMs: 92,
    rhrBpm: 46,
    notes: 'Fresh peak morning',
  });
  assert.equal(withHm.healthMetrics.length, 8);
  const addedHm = withHm.healthMetrics.find((m) => m.date === '2026-12-14')!;
  assert.equal(addedHm.hrvMs, 92);
  assert.equal(addedHm.rhrBpm, 46);
  assert.equal(addedHm.source, 'demonstration');

  assert.throws(
    () => addDemoHealthMetric(withHm, { date: '2026-12-14', hrvMs: 80, rhrBpm: 50 }),
    /already exists/i
  );

  const editedHm = updateDemoHealthMetric(withHm, '2026-12-14', {
    date: '2026-12-14',
    hrvMs: 95,
    rhrBpm: 45,
    notes: 'Edited note',
  });
  assert.equal(editedHm.healthMetrics.find((m) => m.date === '2026-12-14')?.hrvMs, 95);

  assert.throws(
    () => updateDemoHealthMetric(editedHm, '2026-12-14', { date: '2026-12-13', hrvMs: 95, rhrBpm: 45 }),
    /already exists/i
  );

  const deletedHm = deleteDemoHealthMetric(editedHm, '2026-12-14');
  assert.equal(deletedHm.healthMetrics.length, 7);

  // 2. Sleep Records (duration_only + stages + recovery recompute)
  const withSleepOnly = addDemoSleepRecord(editedHm, {
    date: '2026-12-14',
    mode: 'duration_only',
    totalMinutesOnly: 450,
    awakeMinutes: 10,
    efficiencyPct: 92,
  });
  const sleep14 = withSleepOnly.sleepRecords.find((s) => s.date === '2026-12-14')!;
  assert.equal(sleep14.sleepActualMinutes, 450);
  assert.equal(sleep14.deepMinutes, 0);

  assert.throws(
    () =>
      addDemoSleepRecord(withSleepOnly, {
        date: '2026-12-14',
        mode: 'stages',
        deepMinutes: 90,
        remMinutes: 110,
        lightMinutes: 250,
        efficiencyPct: 93,
      }),
    /already exists/i
  );

  const withSleepStages = updateDemoSleepRecord(withSleepOnly, '2026-12-14', {
    date: '2026-12-14',
    mode: 'stages',
    deepMinutes: 105,
    remMinutes: 120,
    lightMinutes: 245,
    awakeMinutes: 12,
    efficiencyPct: 95,
  });
  const sleep14Edited = withSleepStages.sleepRecords.find((s) => s.date === '2026-12-14')!;
  assert.equal(sleep14Edited.sleepActualMinutes, 470);
  assert.equal(sleep14Edited.deepMinutes, 105);

  const afterSleepDelete = deleteDemoSleepRecord(withSleepStages, '2026-12-14');
  assert.equal(afterSleepDelete.sleepRecords.some((s) => s.date === '2026-12-14'), false);

  // 3. Activity Logs (including activeMinutes)
  const withAct = addDemoActivityLog(initial, {
    date: '2026-12-14',
    steps: 13200,
    activeCalories: 740,
    activeMinutes: 78,
    strainScore: 14.8,
  });
  assert.equal(withAct.activityLogs.find((a) => a.date === '2026-12-14')?.activeMinutes, 78);
  assert.throws(
    () =>
      addDemoActivityLog(withAct, {
        date: '2026-12-14',
        steps: 9000,
        activeCalories: 500,
        strainScore: 10,
      }),
    /already exists/i
  );
  const editedAct = updateDemoActivityLog(withAct, '2026-12-14', {
    date: '2026-12-14',
    steps: 14500,
    activeCalories: 810,
    activeMinutes: 90,
    strainScore: 15.6,
  });
  assert.equal(editedAct.activityLogs.find((a) => a.date === '2026-12-14')?.steps, 14500);
  assert.equal(deleteDemoActivityLog(editedAct, '2026-12-14').activityLogs.length, 7);

  // 4. Workouts (multiple allowed per day, supports direct durationMin)
  const withWo1 = addDemoWorkout(initial, {
    date: '2026-12-14',
    title: 'Morning Tempo Run',
    category: 'Running',
    durationMin: 50,
    caloriesBurned: 540,
  });
  const withWo2 = addDemoWorkout(withWo1, {
    date: '2026-12-14',
    title: 'Evening Mobility',
    category: 'Mobility',
    zones: { zone1: 20, zone2: 10, zone3: 0, zone4: 0, zone5: 0 },
    caloriesBurned: 120,
  });
  const dec14Workouts = withWo2.workouts.filter((w) => w.date === '2026-12-14');
  assert.equal(dec14Workouts.length, 2);
  const wo1Id = dec14Workouts.find((w) => w.title === 'Morning Tempo Run')!.id;
  const editedWo = updateDemoWorkout(withWo2, wo1Id, {
    date: '2026-12-14',
    title: 'Morning Threshold Run',
    category: 'Running',
    durationMin: 60,
    caloriesBurned: 650,
  });
  assert.equal(editedWo.workouts.find((w) => w.id === wo1Id)?.title, 'Morning Threshold Run');
  assert.equal(deleteDemoWorkout(editedWo, wo1Id).workouts.filter((w) => w.id === wo1Id).length, 0);

  // 5. Nutrition & Hydration
  const withNut = addDemoNutritionLog(initial, {
    date: '2026-12-14',
    calories: 2550,
    proteinGrams: 175,
    carbsGrams: 280,
    fatGrams: 75,
    hydrationMl: 3400,
  });
  assert.equal(withNut.nutritionLogs.find((n) => n.date === '2026-12-14')?.hydrationMl, 3400);
  assert.throws(
    () =>
      addDemoNutritionLog(withNut, {
        date: '2026-12-14',
        calories: 2000,
        proteinGrams: 140,
        carbsGrams: 200,
        fatGrams: 60,
        hydrationMl: 2500,
      }),
    /already exists/i
  );
  const editedNut = updateDemoNutritionLog(withNut, '2026-12-14', {
    date: '2026-12-14',
    calories: 2650,
    proteinGrams: 185,
    carbsGrams: 290,
    fatGrams: 78,
    hydrationMl: 3600,
  });
  assert.equal(editedNut.nutritionLogs.find((n) => n.date === '2026-12-14')?.calories, 2650);
  assert.equal(deleteDemoNutritionLog(editedNut, '2026-12-14').nutritionLogs.length, 7);

  // 6. Body Measurements
  const withBody = addDemoBodyMeasurement(initial, {
    date: '2026-12-14',
    weightKg: 72.1,
    bodyFatPct: 14.2,
    waistCm: 79.5,
    notes: 'Post recovery week',
  });
  assert.equal(withBody.bodyMeasurements.find((b) => b.date === '2026-12-14')?.weightKg, 72.1);
  assert.throws(
    () => addDemoBodyMeasurement(withBody, { date: '2026-12-14', weightKg: 72.5 }),
    /already exists/i
  );
  const editedBody = updateDemoBodyMeasurement(withBody, '2026-12-14', {
    date: '2026-12-14',
    weightKg: 71.9,
    bodyFatPct: 14.0,
    waistCm: 79.2,
    notes: 'Updated check-in',
  });
  assert.equal(editedBody.bodyMeasurements.find((b) => b.date === '2026-12-14')?.weightKg, 71.9);
  assert.equal(
    deleteDemoBodyMeasurement(editedBody, '2026-12-14').bodyMeasurements.some(
      (b) => b.date === '2026-12-14'
    ),
    false
  );
});

test('Demo store rejects out-of-range inputs, invalid dates, and empty workout titles', () => {
  const initial = createInitialDemoBundle();
  assert.throws(
    () => addDemoHealthMetric(initial, { date: '2026-02-30', hrvMs: 70, rhrBpm: 50 }),
    /valid calendar date/i
  );
  assert.throws(
    () => addDemoHealthMetric(initial, { date: '2026-12-14', hrvMs: 400, rhrBpm: 50 }),
    /between 5 and 300/i
  );
  assert.throws(
    () =>
      addDemoWorkout(initial, {
        date: '2026-12-14',
        title: '   ',
        category: 'Running',
        durationMin: 30,
        caloriesBurned: 300,
      }),
    /title is required/i
  );
});

test('Demo mutations and Demo profile updates propagate immediately to Dashboard merge & Analytics timeline', () => {
  let bundle = createInitialDemoBundle();
  bundle = addDemoHealthMetric(bundle, { date: '2026-12-14', hrvMs: 88, rhrBpm: 48, notes: 'Peak' });
  bundle = addDemoSleepRecord(bundle, {
    date: '2026-12-14',
    mode: 'stages',
    deepMinutes: 100,
    remMinutes: 115,
    lightMinutes: 265,
    awakeMinutes: 10,
    efficiencyPct: 95,
  });
  bundle = addDemoActivityLog(bundle, {
    date: '2026-12-14',
    steps: 14000,
    activeCalories: 780,
    activeMinutes: 85,
    strainScore: 15.2,
  });
  bundle = addDemoWorkout(bundle, {
    date: '2026-12-14',
    title: 'Long Aerobic Ride',
    category: 'Cycling',
    durationMin: 75,
    caloriesBurned: 720,
  });
  bundle = addDemoNutritionLog(bundle, {
    date: '2026-12-14',
    calories: 2700,
    proteinGrams: 180,
    carbsGrams: 310,
    fatGrams: 80,
    hydrationMl: 3500,
  });
  bundle = addDemoBodyMeasurement(bundle, {
    date: '2026-12-14',
    weightKg: 72.0,
    bodyFatPct: 14.1,
    waistCm: 79.4,
    notes: 'Demo check',
  });

  const beforeProfileScore = bundle.healthMetrics.find((m) => m.date === '2026-12-14')!.recoveryScore!;
  bundle = updateDemoProfile(bundle, {
    baselineHrvMs: 110, // higher target HRV makes current 88ms produce lower relative recovery
    sleepTargetMinutes: 540,
    dailyCalorieTarget: 2800,
  });
  const afterProfileScore = bundle.healthMetrics.find((m) => m.date === '2026-12-14')!.recoveryScore!;
  assert.ok(afterProfileScore < beforeProfileScore);
  assert.equal(getLatestDateFromDemoBundle(bundle), '2026-12-14');

  const merged = mergeUserRecordsToDailyBiometrics(bundle);
  const dec14Merged = merged.find((d) => d.date === '2026-12-14')!;
  assert.ok(dec14Merged);
  assert.equal(dec14Merged.hrvMs, 88);
  assert.equal(dec14Merged.steps, 14000);
  assert.equal(dec14Merged.weightKg, 72.0);
  assert.equal(dec14Merged.workoutTitle, 'Long Aerobic Ride');

  const timeline = buildAnalyticsTimelineFromUserRecords(bundle);
  const dec14Timeline = timeline.find((d) => d.date === '2026-12-14')!;
  assert.ok(dec14Timeline);
  assert.equal(dec14Timeline.activeMinutes, 85);
  assert.equal(dec14Timeline.workoutDurationMin, 75);
});

test('sanitizeDemoBundlePayload strips foreign provenance/uid and rejects invalid entries', () => {
  const bundle = addDemoHealthMetric(createInitialDemoBundle(), {
    date: '2026-12-14',
    hrvMs: 91,
    rhrBpm: 47,
  });
  const untrusted = {
    ...bundle,
    profile: { ...bundle.profile, uid: 'evil_uid', baselineHrvMs: 70 },
    healthMetrics: [
      ...bundle.healthMetrics.map((m) => ({ ...m, uid: 'evil_uid', source: 'google_health' })),
      { uid: 'evil_uid', date: '2026-02-31', hrvMs: 99, rhrBpm: 40 },
    ],
  };

  const sanitized = sanitizeDemoBundlePayload(untrusted);
  assert.ok(sanitized);
  assert.equal(sanitized.profile.uid, 'demonstration');
  assert.equal(sanitized.healthMetrics.length, 8);
  assert.ok(sanitized.healthMetrics.every((m) => m.uid === 'demonstration' && m.source === 'demonstration'));
  assert.equal(sanitized.healthMetrics.some((m) => m.date === '2026-02-31'), false);
  assert.equal(sanitizeDemoBundlePayload({}), null);
});
