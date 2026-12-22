import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildActivityLogPayload,
  buildBodyMeasurementPayload,
  buildHealthMetricPayload,
  buildNutritionLogPayload,
  buildSleepRecordPayload,
  buildWorkoutRecordPayload,
  inspectDec11PrefillAudit,
  mergeUserRecordsToDailyBiometrics,
  resolveRecordProvenance,
  sanitizeUserProfileInput,
} from './validation';

test('sanitizeUserProfileInput clamps out-of-bounds baselines and enforces uid', () => {
  const profile = sanitizeUserProfileInput('user_123', {
    displayName: '   ',
    email: 'a@b.com',
    baselineHrvMs: 9999,
    baselineRhrBpm: 10,
    sleepTargetMinutes: 100,
    dailyCalorieTarget: 99999,
    preferredUnitSystem: 'metric',
  });

  assert.equal(profile.uid, 'user_123');
  assert.equal(profile.displayName, 'FitWeb Athlete');
  assert.equal(profile.baselineHrvMs, 250);
  assert.equal(profile.baselineRhrBpm, 30);
  assert.equal(profile.sleepTargetMinutes, 240);
  assert.equal(profile.dailyCalorieTarget, 8000);
});

test('payload builders reject invalid date formats and preserve manual source attribution', () => {
  assert.throws(() =>
    buildHealthMetricPayload('u1', {
      date: '12-11-2026',
      hrvMs: 70,
      rhrBpm: 52,
      baselineHrvMs: 65,
      baselineRhrBpm: 54,
      sleepPerformancePct: 90,
    })
  );

  const hm = buildHealthMetricPayload('u1', {
    date: '2026-12-11',
    hrvMs: 72,
    rhrBpm: 52,
    baselineHrvMs: 65,
    baselineRhrBpm: 54,
    sleepPerformancePct: 92,
    notes: 'Felt rested',
  });
  assert.equal(hm.source, 'manual');
  assert.equal(hm.uid, 'u1');
  assert.ok(hm.recoveryScore !== null && hm.recoveryScore >= 1 && hm.recoveryScore <= 100);
});

test('workout, sleep, activity, and nutrition builders compute accurate derived fields', () => {
  const sleep = buildSleepRecordPayload('u1', {
    date: '2026-12-11',
    deepMinutes: 90,
    remMinutes: 110,
    lightMinutes: 250,
    awakeMinutes: 15,
    efficiencyPct: 95,
    sleepTargetMinutes: 480,
  });
  assert.equal(sleep.sleepActualMinutes, 450);
  assert.ok(sleep.sleepPerformancePct >= 90);

  const durationOnlySleep = buildSleepRecordPayload('u1', {
    date: '2026-12-10',
    deepMinutes: 0,
    remMinutes: 0,
    lightMinutes: 0,
    awakeMinutes: 10,
    efficiencyPct: 90,
    sleepTargetMinutes: 480,
    totalMinutesOnly: 420,
  });
  assert.equal(durationOnlySleep.sleepActualMinutes, 420);
  assert.equal(durationOnlySleep.deepMinutes, 0);

  const workout = buildWorkoutRecordPayload('u1', {
    date: '2026-12-11',
    title: 'Tempo Run',
    category: 'Running',
    zones: { zone1: 10, zone2: 20, zone3: 15, zone4: 10, zone5: 0 },
    caloriesBurned: 520,
  });
  assert.equal(workout.durationMin, 55);
  assert.ok(workout.strainScore > 0 && workout.strainScore <= 21);

  const act = buildActivityLogPayload('u1', {
    date: '2026-12-11',
    steps: 10400,
    activeCalories: 610,
    strainScore: workout.strainScore,
  });
  const nut = buildNutritionLogPayload('u1', {
    date: '2026-12-11',
    calories: 2500,
    proteinGrams: 160,
    carbsGrams: 280,
    fatGrams: 75,
    hydrationMl: 3000,
  });

  const merged = mergeUserRecordsToDailyBiometrics({
    profile: sanitizeUserProfileInput('u1', { displayName: 'Test', email: 'test@example.com' }),
    healthMetrics: [
      buildHealthMetricPayload('u1', {
        date: '2026-12-11',
        hrvMs: 72,
        rhrBpm: 52,
        baselineHrvMs: 65,
        baselineRhrBpm: 55,
        sleepPerformancePct: sleep.sleepPerformancePct,
      }),
    ],
    sleepRecords: [sleep],
    activityLogs: [act],
    workouts: [{ id: 'w1', ...workout }],
    nutritionLogs: [nut],
  });

  assert.equal(merged.length, 1);
  assert.equal(merged[0].source, 'manual');
  assert.equal(merged[0].workoutTitle, 'Tempo Run');
  assert.equal(merged[0].nutritionCalories, 2500);
  assert.equal(merged[0].completeness?.hasHrv, true);
  assert.equal(merged[0].completeness?.hasSleepStages, true);
});

test('payload builders reject empty workout titles, invalid body measurements, and invalid dates across collections', () => {
  assert.throws(() =>
    buildWorkoutRecordPayload('u1', {
      date: '2026-12-11',
      title: '   ',
      category: 'Running',
      zones: { zone1: 10, zone2: 10, zone3: 0, zone4: 0, zone5: 0 },
      caloriesBurned: 200,
    })
  );

  assert.throws(() =>
    buildSleepRecordPayload('u1', {
      date: 'bad-date',
      deepMinutes: 60,
      remMinutes: 60,
      lightMinutes: 200,
      awakeMinutes: 10,
      efficiencyPct: 90,
      sleepTargetMinutes: 480,
    })
  );

  assert.throws(() =>
    buildActivityLogPayload('u1', {
      date: '2026/12/11',
      steps: 5000,
      activeCalories: 300,
      strainScore: 8,
    })
  );

  assert.throws(() =>
    buildNutritionLogPayload('u1', {
      date: '2026-12-11-extra',
      calories: 2000,
      proteinGrams: 120,
      carbsGrams: 200,
      fatGrams: 60,
      hydrationMl: 2500,
    })
  );

  assert.throws(() =>
    buildBodyMeasurementPayload('u1', {
      date: '2026-12-11',
      weightKg: 10,
    })
  );

  const bm = buildBodyMeasurementPayload('u1', {
    date: '2026-12-11',
    weightKg: 72.45,
    bodyFatPct: null,
    waistCm: 80.5,
  });
  assert.equal(bm.weightKg, 72.5);
  assert.equal(bm.bodyFatPct, null);
  assert.equal(bm.waistCm, 80.5);
});

test('mergeUserRecordsToDailyBiometrics tracks partial HRV or RHR without falsely marking missing metric complete', () => {
  const merged = mergeUserRecordsToDailyBiometrics({
    profile: sanitizeUserProfileInput('u1', { displayName: 'Test', email: 'test@example.com' }),
    healthMetrics: [
      {
        uid: 'u1',
        date: '2026-12-10',
        source: 'google_health',
        hrvMs: null,
        rhrBpm: 54,
        recoveryScore: null,
        readinessState: 'Incomplete',
        notes: 'Resting HR only',
      },
    ],
    sleepRecords: [],
    activityLogs: [],
    workouts: [],
    nutritionLogs: [],
  });

  assert.equal(merged.length, 1);
  assert.equal(merged[0].source, 'google_health');
  assert.equal(merged[0].completeness?.hasHrv, false);
  assert.equal(merged[0].completeness?.hasRhr, true);
});

test('mergeUserRecordsToDailyBiometrics preserves activeCalories: null alongside totalEnergyKcal for Google Health logs', () => {
  const merged = mergeUserRecordsToDailyBiometrics({
    profile: sanitizeUserProfileInput('u1', { displayName: 'Test', email: 'test@example.com' }),
    healthMetrics: [],
    sleepRecords: [],
    activityLogs: [
      {
        uid: 'u1',
        date: '2026-12-10',
        source: 'google_health',
        steps: 9500,
        activeCalories: null,
        totalEnergyKcal: 2450,
        strainScore: 9.8,
        activeMinutes: 45,
      },
    ],
    workouts: [],
    nutritionLogs: [],
  });

  assert.equal(merged.length, 1);
  assert.equal(merged[0].steps, 9500);
  assert.equal(merged[0].activeCalories, null);
  assert.equal(merged[0].totalEnergyKcal, 2450);
  assert.equal(merged[0].strainScore, 9.8);
});

test('mergeUserRecordsToDailyBiometrics merges bodyMeasurements without duplicating dates and preserves source provenance', () => {
  const profile = sanitizeUserProfileInput('u1', {
    displayName: 'Test Athlete',
    email: 'test@example.com',
  });

  const merged = mergeUserRecordsToDailyBiometrics({
    profile,
    healthMetrics: [
      buildHealthMetricPayload('u1', {
        date: '2026-12-10',
        hrvMs: 70,
        rhrBpm: 53,
        baselineHrvMs: 65,
        baselineRhrBpm: 55,
        sleepPerformancePct: 90,
      }),
    ],
    sleepRecords: [],
    activityLogs: [],
    workouts: [],
    nutritionLogs: [],
    bodyMeasurements: [
      {
        uid: 'u1',
        date: '2026-12-10',
        source: 'google_health',
        weightKg: 71.8,
        bodyFatPct: 14.5,
        waistCm: null,
        notes: '',
        sourceDetail: 'manual_google_health: Google Health (FITBIT)',
      },
      {
        uid: 'u1',
        date: '2026-12-11',
        source: 'google_health',
        weightKg: 72.1,
        bodyFatPct: null,
        waistCm: null,
        notes: '',
        sourceDetail: 'manual_google_health: Google Health (FITBIT)',
      },
    ],
  });

  assert.equal(merged.length, 2);
  assert.deepEqual(
    merged.map((m) => m.date),
    ['2026-12-10', '2026-12-11']
  );

  // Overlapping date 2026-12-10 has manual healthMetrics + google_health bodyMeasurements
  assert.equal(merged[0].weightKg, 71.8);
  assert.equal(merged[0].bodyFatPct, 14.5);
  assert.equal(merged[0].completeness?.hasHrv, true);
  assert.equal(merged[0].completeness?.hasBodyMeasurement, true);
  assert.deepEqual(merged[0].sourcesPresent?.sort(), ['google_health', 'manual']);

  // Date 2026-12-11 has only Google Health body measurement
  assert.equal(merged[1].source, 'google_health');
  assert.equal(merged[1].sourceDetail, 'manual_google_health: Google Health (FITBIT)');
  assert.equal(merged[1].weightKg, 72.1);
  assert.equal(merged[1].completeness?.hasBodyMeasurement, true);
  assert.equal(merged[1].completeness?.hasHrv, false);
  assert.equal(merged[1].completeness?.hasActivity, false);
});

test('resolveRecordProvenance stays backward compatible with legacy documents lacking provenance fields', () => {
  const legacyManual = resolveRecordProvenance({ source: 'manual' });
  assert.equal(legacyManual.provenanceOrigin, 'fitweb_manual');
  assert.equal(legacyManual.verificationStatus, 'user_logged');
  assert.equal(legacyManual.excludeFromAnalytics, false);

  const legacyGhManual = resolveRecordProvenance({
    source: 'google_health',
    sourceDetail: 'manual_google_health: Google Health (FITBIT)',
  });
  assert.equal(legacyGhManual.provenanceOrigin, 'google_health_manual');
  assert.equal(legacyGhManual.verificationStatus, 'user_logged');
  assert.equal(legacyGhManual.excludeFromAnalytics, false);

  const legacyMixed = resolveRecordProvenance({
    source: 'google_health',
    sourceDetail: 'wearable: Google Health Wearables + non-wearable: Google Health All Sources',
  });
  assert.equal(legacyMixed.provenanceOrigin, 'google_health_other');
  assert.equal(legacyMixed.verificationStatus, 'imported_non_wearable');

  const legacyWearable = resolveRecordProvenance({
    source: 'google_health',
    sourceDetail: 'wearable: Google Health Wearables',
  });
  assert.equal(legacyWearable.provenanceOrigin, 'google_health_wearable');
  assert.equal(legacyWearable.verificationStatus, 'verified_wearable');
});

test('inspectDec11PrefillAudit matches only exact prefill fingerprints and preserves 83 kg / 81 kg and non-prefill manual entries', () => {
  const profile = sanitizeUserProfileInput('u_audit', {
    displayName: 'Audit',
    email: 'audit@fitweb.test',
  });

  const matchingBundle = {
    healthMetrics: [
      buildHealthMetricPayload('u_audit', {
        date: '2026-12-11',
        hrvMs: 70,
        rhrBpm: 52,
        baselineHrvMs: 65,
        baselineRhrBpm: 55,
        sleepPerformancePct: 90,
      }),
    ],
    sleepRecords: [
      buildSleepRecordPayload('u_audit', {
        date: '2026-12-11',
        deepMinutes: 88,
        remMinutes: 104,
        lightMinutes: 248,
        awakeMinutes: 15,
        efficiencyPct: 92,
        sleepTargetMinutes: 480,
      }),
    ],
    activityLogs: [
      buildActivityLogPayload('u_audit', {
        date: '2026-12-11',
        steps: 9500,
        activeCalories: 560,
        strainScore: 11.4,
      }),
    ],
    bodyMeasurements: [
      {
        uid: 'u_audit',
        date: '2026-12-11',
        source: 'google_health' as const,
        weightKg: 83,
        bodyFatPct: null,
        waistCm: null,
        notes: '',
        sourceDetail: 'manual_google_health: Google Health (FITBIT)',
        provenanceOrigin: 'google_health_manual' as const,
        verificationStatus: 'user_logged' as const,
        excludeFromAnalytics: false,
      },
      buildBodyMeasurementPayload('u_audit', {
        date: '2026-12-12',
        weightKg: 81,
        notes: 'Manual FitWeb weigh-in',
      }),
    ],
  };

  const report = inspectDec11PrefillAudit(matchingBundle);
  assert.equal(report.eligibleToFlagCount, 3);
  assert.equal(report.alreadyFlaggedCount, 0);
  assert.equal(report.protectedBodyMeasurements.dec11WeightKg, 83);
  assert.equal(report.protectedBodyMeasurements.dec11Excluded, false);
  assert.equal(report.protectedBodyMeasurements.dec12WeightKg, 81);
  assert.equal(report.protectedBodyMeasurements.dec12Excluded, false);

  // Legitimate manual entries with different values MUST NOT match prefill audit
  const nonPrefillReport = inspectDec11PrefillAudit({
    healthMetrics: [
      buildHealthMetricPayload('u_audit', {
        date: '2026-12-11',
        hrvMs: 74,
        rhrBpm: 50,
        baselineHrvMs: 65,
        baselineRhrBpm: 55,
        sleepPerformancePct: 90,
      }),
    ],
    sleepRecords: [],
    activityLogs: [],
    bodyMeasurements: matchingBundle.bodyMeasurements,
  });
  assert.equal(nonPrefillReport.eligibleToFlagCount, 0);
  assert.equal(nonPrefillReport.targets[0].status, 'different_values');

  // When the 3 Dec 11 prefill docs are flagged, mergeUserRecordsToDailyBiometrics excludes them from recovery/sleep/activity
  // while keeping Dec 11 83 kg active and exposing excludedRecords audit trail
  const merged = mergeUserRecordsToDailyBiometrics({
    profile,
    healthMetrics: [
      {
        ...matchingBundle.healthMetrics[0],
        verificationStatus: 'unverified_prefill',
        excludeFromAnalytics: true,
        flagReason: 'Matches Dec 11 prefill defaults',
      },
    ],
    sleepRecords: [
      {
        ...matchingBundle.sleepRecords[0],
        verificationStatus: 'unverified_prefill',
        excludeFromAnalytics: true,
        flagReason: 'Matches Dec 11 prefill defaults',
      },
    ],
    activityLogs: [
      {
        ...matchingBundle.activityLogs[0],
        verificationStatus: 'unverified_prefill',
        excludeFromAnalytics: true,
        flagReason: 'Matches Dec 11 prefill defaults',
      },
    ],
    workouts: [],
    nutritionLogs: [],
    bodyMeasurements: matchingBundle.bodyMeasurements,
  });

  assert.equal(merged.length, 2);
  const dec11 = merged[0];
  assert.equal(dec11.date, '2026-12-11');
  assert.equal(dec11.weightKg, 83);
  assert.equal(dec11.completeness?.hasHrv, false);
  assert.equal(dec11.completeness?.hasRhr, false);
  assert.equal(dec11.completeness?.hasSleep, false);
  assert.equal(dec11.completeness?.hasActivity, false);
  assert.equal(dec11.completeness?.hasBodyMeasurement, true);
  assert.equal(dec11.provenanceOrigin, 'google_health_manual');
  assert.equal(dec11.verificationStatus, 'user_logged');
  assert.equal(merged[1].date, '2026-12-12');
  assert.equal(merged[1].weightKg, 81);
});


