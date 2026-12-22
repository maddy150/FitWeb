import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAnalyticsTimelineFromUserRecords,
  buildDemoAnalyticsTimeline,
  computeActivityAndSleepIntelligence,
  computeNutritionAndBodySummary,
  computePersonalBaselines,
  computeRecoveryIntelligence,
  detectHealthAnomalies,
  filterTimelineByRange,
} from './analyticsEngine';
import { sanitizeUserProfileInput } from '../services/firebase/validation';
import { getDemoDashboardBundle } from './biometrics';

const baseProfile = sanitizeUserProfileInput('user_a', {
  displayName: 'User A',
  email: 'a@fitweb.test',
  baselineHrvMs: 65,
  baselineRhrBpm: 55,
  sleepTargetMinutes: 480,
});

test('buildDemoAnalyticsTimeline derives identically from getDemoDashboardBundle and supports 1d/7d/14d/30d/custom filters', () => {
  const demo = buildDemoAnalyticsTimeline();
  const fromSharedEngine = buildAnalyticsTimelineFromUserRecords(getDemoDashboardBundle());
  assert.equal(demo.length, 7);
  assert.deepEqual(
    demo.map((d) => d.date),
    ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13']
  );
  assert.deepEqual(demo, fromSharedEngine);

  const baselines = computePersonalBaselines(demo, demo);
  assert.equal(baselines.hrvMs.isSufficient, true);
  assert.equal(baselines.hrvMs.sampleCount, 7);

  const anomalies = detectHealthAnomalies(demo, demo, baselines, 480);
  const detectedMetrics = new Set(anomalies.map((a) => a.metric));
  assert.ok(detectedMetrics.has('hrv'));
  assert.ok(detectedMetrics.has('rhr'));
  assert.ok(detectedMetrics.has('sleep'));
  assert.ok(detectedMetrics.has('activity'));

  const r1 = filterTimelineByRange(demo, { mode: '1d', selectedDate: '2026-12-09' });
  assert.equal(r1.records.length, 1);
  assert.equal(r1.records[0].date, '2026-12-09');

  const r7 = filterTimelineByRange(demo, { mode: '7d' });
  assert.equal(r7.records.length, 7);

  const r14 = filterTimelineByRange(demo, { mode: '14d' });
  assert.equal(r14.records.length, 7);

  const r30 = filterTimelineByRange(demo, { mode: '30d' });
  assert.equal(r30.records.length, 7);

  const rCustom = filterTimelineByRange(demo, {
    mode: 'custom',
    customStart: '2026-12-08',
    customEnd: '2026-12-11',
  });
  assert.equal(rCustom.error, null);
  assert.equal(rCustom.records.length, 4);
  assert.equal(rCustom.windowDays, 4);

  const badRange = filterTimelineByRange(demo, {
    mode: 'custom',
    customStart: '2026-12-12',
    customEnd: '2026-12-08',
  });
  assert.ok(badRange.error !== null);
  assert.equal(badRange.records.length, 0);
});

test('handles users with zero historical data without fabricating baselines or recovery scores', () => {
  const emptyTimeline = buildAnalyticsTimelineFromUserRecords({
    profile: baseProfile,
    healthMetrics: [],
    sleepRecords: [],
    activityLogs: [],
    workouts: [],
    nutritionLogs: [],
    bodyMeasurements: [],
  });

  assert.equal(emptyTimeline.length, 0);

  const baselines = computePersonalBaselines(emptyTimeline, []);
  assert.equal(baselines.hrvMs.isSufficient, false);
  assert.equal(baselines.hrvMs.mean, null);
  assert.equal(baselines.rhrBpm.mean, null);
  assert.equal(baselines.sleepMinutes.mean, null);
  assert.equal(baselines.steps.mean, null);

  const rec = computeRecoveryIntelligence(null, baselines, baseProfile);
  assert.equal(rec.isComplete, false);
  assert.equal(rec.definitiveScore, null);
  assert.equal(rec.partialEstimateScore, null);
  assert.equal(rec.readinessState, 'Incomplete');
  assert.deepEqual(rec.missingComponents, ['HRV', 'Resting HR', 'Sleep']);

  const anomalies = detectHealthAnomalies([], emptyTimeline, baselines, 480);
  assert.equal(anomalies.length, 0);
});

test('never invents missing components for recovery or sleep stages on incomplete user days', () => {
  const timeline = buildAnalyticsTimelineFromUserRecords({
    profile: baseProfile,
    healthMetrics: [
      {
        uid: 'user_a',
        date: '2026-12-11',
        source: 'manual',
        hrvMs: 70,
        rhrBpm: 52,
        recoveryScore: 80,
        readinessState: 'Optimal',
        notes: '',
      },
    ],
    // Duration-only sleep on Dec 10 (no stages) and NO sleep on Dec 11
    sleepRecords: [
      {
        uid: 'user_a',
        date: '2026-12-10',
        source: 'manual',
        deepMinutes: 0,
        remMinutes: 0,
        lightMinutes: 0,
        awakeMinutes: 15,
        efficiencyPct: 92,
        sleepActualMinutes: 430,
        sleepPerformancePct: 90,
      },
    ],
    activityLogs: [],
    workouts: [],
    nutritionLogs: [],
    bodyMeasurements: [],
  });

  const dec10 = timeline.find((d) => d.date === '2026-12-10')!;
  const dec11 = timeline.find((d) => d.date === '2026-12-11')!;

  // Dec 10 has sleep duration, NO sleep stages, NO HRV/RHR
  assert.equal(dec10.sleepActualMinutes, 430);
  assert.equal(dec10.sleepStages, null);
  assert.equal(dec10.hrvMs, null);

  // Dec 11 has HRV/RHR, NO sleep
  assert.equal(dec11.hrvMs, 70);
  assert.equal(dec11.sleepActualMinutes, null);

  const baselines = computePersonalBaselines(timeline, timeline);
  assert.equal(baselines.hrvMs.sampleCount, 1);
  assert.equal(baselines.hrvMs.isSufficient, false);

  const recDec11 = computeRecoveryIntelligence(dec11, baselines, baseProfile);
  assert.equal(recDec11.isComplete, false);
  assert.equal(recDec11.definitiveScore, null);
  assert.deepEqual(recDec11.missingComponents, ['Sleep']);
  assert.equal(recDec11.availableWeightPct, 75);
  assert.ok(recDec11.partialEstimateScore !== null);
  assert.equal(recDec11.sleepComponent.available, false);
  assert.equal(recDec11.sleepComponent.contributionPts, null);
});

test('calculates personal baselines, sleep debt, consistency, and anomaly detection accurately on multi-day user data', () => {
  const dates = [
    '2026-12-01',
    '2026-12-02',
    '2026-12-03',
    '2026-12-04',
    '2026-12-05',
    '2026-12-06',
    '2026-12-07',
    '2026-12-08',
  ];

  // First 6 days steady baseline: HRV ~70, RHR ~52, Sleep 470, Steps 10000, Weight 75.0 -> 73.5
  // Last 2 days stress + reduced sleep + reduced steps: HRV 52, RHR 59, Sleep 340, Steps 4500
  const timeline = buildAnalyticsTimelineFromUserRecords({
    profile: baseProfile,
    healthMetrics: dates.map((date, idx) => ({
      uid: 'user_a',
      date,
      source: 'manual',
      hrvMs: idx >= 6 ? 52 : 70,
      rhrBpm: idx >= 6 ? 59 : 52,
      recoveryScore: idx >= 6 ? 35 : 85,
      readinessState: idx >= 6 ? 'Moderate' : 'Optimal',
      notes: '',
    })),
    sleepRecords: dates.map((date, idx) => ({
      uid: 'user_a',
      date,
      source: 'manual',
      deepMinutes: idx >= 6 ? 50 : 90,
      remMinutes: idx >= 6 ? 70 : 100,
      lightMinutes: idx >= 6 ? 220 : 280,
      awakeMinutes: 15,
      efficiencyPct: idx >= 6 ? 86 : 94,
      sleepActualMinutes: idx >= 6 ? 340 : 470,
      sleepPerformancePct: idx >= 6 ? 72 : 97,
    })),
    activityLogs: dates.map((date, idx) => ({
      uid: 'user_a',
      date,
      source: 'manual',
      steps: idx >= 6 ? 4500 : 10000,
      activeCalories: idx >= 6 ? 220 : 580,
      strainScore: idx >= 6 ? 4.2 : 11.2,
    })),
    workouts: [
      {
        id: 'w1',
        uid: 'user_a',
        date: '2026-12-02',
        source: 'manual',
        title: 'Base Run',
        category: 'Running',
        durationMin: 45,
        zone1Min: 10,
        zone2Min: 25,
        zone3Min: 10,
        zone4Min: 0,
        zone5Min: 0,
        strainScore: 10.2,
        caloriesBurned: 450,
      },
      {
        id: 'w2',
        uid: 'user_a',
        date: '2026-12-04',
        source: 'manual',
        title: 'Strength',
        category: 'Strength',
        durationMin: 55,
        zone1Min: 20,
        zone2Min: 25,
        zone3Min: 10,
        zone4Min: 0,
        zone5Min: 0,
        strainScore: 9.8,
        caloriesBurned: 380,
      },
    ],
    nutritionLogs: [
      {
        uid: 'user_a',
        date: '2026-12-07',
        source: 'manual',
        calories: 2400,
        proteinGrams: 150,
        carbsGrams: 270,
        fatGrams: 80,
        hydrationMl: 2800,
      },
    ],
    bodyMeasurements: [
      {
        uid: 'user_a',
        date: '2026-12-01',
        source: 'manual',
        weightKg: 75.0,
        bodyFatPct: 16.0,
        waistCm: 82.0,
        notes: '',
      },
      {
        uid: 'user_a',
        date: '2026-12-08',
        source: 'manual',
        weightKg: 73.6,
        bodyFatPct: 15.4,
        waistCm: 80.8,
        notes: '',
      },
    ],
  });

  const baselines = computePersonalBaselines(timeline, timeline.slice(-2));
  assert.equal(baselines.hrvMs.isSufficient, true);
  assert.equal(baselines.hrvMs.sampleCount, 8);
  assert.equal(baselines.rhrBpm.isSufficient, true);
  assert.equal(baselines.steps.isSufficient, true);

  const recovery = computeRecoveryIntelligence(timeline[timeline.length - 1], baselines, baseProfile);
  assert.equal(recovery.isComplete, true);
  assert.equal(recovery.baselineSource, 'personal_history');
  assert.ok(recovery.definitiveScore !== null && recovery.definitiveScore < 60);

  const intel = computeActivityAndSleepIntelligence(timeline, 8, 480);
  assert.equal(intel.consistencySufficient, true);
  assert.equal(intel.activeDaysCount, 6);
  assert.equal(intel.weeklyConsistencyPct, 75);
  assert.equal(intel.workoutCount, 2);
  assert.equal(intel.totalWorkoutDurationMin, 100);
  assert.ok(intel.sleepDebtMinutes !== null && intel.sleepDebtMinutes > 0);
  assert.ok(intel.activityChangeStepsPct !== null && intel.activityChangeStepsPct < 0);

  const nutBody = computeNutritionAndBodySummary(timeline, timeline);
  assert.equal(nutBody.avgCalories, 2400);
  assert.equal(nutBody.latestWeightKg, 73.6);
  assert.equal(nutBody.weightDeltaKg, -1.4);

  const anomalies = detectHealthAnomalies(timeline, timeline, baselines, 480);
  const metricSet = new Set(anomalies.map((a) => a.metric));
  assert.ok(metricSet.has('hrv'));
  assert.ok(metricSet.has('rhr'));
  assert.ok(metricSet.has('sleep'));
  assert.ok(metricSet.has('activity'));
  assert.ok(metricSet.has('weight'));
});

test('treats Google Health totalEnergyKcal (TDEE) separately from activeCalories without false active-day classification', () => {
  const timeline = buildAnalyticsTimelineFromUserRecords({
    profile: baseProfile,
    healthMetrics: [],
    sleepRecords: [],
    activityLogs: [
      {
        uid: 'user_a',
        date: '2026-12-10',
        source: 'google_health',
        steps: 3000,
        activeCalories: null,
        totalEnergyKcal: 2450,
        strainScore: 3.1,
        activeMinutes: 10,
      },
    ],
    workouts: [],
    nutritionLogs: [],
    bodyMeasurements: [],
  });

  assert.equal(timeline.length, 1);
  assert.equal(timeline[0].activeCalories, null);
  assert.equal(timeline[0].totalEnergyKcal, 2450);

  const intel = computeActivityAndSleepIntelligence(timeline, 1, 480);
  assert.equal(intel.activeDaysCount, 0);
  assert.equal(intel.avgDailySteps, 3000);
});

test('excludes flagged unverified_prefill records from baselines and anomalies while preserving Dec 11 83 kg and Dec 12 81 kg', () => {
  const timeline = buildAnalyticsTimelineFromUserRecords({
    profile: baseProfile,
    healthMetrics: [
      {
        uid: 'user_a',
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
        flagReason: 'Prefill match',
      },
    ],
    sleepRecords: [
      {
        uid: 'user_a',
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
      },
    ],
    activityLogs: [
      {
        uid: 'user_a',
        date: '2026-12-11',
        source: 'manual',
        steps: 9500,
        activeCalories: 560,
        strainScore: 11.4,
        provenanceOrigin: 'fitweb_manual',
        verificationStatus: 'unverified_prefill',
        excludeFromAnalytics: true,
      },
    ],
    workouts: [],
    nutritionLogs: [],
    bodyMeasurements: [
      {
        uid: 'user_a',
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
        uid: 'user_a',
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

  assert.deepEqual(
    timeline.map((d) => d.date),
    ['2026-12-11', '2026-12-12']
  );

  const dec11 = timeline[0];
  assert.equal(dec11.hrvMs, null);
  assert.equal(dec11.rhrBpm, null);
  assert.equal(dec11.sleepActualMinutes, null);
  assert.equal(dec11.steps, null);
  assert.equal(dec11.weightKg, 83);
  assert.equal(dec11.provenanceOrigin, 'google_health_manual');

  const baselines = computePersonalBaselines(timeline, timeline);
  assert.equal(baselines.hrvMs.sampleCount, 0);
  assert.equal(baselines.sleepMinutes.sampleCount, 0);
  assert.equal(baselines.steps.sampleCount, 0);

  const nutBody = computeNutritionAndBodySummary(timeline, timeline);
  assert.equal(nutBody.latestWeightKg, 81);
  assert.equal(nutBody.weightDeltaKg, -2);

  const anomalies = detectHealthAnomalies(timeline, timeline, baselines, 480);
  assert.deepEqual(
    anomalies.map((a) => a.metric),
    ['weight']
  );
});


