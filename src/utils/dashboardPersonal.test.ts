import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildHealthMetricPayload,
  buildNutritionLogPayload,
  mergeUserRecordsToDailyBiometrics,
  sanitizeUserProfileInput,
} from '../services/firebase/validation.ts';
import {
  buildPersonalAggregate,
  filterBiometricsByDays,
  formatRecordSourceProvenance,
  resolveDashboardMode,
  selectBodyMeasurementsForMode,
} from './dashboardPersonal.ts';

const PROFILE = sanitizeUserProfileInput('uid_test', {
  displayName: 'BTech Athlete',
  email: 'athlete@fitweb.edu',
  baselineHrvMs: 65,
  baselineRhrBpm: 54,
  sleepTargetMinutes: 480,
});

test('resolveDashboardMode keeps signed-in accounts in personal mode even with zero records', () => {
  assert.equal(resolveDashboardMode({ isSignedIn: true, requestedMode: 'personal' }), 'personal');
  assert.equal(resolveDashboardMode({ isSignedIn: true, requestedMode: 'demo' }), 'demo');
  assert.equal(resolveDashboardMode({ isSignedIn: false, requestedMode: 'personal' }), 'demo');

  const emptyAgg = buildPersonalAggregate([], 7);
  assert.equal(emptyAgg.records.length, 0);
  assert.equal(emptyAgg.avgRecovery, null);
  assert.equal(emptyAgg.avgStrain, null);
  assert.equal(emptyAgg.avgHrvMs, null);
  assert.equal(emptyAgg.avgRhrBpm, null);
  assert.equal(emptyAgg.avgSleepHours, null);
  assert.equal(emptyAgg.avgNutritionCalories, null);
  assert.equal(emptyAgg.latestWeightKg, null);
});

test('bodyMeasurements-only Google Health manual entry integrates into Dashboard without wearable misclassification or fake strain', () => {
  const merged = mergeUserRecordsToDailyBiometrics({
    profile: PROFILE,
    healthMetrics: [],
    sleepRecords: [],
    activityLogs: [],
    workouts: [],
    nutritionLogs: [],
    bodyMeasurements: [
      {
        uid: 'uid_test',
        date: '2026-12-11',
        source: 'google_health',
        weightKg: 72.4,
        bodyFatPct: null,
        waistCm: null,
        notes: '',
        sourceDetail: 'manual_google_health: Google Health (FITBIT)',
      },
    ],
  });

  assert.equal(merged.length, 1);
  const agg = buildPersonalAggregate(merged, 7);

  assert.equal(agg.records.length, 1);
  assert.equal(agg.bodyMeasurementDays, 1);
  assert.equal(agg.latestWeightKg, 72.4);
  assert.equal(agg.latestWeightDate, '2026-12-11');
  assert.equal(agg.latestWeightIsWearable, false);
  assert.equal(agg.latestWeightSourceLabel, 'Google Health (Manual Entry)');

  // Missing biometrics must remain null / incomplete — never fabricated
  assert.equal(agg.avgRecovery, null);
  assert.equal(agg.avgStrain, null);
  assert.equal(agg.avgHrvMs, null);
  assert.equal(agg.avgRhrBpm, null);
  assert.equal(agg.avgSleepHours, null);
  assert.equal(agg.avgNutritionCalories, null);

  const prov = formatRecordSourceProvenance(agg.records[0]);
  assert.equal(prov.originKind, 'google_health_manual');
  assert.equal(prov.isWearable, false);
  assert.equal(prov.label, 'Google Health (Manual Entry)');
});

test('formatRecordSourceProvenance distinguishes wearable Google Health vs FitWeb manual vs mixed dates', () => {
  const wearableProv = formatRecordSourceProvenance({
    source: 'google_health',
    sourceDetail: 'wearable: Google Health Wearables',
    sourcesPresent: ['google_health'],
  });
  assert.equal(wearableProv.originKind, 'google_health_wearable');
  assert.equal(wearableProv.isWearable, true);
  assert.equal(wearableProv.label, 'Google Health (Wearable)');

  const manualFitwebProv = formatRecordSourceProvenance({
    source: 'manual',
    sourceDetail: null,
    sourcesPresent: ['manual'],
  });
  assert.equal(manualFitwebProv.originKind, 'fitweb_manual');
  assert.equal(manualFitwebProv.isWearable, false);
  assert.equal(manualFitwebProv.label, 'Manual (FitWeb)');

  const mixedProv = formatRecordSourceProvenance({
    source: 'manual',
    sourceDetail: 'manual_google_health: Google Health (FITBIT)',
    sourcesPresent: ['manual', 'google_health'],
  });
  assert.equal(mixedProv.originKind, 'mixed');
  assert.equal(mixedProv.isWearable, false);
  assert.equal(mixedProv.label, 'Mixed (FitWeb Manual + Google Health Manual)');
});

test('filterBiometricsByDays filters strictly by calendar date range for 7D, 14D, and 30D', () => {
  const merged = mergeUserRecordsToDailyBiometrics({
    profile: PROFILE,
    healthMetrics: [
      buildHealthMetricPayload('uid_test', {
        date: '2026-11-18',
        hrvMs: 60,
        rhrBpm: 56,
        baselineHrvMs: 65,
        baselineRhrBpm: 54,
        sleepPerformancePct: 85,
      }),
      buildHealthMetricPayload('uid_test', {
        date: '2026-12-01',
        hrvMs: 68,
        rhrBpm: 53,
        baselineHrvMs: 65,
        baselineRhrBpm: 54,
        sleepPerformancePct: 90,
      }),
      buildHealthMetricPayload('uid_test', {
        date: '2026-12-08',
        hrvMs: 70,
        rhrBpm: 52,
        baselineHrvMs: 65,
        baselineRhrBpm: 54,
        sleepPerformancePct: 92,
      }),
    ],
    sleepRecords: [],
    activityLogs: [],
    workouts: [],
    nutritionLogs: [
      buildNutritionLogPayload('uid_test', {
        date: '2026-12-11',
        calories: 2300,
        proteinGrams: 150,
        carbsGrams: 250,
        fatGrams: 70,
        hydrationMl: 2500,
      }),
    ],
    bodyMeasurements: [
      {
        uid: 'uid_test',
        date: '2026-12-11',
        source: 'google_health',
        weightKg: 72.0,
        bodyFatPct: null,
        waistCm: null,
        notes: '',
        sourceDetail: 'manual_google_health: Google Health (FITBIT)',
      },
    ],
  });

  // 4 unique dates total (2026-12-11 deduplicated across nutritionLogs + bodyMeasurements)
  assert.equal(merged.length, 4);

  // 7D window anchored at 2026-12-11 includes [2026-12-05 .. 2026-12-11] -> 2026-12-08, 2026-12-11
  const win7 = filterBiometricsByDays(merged, 7);
  assert.deepEqual(
    win7.map((r) => r.date),
    ['2026-12-08', '2026-12-11']
  );

  // 14D window anchored at 2026-12-11 includes [2026-11-28 .. 2026-12-11] -> 2026-12-01, 2026-12-08, 2026-12-11
  const win14 = filterBiometricsByDays(merged, 14);
  assert.deepEqual(
    win14.map((r) => r.date),
    ['2026-12-01', '2026-12-08', '2026-12-11']
  );

  // 30D window anchored at 2026-12-11 includes [2026-11-12 .. 2026-12-11] -> all 4 dates
  const win30 = filterBiometricsByDays(merged, 30);
  assert.deepEqual(
    win30.map((r) => r.date),
    ['2026-11-18', '2026-12-01', '2026-12-08', '2026-12-11']
  );

  // Partial dataset aggregate checks on 7D window
  const agg7 = buildPersonalAggregate(merged, 7);
  assert.equal(agg7.hrvDays, 1);
  assert.equal(agg7.avgHrvMs, 70);
  assert.equal(agg7.nutritionDays, 1);
  assert.equal(agg7.avgNutritionCalories, 2300);
  assert.equal(agg7.bodyMeasurementDays, 1);
  assert.equal(agg7.latestWeightKg, 72.0);
  assert.equal(agg7.avgSleepHours, null);
  assert.equal(agg7.avgStrain, null);
});

test('formatRecordSourceProvenance maps structured provenance tiers and selectBodyMeasurementsForMode preserves 83 kg / 81 kg', () => {
  const mixedNonWearable = formatRecordSourceProvenance({
    source: 'google_health',
    sourceDetail: 'wearable: Google Health Wearables + non-wearable: Google Health All Sources',
    provenanceOrigin: 'google_health_other',
    verificationStatus: 'imported_non_wearable',
    sourcesPresent: ['google_health'],
  });
  assert.equal(mixedNonWearable.isWearable, false);
  assert.equal(mixedNonWearable.verificationStatus, 'imported_non_wearable');
  assert.equal(mixedNonWearable.verificationLabel, 'Imported Non-Wearable');

  const phoneProv = formatRecordSourceProvenance({
    source: 'google_health',
    provenanceOrigin: 'google_health_phone',
    verificationStatus: 'imported_non_wearable',
    sourcesPresent: ['google_health'],
  });
  assert.equal(phoneProv.originKind, 'google_health_phone');
  assert.equal(phoneProv.isWearable, false);
  assert.equal(phoneProv.label, 'Google Health (Phone)');

  const flaggedProv = formatRecordSourceProvenance({
    source: 'manual',
    provenanceOrigin: 'fitweb_manual',
    verificationStatus: 'unverified_prefill',
    excludeFromAnalytics: true,
    sourcesPresent: ['manual'],
  });
  assert.equal(flaggedProv.isExcluded, true);
  assert.equal(flaggedProv.verificationLabel, 'Flagged · Prefill');

  const rows = selectBodyMeasurementsForMode({
    effectiveMode: 'personal',
    personalBodyMeasurements: [
      {
        uid: 'u1',
        date: '2026-12-11',
        source: 'google_health',
        weightKg: 83,
        bodyFatPct: null,
        waistCm: null,
        notes: '',
        sourceDetail: 'manual_google_health: Google Health (FITBIT)',
        provenanceOrigin: 'google_health_manual',
        verificationStatus: 'user_logged',
        excludeFromAnalytics: false,
      },
      {
        uid: 'u1',
        date: '2026-12-12',
        source: 'manual',
        weightKg: 81,
        bodyFatPct: null,
        waistCm: null,
        notes: 'Morning weigh-in',
        provenanceOrigin: 'fitweb_manual',
        verificationStatus: 'user_logged',
        excludeFromAnalytics: false,
      },
    ],
  });

  assert.equal(rows.length, 2);
  assert.equal(rows[0].date, '2026-12-12');
  assert.equal(rows[0].weightKg, 81);
  assert.equal(rows[1].date, '2026-12-11');
  assert.equal(rows[1].weightKg, 83);
  assert.equal(rows[1].sourceLabel, 'Google Health (Manual Entry)');
});

