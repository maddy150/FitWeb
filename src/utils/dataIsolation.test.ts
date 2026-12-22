import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAnalyticsTimelineFromUserRecords,
  buildDemoAnalyticsTimeline,
  computePersonalBaselines,
  computeRecoveryIntelligence,
} from './analyticsEngine.ts';
import { DEMO_SERIES_7D, getDemoDashboardBundle } from './biometrics.ts';
import {
  assertPersonalWriteAllowed,
  buildPersonalAggregate,
  DEMO_PROFILE_RECORD,
  formatRecordSourceProvenance,
  getDemoBodyMeasurements,
  isRecordRecoveryComplete,
  resolveAppDataMode,
  selectBodyMeasurementsForMode,
} from './dashboardPersonal.ts';
import {
  buildHealthMetricPayload,
  mergeUserRecordsToDailyBiometrics,
  sanitizeUserProfileInput,
} from '../services/firebase/validation.ts';
import {
  buildCoachRagContext,
  createEmptySnapshotForDemo,
  type UserHealthDataSnapshot,
} from '../../server/ragEngine.ts';

const USER_A_PROFILE = sanitizeUserProfileInput('uid_user_a', {
  displayName: 'Madhavan Personal',
  email: 'madhavan@fitweb.test',
  baselineHrvMs: 65,
  baselineRhrBpm: 54,
  sleepTargetMinutes: 480,
});

const USER_B_PROFILE = sanitizeUserProfileInput('uid_user_b', {
  displayName: 'User B Empty',
  email: 'userb@fitweb.test',
  baselineHrvMs: 65,
  baselineRhrBpm: 54,
  sleepTargetMinutes: 480,
});

test('Scenario 1: New authenticated user with 0 records stays in Personal Mode with zero demo fallback', () => {
  const mode = resolveAppDataMode({ isSignedIn: true, requestedMode: 'personal' });
  assert.equal(mode, 'personal');

  const merged = mergeUserRecordsToDailyBiometrics({
    profile: USER_B_PROFILE,
    healthMetrics: [],
    sleepRecords: [],
    activityLogs: [],
    workouts: [],
    nutritionLogs: [],
    bodyMeasurements: [],
  });
  assert.equal(merged.length, 0);

  const agg = buildPersonalAggregate(merged, 7);
  assert.equal(agg.records.length, 0);
  assert.equal(agg.avgRecovery, null);
  assert.equal(agg.avgHrvMs, null);
  assert.equal(agg.avgRhrBpm, null);
  assert.equal(agg.avgSleepHours, null);
  assert.equal(agg.avgStrain, null);
  assert.equal(agg.avgSteps, null);
  assert.equal(agg.avgNutritionCalories, null);
  assert.equal(agg.latestWeightKg, null);

  const timeline = buildAnalyticsTimelineFromUserRecords({
    profile: USER_B_PROFILE,
    healthMetrics: [],
    sleepRecords: [],
    activityLogs: [],
    workouts: [],
    nutritionLogs: [],
    bodyMeasurements: [],
  });
  assert.equal(timeline.length, 0);

  const bodyRows = selectBodyMeasurementsForMode({
    effectiveMode: mode,
    personalBodyMeasurements: [],
  });
  assert.equal(bodyRows.length, 0);
});

test('Scenario 2: Single manual Google Health weight entry shows exact weight and non-wearable provenance with missing biometrics unavailable', () => {
  const merged = mergeUserRecordsToDailyBiometrics({
    profile: USER_A_PROFILE,
    healthMetrics: [],
    sleepRecords: [],
    activityLogs: [],
    workouts: [],
    nutritionLogs: [],
    bodyMeasurements: [
      {
        uid: 'uid_user_a',
        date: '2026-12-11',
        source: 'google_health',
        weightKg: 83.0,
        bodyFatPct: null,
        waistCm: null,
        notes: '',
        sourceDetail: 'manual_google_health: Google Health (FITBIT)',
      },
    ],
  });

  assert.equal(merged.length, 1);
  assert.equal(isRecordRecoveryComplete(merged[0]), false);

  const agg = buildPersonalAggregate(merged, 7);
  assert.equal(agg.latestWeightKg, 83.0);
  assert.equal(agg.latestWeightDate, '2026-12-11');
  assert.equal(agg.latestWeightIsWearable, false);
  assert.equal(agg.latestWeightSourceLabel, 'Google Health (Manual Entry)');

  assert.equal(agg.avgRecovery, null);
  assert.equal(agg.avgHrvMs, null);
  assert.equal(agg.avgRhrBpm, null);
  assert.equal(agg.avgSleepHours, null);
  assert.equal(agg.avgStrain, null);
  assert.equal(agg.avgSteps, null);
  assert.equal(agg.avgNutritionCalories, null);
});

test('Scenario 3: Partial records never calculate definitive recovery when any HRV/RHR/Sleep input is missing', () => {
  const merged = mergeUserRecordsToDailyBiometrics({
    profile: USER_A_PROFILE,
    healthMetrics: [
      buildHealthMetricPayload('uid_user_a', {
        date: '2026-12-11',
        hrvMs: 70,
        rhrBpm: 52,
        baselineHrvMs: 65,
        baselineRhrBpm: 54,
        sleepPerformancePct: 0,
      }),
    ],
    sleepRecords: [],
    activityLogs: [],
    workouts: [],
    nutritionLogs: [],
    bodyMeasurements: [],
  });

  assert.equal(merged.length, 1);
  assert.equal(isRecordRecoveryComplete(merged[0]), false);

  const timeline = buildAnalyticsTimelineFromUserRecords({
    profile: USER_A_PROFILE,
    healthMetrics: [
      buildHealthMetricPayload('uid_user_a', {
        date: '2026-12-11',
        hrvMs: 70,
        rhrBpm: 52,
        baselineHrvMs: 65,
        baselineRhrBpm: 54,
        sleepPerformancePct: 0,
      }),
    ],
    sleepRecords: [],
    activityLogs: [],
    workouts: [],
    nutritionLogs: [],
    bodyMeasurements: [],
  });
  const baselines = computePersonalBaselines(timeline, timeline);
  const rec = computeRecoveryIntelligence(timeline[0], baselines, USER_A_PROFILE);

  assert.equal(rec.isComplete, false);
  assert.equal(rec.definitiveScore, null);
  assert.deepEqual(rec.missingComponents, ['Sleep']);
});

test('Scenario 4: Mixed manual and Google Health wearable records preserve manual origin and wearable classification accurately', () => {
  const merged = mergeUserRecordsToDailyBiometrics({
    profile: USER_A_PROFILE,
    healthMetrics: [
      buildHealthMetricPayload('uid_user_a', {
        date: '2026-12-10',
        hrvMs: 68,
        rhrBpm: 53,
        baselineHrvMs: 65,
        baselineRhrBpm: 54,
        sleepPerformancePct: 90,
      }),
    ],
    sleepRecords: [
      {
        uid: 'uid_user_a',
        date: '2026-12-10',
        source: 'google_health',
        deepMinutes: 85,
        remMinutes: 100,
        lightMinutes: 250,
        awakeMinutes: 15,
        efficiencyPct: 94,
        sleepActualMinutes: 435,
        sleepPerformancePct: 91,
        sourceDetail: 'wearable: Google Health Wearables (Fitbit Charge)',
      },
    ],
    activityLogs: [
      {
        uid: 'uid_user_a',
        date: '2026-12-11',
        source: 'google_health',
        steps: 9120,
        activeCalories: 490,
        strainScore: 10.2,
        sourceDetail: 'wearable: Fitbit Charge',
      },
    ],
    workouts: [],
    nutritionLogs: [],
    bodyMeasurements: [],
  });

  const dec10 = merged.find((d) => d.date === '2026-12-10')!;
  const dec11 = merged.find((d) => d.date === '2026-12-11')!;

  const provDec10 = formatRecordSourceProvenance(dec10);
  assert.equal(provDec10.originKind, 'mixed');
  assert.equal(provDec10.label, 'Mixed (FitWeb Manual + Google Health Wearable)');
  assert.equal(provDec10.isWearable, true);

  const provDec11 = formatRecordSourceProvenance(dec11);
  assert.equal(provDec11.originKind, 'google_health_wearable');
  assert.equal(provDec11.label, 'Google Health (Wearable)');
  assert.equal(provDec11.isWearable, true);
});

test('Scenario 5 & 9: Demonstration Mode exposes unified 7-day sample dataset via shared pipeline and blocks all Firestore writes', () => {
  const mode = resolveAppDataMode({ isSignedIn: true, requestedMode: 'demo' });
  assert.equal(mode, 'demo');

  const demoBundle = getDemoDashboardBundle();
  const demoMerged = mergeUserRecordsToDailyBiometrics(demoBundle);
  const demoAgg = buildPersonalAggregate(demoMerged, 7);
  assert.equal(demoMerged.length, 7);
  assert.equal(demoAgg.latestWeightKg, 72.7);
  assert.equal(demoAgg.latestWeightDate, '2026-12-13');

  const demoTimeline = buildDemoAnalyticsTimeline();
  assert.equal(demoTimeline.length, 7);
  assert.equal(DEMO_PROFILE_RECORD.uid, 'demonstration');

  const demoBody = getDemoBodyMeasurements();
  assert.equal(demoBody.length, 7);
  assert.equal(demoBody[demoBody.length - 1].weightKg, 72.7);

  // Guard strictly rejects Firestore writes in Demonstration Mode even when signed in
  assert.throws(
    () => assertPersonalWriteAllowed({ isSignedIn: true, dataMode: 'demo' }),
    /read-only/i
  );
  // Guard rejects writes when signed out
  assert.throws(
    () => assertPersonalWriteAllowed({ isSignedIn: false, dataMode: 'personal' }),
    /sign in/i
  );
  // Guard allows writes only when signed in AND in Personal Mode
  assert.doesNotThrow(() => assertPersonalWriteAllowed({ isSignedIn: true, dataMode: 'personal' }));
});

test('Scenario 6: Repeated switching between Personal and Demo modes + sign-in state changes never leak stale state', () => {
  const personalBody = [
    {
      uid: 'uid_user_a',
      date: '2026-12-11',
      source: 'google_health' as const,
      weightKg: 83.0,
      bodyFatPct: null,
      waistCm: null,
      notes: '',
      sourceDetail: 'manual_google_health: Google Health (FITBIT)',
    },
  ];

  // Start signed in -> Personal
  let mode = resolveAppDataMode({ isSignedIn: true, requestedMode: 'personal' });
  assert.equal(mode, 'personal');
  assert.deepEqual(
    selectBodyMeasurementsForMode({ effectiveMode: mode, personalBodyMeasurements: personalBody }).map(
      (r) => r.weightKg
    ),
    [83.0]
  );

  // Switch -> Demo (83.0 must vanish immediately)
  mode = resolveAppDataMode({ isSignedIn: true, requestedMode: 'demo' });
  assert.equal(mode, 'demo');
  const demoRows1 = selectBodyMeasurementsForMode({
    effectiveMode: mode,
    personalBodyMeasurements: personalBody,
  });
  assert.equal(demoRows1.some((r) => r.weightKg === 83.0), false);
  assert.equal(demoRows1[0].weightKg, 72.7);

  // Switch back -> Personal (72.7 demo sample must vanish immediately)
  mode = resolveAppDataMode({ isSignedIn: true, requestedMode: 'personal' });
  assert.equal(mode, 'personal');
  const personalRows2 = selectBodyMeasurementsForMode({
    effectiveMode: mode,
    personalBodyMeasurements: personalBody,
  });
  assert.equal(personalRows2.length, 1);
  assert.equal(personalRows2[0].weightKg, 83.0);

  // Sign out -> forces Demo with empty personal records
  mode = resolveAppDataMode({ isSignedIn: false, requestedMode: 'personal' });
  assert.equal(mode, 'demo');
});

test('Scenario 7 & 8: Zero demo values appear in empty/partial Personal Mode and zero personal values appear in Demo Mode', () => {
  const demoTitles = DEMO_SERIES_7D.map((d) => d.workoutTitle).filter(Boolean) as string[];
  assert.equal(demoTitles.length, 5);

  const personalSnapshot: UserHealthDataSnapshot = {
    profile: USER_A_PROFILE,
    healthMetrics: [],
    sleepRecords: [],
    activityLogs: [],
    workouts: [],
    nutritionLogs: [],
    bodyMeasurements: [
      {
        uid: 'uid_user_a',
        date: '2026-12-11',
        source: 'google_health',
        weightKg: 83.0,
        bodyFatPct: null,
        waistCm: null,
        notes: 'UniquePersonalTag83',
        sourceDetail: 'manual_google_health: Google Health (FITBIT)',
      },
    ],
  };

  // Personal RAG must have ZERO demo workout titles or 72.7 demo weight
  const personalRag = buildCoachRagContext(
    personalSnapshot,
    'Summarize my recent workouts, recovery, and weight.',
    '2026-12-13',
    { mode: 'personal', uid: 'uid_user_a' }
  );
  for (const title of demoTitles) {
    assert.equal(personalRag.structuredContextText.includes(title), false);
  }
  assert.equal(personalRag.structuredContextText.includes('72.7 kg'), false);
  assert.match(personalRag.structuredContextText, /83 kg/);

  // Demo RAG (even when accidentally passed personal snapshot or empty snapshot) must have ZERO personal identity or 83 kg
  const demoRag = buildCoachRagContext(
    personalSnapshot,
    'Summarize my recent workouts, recovery, and weight.',
    '2026-12-13',
    { mode: 'demo' }
  );
  assert.equal(demoRag.structuredContextText.includes('Madhavan Personal'), false);
  assert.equal(demoRag.structuredContextText.includes('uid_user_a'), false);
  assert.equal(demoRag.structuredContextText.includes('83 kg'), false);
  assert.equal(demoRag.structuredContextText.includes('UniquePersonalTag83'), false);

  const emptyDemoSnap = createEmptySnapshotForDemo();
  assert.equal(emptyDemoSnap.bodyMeasurements.length, 0);
  const demoRagFromEmpty = buildCoachRagContext(
    emptyDemoSnap,
    'What is my latest weight?',
    '2026-12-13',
    { mode: 'demo' }
  );
  assert.match(demoRagFromEmpty.structuredContextText, /72\.7 kg/);
  assert.equal(demoRagFromEmpty.metadata.mode, 'demo');
});

test('Scenario 10: AI Coach RAG isolates multiple authenticated personal accounts from each other', () => {
  const snapUserA: UserHealthDataSnapshot = {
    profile: USER_A_PROFILE,
    healthMetrics: [
      buildHealthMetricPayload('uid_user_a', {
        date: '2026-12-11',
        hrvMs: 81,
        rhrBpm: 49,
        baselineHrvMs: 65,
        baselineRhrBpm: 54,
        sleepPerformancePct: 92,
      }),
    ],
    sleepRecords: [],
    activityLogs: [],
    workouts: [],
    nutritionLogs: [],
    bodyMeasurements: [],
  };

  const snapUserB: UserHealthDataSnapshot = {
    profile: USER_B_PROFILE,
    healthMetrics: [],
    sleepRecords: [],
    activityLogs: [],
    workouts: [],
    nutritionLogs: [],
    bodyMeasurements: [],
  };

  const ragA = buildCoachRagContext(snapUserA, 'What was my HRV today?', '2026-12-11', {
    mode: 'personal',
    uid: 'uid_user_a',
  });
  const ragB = buildCoachRagContext(snapUserB, 'What was my HRV today?', '2026-12-11', {
    mode: 'personal',
    uid: 'uid_user_b',
  });

  assert.match(ragA.structuredContextText, /HRV=81ms/);
  assert.match(ragA.structuredContextText, /Madhavan Personal/);
  assert.equal(ragB.structuredContextText.includes('81ms'), false);
  assert.equal(ragB.structuredContextText.includes('Madhavan Personal'), false);
  assert.match(ragB.structuredContextText, /0 personal records in Firestore/);
});
