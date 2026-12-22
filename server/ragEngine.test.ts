import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeCoachQueryIntent,
  buildCoachRagContext,
  type UserHealthDataSnapshot,
} from './ragEngine.ts';
import {
  decodeFirestoreDocument,
  HttpAuthError,
  verifyBearerFirebaseToken,
} from './firebaseServer.ts';
import { mapGeminiUpstreamError } from './geminiCoach.ts';
import { shiftIsoDate } from '../src/utils/analyticsEngine.ts';

function buildCompleteSnapshot(uid = 'user_abc'): UserHealthDataSnapshot {
  const end = '2026-12-11';
  const dates = Array.from({ length: 10 }, (_, idx) => shiftIsoDate(end, idx - 9));
  return {
    profile: {
      uid,
      displayName: 'Madhavan',
      email: 'madhavan@example.com',
      baselineHrvMs: 65,
      baselineRhrBpm: 54,
      sleepTargetMinutes: 480,
      dailyCalorieTarget: 2400,
      preferredUnitSystem: 'metric',
    },
    healthMetrics: dates.map((d, idx) => ({
      uid,
      date: d,
      source: 'manual',
      hrvMs: idx === 8 ? 48 : 68, // low yesterday (Dec 10)
      rhrBpm: idx === 8 ? 60 : 53,
      recoveryScore: idx === 8 ? 42 : 80,
      readinessState: idx === 8 ? 'Moderate' : 'Optimal',
      notes: '',
    })),
    sleepRecords: dates.map((d, idx) => ({
      uid,
      date: d,
      source: 'manual',
      deepMinutes: 85,
      remMinutes: 100,
      lightMinutes: idx === 8 ? 140 : 265,
      awakeMinutes: 15,
      efficiencyPct: idx === 8 ? 84 : 94,
      sleepActualMinutes: idx === 8 ? 325 : 450,
      sleepPerformancePct: idx === 8 ? 64 : 92,
    })),
    activityLogs: dates.map((d, idx) => ({
      uid,
      date: d,
      source: 'manual',
      steps: idx >= 5 ? 10500 : 7500,
      activeCalories: idx >= 5 ? 620 : 420,
      strainScore: idx >= 5 ? 12.2 : 8.5,
    })),
    workouts: dates
      .filter((_, idx) => idx % 2 === 0)
      .map((d, idx) => ({
        id: `wo_${idx}`,
        uid,
        date: d,
        source: 'manual' as const,
        title: `Tempo Run ${idx + 1}`,
        category: 'Running' as const,
        durationMin: 45,
        zone1Min: 5,
        zone2Min: 20,
        zone3Min: 15,
        zone4Min: 5,
        zone5Min: 0,
        strainScore: 11.4,
        caloriesBurned: 490,
      })),
    nutritionLogs: dates.map((d) => ({
      uid,
      date: d,
      source: 'manual',
      calories: 2350,
      proteinGrams: 155,
      carbsGrams: 260,
      fatGrams: 72,
      hydrationMl: 2800,
    })),
    bodyMeasurements: [
      {
        uid,
        date: dates[0],
        source: 'manual',
        weightKg: 74.2,
        bodyFatPct: 15.2,
        waistCm: 81.5,
        notes: 'Start',
      },
      {
        uid,
        date: dates[9],
        source: 'manual',
        weightKg: 72.6,
        bodyFatPct: 14.5,
        waistCm: 80.0,
        notes: 'Latest',
      },
    ],
  };
}

test('analyzeCoachQueryIntent classifies topics and date ranges accurately', () => {
  const q1 = analyzeCoachQueryIntent('How has my recovery changed over the last 30 days?', '2026-12-11');
  assert.equal(q1.rangeMode, '30d');
  assert.ok(q1.topics.includes('recovery'));

  const q2 = analyzeCoachQueryIntent('Why was my recovery estimate low yesterday?', '2026-12-11');
  assert.equal(q2.rangeMode, '1d');
  assert.equal(q2.targetDate, '2026-12-10');
  assert.ok(q2.topics.includes('recovery'));

  const q3 = analyzeCoachQueryIntent('What patterns do you notice between my sleep and workouts?', '2026-12-11');
  assert.ok(q3.topics.includes('sleep'));
  assert.ok(q3.topics.includes('workouts'));
  assert.ok(q3.topics.includes('overview'));

  const q4 = analyzeCoachQueryIntent('Compare my steps from 2026-12-02 to 2026-12-08', '2026-12-11');
  assert.equal(q4.rangeMode, 'custom');
  assert.equal(q4.customStart, '2026-12-02');
  assert.equal(q4.customEnd, '2026-12-08');
  assert.ok(q4.topics.includes('activity'));
});

test('buildCoachRagContext grounds complete health history with exact supporting values and zero causation claims', () => {
  const snapshot = buildCompleteSnapshot('user_1');
  const rag = buildCoachRagContext(
    snapshot,
    'Why was my recovery estimate low yesterday?',
    '2026-12-11'
  );

  assert.equal(rag.metadata.hasAnyData, true);
  assert.equal(rag.metadata.startDate, '2026-12-10');
  assert.equal(rag.metadata.endDate, '2026-12-10');
  assert.match(rag.structuredContextText, /HRV=48ms/);
  assert.match(rag.structuredContextText, /RHR=60bpm/);
  assert.match(rag.structuredContextText, /45% HRV \/ 30% RHR \/ 25% Sleep/);
  assert.match(rag.structuredContextText, /correlation only, not causation/i);
});

test('buildCoachRagContext explicitly reports missing data without fabricating metrics', () => {
  const emptyUser: UserHealthDataSnapshot = {
    profile: {
      uid: 'user_empty',
      displayName: 'New User',
      email: 'new@example.com',
      baselineHrvMs: 65,
      baselineRhrBpm: 54,
      sleepTargetMinutes: 480,
      dailyCalorieTarget: 2400,
      preferredUnitSystem: 'metric',
    },
    healthMetrics: [],
    sleepRecords: [],
    activityLogs: [],
    workouts: [],
    nutritionLogs: [],
    bodyMeasurements: [],
  };

  const emptyRag = buildCoachRagContext(emptyUser, 'Am I sleeping consistently?', '2026-12-11');
  assert.equal(emptyRag.metadata.hasAnyData, false);
  assert.equal(emptyRag.metadata.retrievedCounts.daysInWindow, 0);
  assert.match(emptyRag.structuredContextText, /0 personal records in Firestore/);

  // Partial history: only 2 HRV records, no sleep, no nutrition, no body measurements
  const partialUser: UserHealthDataSnapshot = {
    ...emptyUser,
    healthMetrics: [
      {
        uid: 'user_partial',
        date: '2026-12-10',
        source: 'manual',
        hrvMs: 70,
        rhrBpm: 52,
        recoveryScore: 80,
        readinessState: 'Optimal',
        notes: '',
      },
      {
        uid: 'user_partial',
        date: '2026-12-11',
        source: 'manual',
        hrvMs: 68,
        rhrBpm: 53,
        recoveryScore: 78,
        readinessState: 'Optimal',
        notes: '',
      },
    ],
  };

  const partialRag = buildCoachRagContext(
    partialUser,
    'What should I focus on today based on my recent data?',
    '2026-12-11'
  );
  assert.equal(partialRag.metadata.hasAnyData, true);
  assert.equal(partialRag.metadata.retrievedCounts.sleepDays, 0);
  assert.equal(partialRag.metadata.retrievedCounts.bodyMeasurementDays, 0);
  assert.match(partialRag.structuredContextText, /INCOMPLETE \(Missing: Sleep/);
  assert.match(partialRag.structuredContextText, /INSUFFICIENT HISTORY \(2\/5 required days\)/);
  assert.ok(partialRag.metadata.missingDomains.some((d) => d.includes('No sleep records')));
});

test('verifyBearerFirebaseToken rejects missing or malformed tokens and decodes Firestore REST docs accurately', async () => {
  await assert.rejects(
    () => verifyBearerFirebaseToken(undefined),
    (err: unknown) => err instanceof HttpAuthError && err.status === 401
  );
  await assert.rejects(
    () => verifyBearerFirebaseToken('Bearer '),
    (err: unknown) => err instanceof HttpAuthError && err.status === 401
  );

  const decoded = decodeFirestoreDocument({
    name: 'projects/p/databases/d/documents/users/u1/bodyMeasurements/2026-12-11',
    fields: {
      uid: { stringValue: 'u1' },
      date: { stringValue: '2026-12-11' },
      weightKg: { doubleValue: 72.4 },
      bodyFatPct: { nullValue: null },
      steps: { integerValue: '9850' },
    },
  });
  assert.equal(decoded.id, '2026-12-11');
  assert.equal(decoded.uid, 'u1');
  assert.equal(decoded.weightKg, 72.4);
  assert.equal(decoded.bodyFatPct, null);
  assert.equal(decoded.steps, 9850);

  const rateLimitErr = mapGeminiUpstreamError(new Error('429 RESOURCE_EXHAUSTED'));
  assert.equal(rateLimitErr.statusCode, 429);
  assert.equal(rateLimitErr.code, 'RATE_LIMITED');

  const keyErr = mapGeminiUpstreamError(new Error('403 PERMISSION_DENIED API_KEY_INVALID'));
  assert.equal(keyErr.statusCode, 403);
  assert.equal(keyErr.code, 'API_KEY_INVALID');
});

test('buildCoachRagContext distinguishes TotalEnergy(TDEE) from ActiveCal when synced activeCalories is null', () => {
  const snapshot: UserHealthDataSnapshot = {
    profile: {
      uid: 'user_tdee',
      displayName: 'TDEE Tester',
      email: 'tdee@example.com',
      baselineHrvMs: 65,
      baselineRhrBpm: 54,
      sleepTargetMinutes: 480,
      dailyCalorieTarget: 2400,
      preferredUnitSystem: 'metric',
    },
    healthMetrics: [],
    sleepRecords: [],
    activityLogs: [
      {
        uid: 'user_tdee',
        date: '2026-12-10',
        source: 'google_health',
        steps: 9500,
        activeCalories: null,
        totalEnergyKcal: 2450,
        strainScore: 10.4,
        activeMinutes: 45,
      },
    ],
    workouts: [],
    nutritionLogs: [],
    bodyMeasurements: [],
  };

  const rag = buildCoachRagContext(snapshot, 'How were my calories and steps yesterday?', '2026-12-11');
  assert.equal(rag.metadata.hasAnyData, true);
  assert.equal(rag.metadata.retrievedCounts.activityDays, 1);
  assert.match(rag.structuredContextText, /TotalEnergy\(TDEE\)=2450kcal/);
  assert.doesNotMatch(rag.structuredContextText, /ActiveCal=/);
});

test('AI Coach RAG strictly isolates Demo Mode from personal snapshots and Personal Mode from demo constants', () => {
  const personalSnapshot = buildCompleteSnapshot('private_user_uid_999');
  personalSnapshot.profile.displayName = 'Private User SecretName';
  personalSnapshot.workouts.push({
    id: 'secret_wo',
    uid: 'private_user_uid_999',
    date: '2026-12-11',
    source: 'manual',
    title: 'Private Marathon Prep 21K',
    category: 'Running',
    durationMin: 95,
    zone1Min: 10,
    zone2Min: 40,
    zone3Min: 30,
    zone4Min: 15,
    zone5Min: 0,
    strainScore: 17.8,
    caloriesBurned: 980,
  });

  // 1) Demo Mode ignores even a populated personal snapshot completely
  const demoRag = buildCoachRagContext(
    personalSnapshot,
    'How did my workout and weight trend this week?',
    '2026-12-13',
    { mode: 'demo' }
  );
  assert.equal(demoRag.metadata.mode, 'demo');
  assert.equal(demoRag.metadata.startDate, '2026-12-07');
  assert.equal(demoRag.metadata.endDate, '2026-12-13');
  assert.match(demoRag.metadata.method, /Demonstration Sample Dataset Retrieval/);
  assert.doesNotMatch(demoRag.structuredContextText, /Private User SecretName/);
  assert.doesNotMatch(demoRag.structuredContextText, /Private Marathon Prep 21K/);
  assert.doesNotMatch(demoRag.structuredContextText, /74\.2/);
  assert.match(demoRag.structuredContextText, /DEMONSTRATION SAMPLE DATA/);
  assert.match(demoRag.structuredContextText, /Threshold Track Intervals 6x800m|Metabolic Conditioning & Sled/);
  assert.match(demoRag.structuredContextText, /72\.7 kg/);

  // 2) Personal Mode with 0 records never leaks any 7-day demo sample values
  const emptySnapshot: UserHealthDataSnapshot = {
    profile: {
      uid: 'fresh_user_001',
      displayName: 'Fresh User',
      email: 'fresh@fitweb.test',
      baselineHrvMs: 65,
      baselineRhrBpm: 54,
      sleepTargetMinutes: 480,
      dailyCalorieTarget: 2400,
      preferredUnitSystem: 'metric',
    },
    healthMetrics: [],
    sleepRecords: [],
    activityLogs: [],
    workouts: [],
    nutritionLogs: [],
    bodyMeasurements: [],
  };

  const emptyPersonalRag = buildCoachRagContext(
    emptySnapshot,
    'What is my HRV, sleep, steps, and latest weight?',
    '2026-12-13',
    { mode: 'personal', uid: 'fresh_user_001' }
  );
  assert.equal(emptyPersonalRag.metadata.mode, 'personal');
  assert.equal(emptyPersonalRag.metadata.hasAnyData, false);
  assert.doesNotMatch(emptyPersonalRag.structuredContextText, /Threshold Track Intervals 6x800m/);
  assert.doesNotMatch(emptyPersonalRag.structuredContextText, /Metabolic Conditioning & Sled/);
  assert.doesNotMatch(emptyPersonalRag.structuredContextText, /72\.7/);
  assert.match(emptyPersonalRag.structuredContextText, /0 personal records in Firestore/);
});

test('buildCoachRagContext excludes flagged prefill records from active logs while surfacing flagged audit section and preserving 83 kg / 81 kg', () => {
  const snapshot: UserHealthDataSnapshot = {
    profile: {
      uid: 'u_audit',
      displayName: 'Audit User',
      email: 'audit@fitweb.test',
      baselineHrvMs: 65,
      baselineRhrBpm: 54,
      sleepTargetMinutes: 480,
      dailyCalorieTarget: 2400,
      preferredUnitSystem: 'metric',
    },
    healthMetrics: [
      {
        uid: 'u_audit',
        date: '2026-12-11',
        source: 'manual',
        hrvMs: 70,
        rhrBpm: 52,
        recoveryScore: 80,
        readinessState: 'Optimal',
        notes: '',
        provenanceOrigin: 'fitweb_manual',
        verificationStatus: 'unverified_prefill',
        excludeFromAnalytics: true,
        flagReason: 'Dec 11 quick-log prefill default',
      },
    ],
    sleepRecords: [
      {
        uid: 'u_audit',
        date: '2026-12-11',
        source: 'manual',
        deepMinutes: 88,
        remMinutes: 104,
        lightMinutes: 248,
        awakeMinutes: 15,
        efficiencyPct: 92,
        sleepActualMinutes: 440,
        sleepPerformancePct: 91,
        provenanceOrigin: 'fitweb_manual',
        verificationStatus: 'unverified_prefill',
        excludeFromAnalytics: true,
        flagReason: 'Dec 11 quick-log prefill default',
      },
    ],
    activityLogs: [
      {
        uid: 'u_audit',
        date: '2026-12-11',
        source: 'manual',
        steps: 9500,
        activeCalories: 560,
        strainScore: 11.4,
        provenanceOrigin: 'fitweb_manual',
        verificationStatus: 'unverified_prefill',
        excludeFromAnalytics: true,
        flagReason: 'Dec 11 quick-log prefill default',
      },
    ],
    workouts: [],
    nutritionLogs: [],
    bodyMeasurements: [
      {
        uid: 'u_audit',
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
        uid: 'u_audit',
        date: '2026-12-12',
        source: 'manual',
        weightKg: 81,
        bodyFatPct: null,
        waistCm: null,
        notes: '',
        provenanceOrigin: 'fitweb_manual',
        verificationStatus: 'user_logged',
        excludeFromAnalytics: false,
      },
    ],
  };

  const rag = buildCoachRagContext(
    snapshot,
    'What is my weight, HRV, and sleep status?',
    '2026-12-12',
    { mode: 'personal', uid: 'u_audit' }
  );

  assert.equal(rag.metadata.hasAnyData, true);
  assert.equal(rag.metadata.retrievedCounts.healthMetricDays, 0);
  assert.equal(rag.metadata.retrievedCounts.sleepDays, 0);
  assert.equal(rag.metadata.retrievedCounts.activityDays, 0);
  assert.equal(rag.metadata.retrievedCounts.bodyMeasurementDays, 2);
  assert.equal(rag.metadata.retrievedCounts.excludedFlaggedCount, 3);

  assert.match(rag.structuredContextText, /Weight=83kg/);
  assert.match(rag.structuredContextText, /Weight=81kg/);
  assert.match(rag.structuredContextText, /\[5\. FLAGGED OR EXCLUDED AUDIT RECORDS\]/);
  assert.match(rag.structuredContextText, /2026-12-11 \[healthMetrics\]/);
  assert.match(rag.structuredContextText, /2026-12-11 \[sleepRecords\]/);
  assert.match(rag.structuredContextText, /2026-12-11 \[activityLogs\]/);
  assert.doesNotMatch(rag.structuredContextText, /HRV=70ms/);
});

test('buildCoachRagContext reflects live Demo session edits via demoBundleOverride without affecting Personal Mode', async () => {
  const {
    addDemoBodyMeasurement,
    addDemoHealthMetric,
    addDemoWorkout,
    createInitialDemoBundle,
    updateDemoProfile,
  } = await import('../src/utils/demoStore.ts');

  let demoSession = createInitialDemoBundle();
  demoSession = addDemoHealthMetric(demoSession, {
    date: '2026-12-14',
    hrvMs: 99,
    rhrBpm: 44,
    notes: 'Demo live session peak',
  });
  demoSession = addDemoWorkout(demoSession, {
    date: '2026-12-14',
    title: 'Demo Session Hill Sprints',
    category: 'Running',
    durationMin: 55,
    caloriesBurned: 610,
  });
  demoSession = addDemoBodyMeasurement(demoSession, {
    date: '2026-12-14',
    weightKg: 71.4,
  });
  demoSession = updateDemoProfile(demoSession, {
    dailyCalorieTarget: 2750,
  });

  const emptyPersonal = {
    profile: {
      uid: 'u_iso',
      displayName: 'Personal User',
      email: 'p@fitweb.test',
      baselineHrvMs: 65,
      baselineRhrBpm: 54,
      sleepTargetMinutes: 480,
      dailyCalorieTarget: 2400,
      preferredUnitSystem: 'metric' as const,
    },
    healthMetrics: [],
    sleepRecords: [],
    activityLogs: [],
    workouts: [],
    nutritionLogs: [],
    bodyMeasurements: [],
  };

  const demoRag = buildCoachRagContext(
    emptyPersonal,
    'How is my HRV, workout, and weight looking over the last 7 days?',
    '2026-12-14',
    { mode: 'demo', demoBundleOverride: demoSession }
  );

  assert.equal(demoRag.metadata.mode, 'demo');
  assert.match(demoRag.structuredContextText, /Daily Calorie Target: 2750 kcal/);
  assert.match(demoRag.structuredContextText, /HRV=99ms/);
  assert.match(demoRag.structuredContextText, /Demo Session Hill Sprints/);
  assert.match(demoRag.structuredContextText, /Weight=71\.4kg/);

  const personalRag = buildCoachRagContext(
    emptyPersonal,
    'How is my HRV, workout, and weight looking?',
    '2026-12-14',
    { mode: 'personal', uid: 'u_iso', demoBundleOverride: demoSession }
  );
  assert.equal(personalRag.metadata.mode, 'personal');
  assert.equal(personalRag.metadata.hasAnyData, false);
  assert.doesNotMatch(personalRag.structuredContextText, /Demo Session Hill Sprints/);
  assert.doesNotMatch(personalRag.structuredContextText, /HRV=99ms/);
});



