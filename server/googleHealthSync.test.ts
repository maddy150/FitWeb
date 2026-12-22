import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sanitizeUserProfileInput } from '../src/services/firebase/validation.ts';
import type { AuthenticatedUserHealthStore } from './firebaseServer.ts';
import {
  getGoogleHealthUserStatus,
  saveGoogleHealthSyncOutcome,
  saveVerifiedGoogleHealthConnection,
} from './googleHealthOAuth.ts';
import {
  ALL_SOURCES_FAMILY,
  chunkDateRange,
  classifyGoogleHealthDataSource,
  formatCivilTimestampToIso,
  MAX_ROLLUP_PAGE_SIZE,
  parseUtcOffsetToSeconds,
  planFirestoreSyncWrites,
  resolveSyncWindow,
  runGoogleHealthApiSync,
  SCOPE_ACTIVITY,
  SCOPE_HEALTH_METRICS,
  SCOPE_NUTRITION,
  SCOPE_SETTINGS,
  SCOPE_SLEEP,
  toLocalDateFromTimestamp,
  WEARABLE_FAMILY,
  type FetchLike,
} from './googleHealthSync.ts';

function makeEmptyStore(uid: string): AuthenticatedUserHealthStore {
  return {
    profile: sanitizeUserProfileInput(uid, {
      displayName: 'Test Athlete',
      email: 'test@fitweb.local',
      baselineHrvMs: 65,
      baselineRhrBpm: 55,
      sleepTargetMinutes: 480,
      dailyCalorieTarget: 2400,
    }),
    healthMetrics: [],
    sleepRecords: [],
    activityLogs: [],
    workouts: [],
    nutritionLogs: [],
    bodyMeasurements: [],
    coachMessages: [],
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

test('chunkDateRange and resolveSyncWindow respect 14-day limits and IANA timezone dates', () => {
  const chunks = chunkDateRange('2026-11-12', '2026-12-11', 14);
  assert.equal(chunks.length, 3);
  assert.deepEqual(chunks[0], { startDate: '2026-11-12', endDate: '2026-11-25' });
  assert.deepEqual(chunks[1], { startDate: '2026-11-26', endDate: '2026-12-09' });
  assert.deepEqual(chunks[2], { startDate: '2026-12-10', endDate: '2026-12-11' });

  // UTC midnight vs Asia/Kolkata (+05:30)
  const localWindow = resolveSyncWindow({
    days: 7,
    timeZone: 'Asia/Kolkata',
    now: new Date('2026-12-10T20:00:00Z'), // already 2026-12-11 01:30 IST
  });
  assert.equal(localWindow.endDate, '2026-12-11');
  assert.equal(localWindow.startDate, '2026-12-05');
  assert.equal(localWindow.windowDays, 7);

  // Explicit ISO and protobuf Duration UTC offset precedence on timestamps
  assert.equal(
    toLocalDateFromTimestamp('2026-12-09T23:30:00Z', '+05:30', 'UTC'),
    '2026-12-10'
  );
  assert.equal(
    toLocalDateFromTimestamp('2026-12-10T02:00:00Z', '-05:00', 'UTC'),
    '2026-12-09'
  );
  assert.equal(parseUtcOffsetToSeconds('0s'), 0);
  assert.equal(parseUtcOffsetToSeconds('-14400s'), -14400);
  assert.equal(parseUtcOffsetToSeconds('19800s'), 19800);
  assert.equal(parseUtcOffsetToSeconds('999999s'), null);
  assert.equal(
    toLocalDateFromTimestamp('2026-12-10T02:00:00Z', '-14400s', 'UTC'),
    '2026-12-09'
  );
  // Explicit "0s" UTC offset MUST NOT fall back to non-UTC browser timezone
  assert.equal(
    toLocalDateFromTimestamp('2026-12-10T20:00:00Z', '0s', 'Asia/Kolkata'),
    '2026-12-10'
  );
  // Fractional seconds + Z must still shift to UTC offset / fallback timezone
  assert.equal(
    toLocalDateFromTimestamp('2026-12-10T20:00:00.123Z', '19800s', 'UTC'),
    '2026-12-11'
  );
});

test('classifyGoogleHealthDataSource separates wearable hardware from phone, scale, and manual Google Health entries', () => {
  const watch = classifyGoogleHealthDataSource({
    device: { displayName: 'Pixel Watch 3', manufacturer: 'Google', model: 'PW3', formFactor: 'WATCH' },
    platform: 'FITBIT',
    recordingMethod: 'PASSIVE',
  });
  assert.equal(watch.category, 'wearable');

  const phone = classifyGoogleHealthDataSource({
    device: { displayName: 'Pixel 9', formFactor: 'SMARTPHONE' },
    platform: 'HEALTH_CONNECT',
    recordingMethod: 'PASSIVE',
  });
  assert.equal(phone.category, 'phone');

  const manualInGh = classifyGoogleHealthDataSource({
    device: { displayName: 'Fitbit App', formFactor: 'SMARTPHONE' },
    recordingMethod: 'MANUAL',
  });
  assert.equal(manualInGh.category, 'manual_google_health');

  const scale = classifyGoogleHealthDataSource({
    device: { displayName: 'Smart Scale', formFactor: 'SCALE' },
    recordingMethod: 'PASSIVE',
  });
  assert.equal(scale.category, 'scale_or_other');

  const bareFitbit = classifyGoogleHealthDataSource({
    platform: 'FITBIT',
    recordingMethod: 'PASSIVE',
  });
  assert.notEqual(bareFitbit.category, 'wearable');
  assert.equal(bareFitbit.category, 'unknown');
});

test('runGoogleHealthApiSync parses full Google Health API v4 endpoints, pagination, and wearable vs non-wearable provenance', async () => {
  const seenCalls: Array<{ url: string; body?: unknown }> = [];

  const mockFetch: FetchLike = async (url, init) => {
    const parsedBody = init?.body ? JSON.parse(String(init.body)) : undefined;
    seenCalls.push({ url, body: parsedBody });

    if (url.includes('/dataTypes/steps/dataPoints:dailyRollUp')) {
      const fam = parsedBody?.dataSourceFamily;
      if (fam === WEARABLE_FAMILY) {
        return jsonResponse({
          rollupDataPoints: [
            { startTime: { date: { year: 2026, month: 12, day: 10 } }, steps: { countSum: '9500' } },
          ],
        });
      }
      // all-sources includes Dec 10 (wearable + phone) AND Dec 9 (phone-only: 4200 steps, 0 wearable)
      return jsonResponse({
        rollupDataPoints: [
          { startTime: { date: { year: 2026, month: 12, day: 10 } }, steps: { countSum: '10200' } },
          { startTime: { date: { year: 2026, month: 12, day: 9 } }, steps: { countSum: '4200' } },
        ],
      });
    }

    if (url.includes('/dataTypes/total-calories/dataPoints:dailyRollUp')) {
      return jsonResponse({
        rollupDataPoints: [
          { startTime: { date: { year: 2026, month: 12, day: 10 } }, totalCalories: { kcalSum: 2450 } },
        ],
      });
    }

    if (url.includes('/dataTypes/active-minutes/dataPoints:dailyRollUp')) {
      return jsonResponse({
        rollupDataPoints: [
          {
            startTime: { date: { year: 2026, month: 12, day: 10 } },
            activeMinutes: {
              activeMinutesRollupByActivityLevel: [
                { activityLevelType: 'MODERATE', totalDuration: '1800s' },
                { activityLevelType: 'VIGOROUS', totalDuration: '900s' },
              ],
            },
          },
        ],
      });
    }

    if (url.includes('/dataTypes/exercise/dataPoints')) {
      const pageToken = new URL(url).searchParams.get('pageToken');
      if (!pageToken) {
        return jsonResponse({
          dataPoints: [
            {
              name: 'users/me/dataTypes/exercise/dataPoints/ex-1',
              dataSource: {
                device: { displayName: 'Fitbit Charge 6', manufacturer: 'Fitbit', formFactor: 'FITNESS_BAND' },
                platform: 'FITBIT',
                recordingMethod: 'ACTIVE',
              },
              exercise: {
                interval: {
                  startTime: '2026-12-10T07:00:00Z',
                  startUtcOffset: '+00:00',
                  endTime: '2026-12-10T07:45:00Z',
                  endUtcOffset: '+00:00',
                },
                exerciseType: 'RUNNING',
                activeDuration: '2700s',
                metricsSummary: {
                  caloriesKcal: 460,
                  heartRateZoneDurations: {
                    lightTime: '300s',
                    moderateTime: '600s',
                    vigorousTime: '1200s',
                    peakTime: '600s',
                  },
                },
              },
            },
          ],
          nextPageToken: 'ex-page-2',
        });
      }
      return jsonResponse({
        dataPoints: [
          {
            name: 'users/me/dataTypes/exercise/dataPoints/ex-2',
            dataSource: {
              device: { displayName: 'Pixel Phone', formFactor: 'SMARTPHONE' },
              recordingMethod: 'MANUAL',
            },
            exercise: {
              interval: { startTime: '2026-12-09T18:00:00Z', endTime: '2026-12-09T18:30:00Z' },
              exerciseType: 'STRENGTH_TRAINING',
              activeDuration: '1800s',
              metricsSummary: {
                caloriesKcal: 210,
                timeInHeartRateZones: [
                  { zoneType: 'FAT_BURN', totalDuration: '1200s' },
                  { zoneType: 'CARDIO', totalDuration: '600s' },
                ],
              },
            },
          },
        ],
      });
    }

    if (url.includes('/dataTypes/heart-rate/dataPoints:dailyRollUp')) {
      return jsonResponse({
        rollupDataPoints: [
          {
            startTime: { date: { year: 2026, month: 12, day: 10 } },
            heartRate: { beatsPerMinuteAvg: 68, beatsPerMinuteMin: 49, beatsPerMinuteMax: 162 },
          },
        ],
      });
    }

    if (url.includes('/dataTypes/daily-resting-heart-rate/dataPoints')) {
      return jsonResponse({
        dataPoints: [
          {
            dataSource: { device: { displayName: 'Fitbit Charge 6', formFactor: 'FITNESS_BAND' } },
            dailyRestingHeartRate: { date: '2026-12-10', beatsPerMinute: '52' },
          },
          {
            dataSource: { device: { displayName: 'Fitbit Charge 6', formFactor: 'FITNESS_BAND' } },
            dailyRestingHeartRate: { date: '2026-12-09', beatsPerMinute: '55' },
          },
        ],
      });
    }

    if (url.includes('/dataTypes/daily-heart-rate-variability/dataPoints')) {
      // Only Dec 10 has HRV; Dec 9 only has RHR (must NOT invent HRV for Dec 9!)
      return jsonResponse({
        dataPoints: [
          {
            dataSource: { device: { displayName: 'Fitbit Charge 6', formFactor: 'FITNESS_BAND' } },
            dailyHeartRateVariability: {
              date: '2026-12-10',
              averageHeartRateVariabilityMilliseconds: 72.4,
            },
          },
        ],
      });
    }

    if (url.includes('/dataTypes/weight/dataPoints')) {
      return jsonResponse({
        dataPoints: [
          {
            dataSource: { device: { displayName: 'Withings Scale', formFactor: 'SCALE' } },
            weight: {
              sampleTime: { civilTime: '2026-12-10T07:10:00' },
              weightGrams: 72400,
            },
          },
        ],
      });
    }

    if (url.includes('/dataTypes/body-fat/dataPoints')) {
      // Dec 9 has ONLY body-fat without weight (must store weightKg: null!)
      return jsonResponse({
        dataPoints: [
          {
            dataSource: { device: { displayName: 'Withings Scale', formFactor: 'SCALE' } },
            bodyFat: {
              sampleTime: { civilTime: '2026-12-09T07:10:00' },
              percentage: 15.6,
            },
          },
        ],
      });
    }

    if (url.includes('/dataTypes/sleep/dataPoints:reconcile')) {
      return jsonResponse({
        dataPoints: [
          {
            dataSource: { device: { displayName: 'Fitbit Charge 6', formFactor: 'FITNESS_BAND' } },
            sleep: {
              type: 'STAGES',
              interval: {
                startTime: '2026-12-09T23:00:00Z',
                startUtcOffset: '+00:00',
                endTime: '2026-12-10T06:30:00Z',
                endUtcOffset: '+00:00',
              },
              summary: {
                stagesSummary: [
                  { stage: 'DEEP', totalDuration: '5400s' },
                  { stage: 'REM', totalDuration: '6000s' },
                  { stage: 'LIGHT', totalDuration: '14400s' },
                  { stage: 'AWAKE', totalDuration: '1200s' },
                ],
              },
            },
          },
          {
            dataSource: { device: { displayName: 'Pixel Phone', formFactor: 'SMARTPHONE' } },
            sleep: {
              type: 'CLASSIC',
              interval: {
                startTime: '2026-12-08T23:30:00Z',
                endTime: '2026-12-09T06:30:00Z',
              },
              summary: {
                stagesSummary: [
                  { stage: 'ASLEEP', totalDuration: '24000s' },
                  { stage: 'AWAKE', totalDuration: '1200s' },
                ],
              },
            },
          },
        ],
      });
    }

    if (url.includes('/dataTypes/nutrition-log/dataPoints')) {
      return jsonResponse({
        dataPoints: [
          {
            dataSource: { recordingMethod: 'MANUAL' },
            nutritionLog: {
              interval: { startTime: '2026-12-10T12:30:00Z', startUtcOffset: '0s' },
              nutrients: [
                { nutrient: 'ENERGY', quantity: { kcal: 1850 } },
                { nutrient: 'PROTEIN', quantity: { grams: 130 } },
                { nutrient: 'TOTAL_CARBOHYDRATE', quantity: { grams: 200 } },
                { nutrient: 'TOTAL_FAT', quantity: { grams: 55 } },
              ],
            },
          },
        ],
      });
    }

    if (url.includes('/dataTypes/hydration-log/dataPoints')) {
      return jsonResponse({
        dataPoints: [
          {
            dataSource: {
              device: { displayName: 'Pixel Phone', formFactor: 'SMARTPHONE' },
              recordingMethod: 'MANUAL',
            },
            hydrationLog: {
              interval: { startTime: '2026-12-10T15:00:00Z', startUtcOffset: '0s' },
              amountConsumed: { milliliters: 2500 },
            },
          },
        ],
      });
    }

    throw new Error(`Unexpected URL in mockFetch: ${url}`);
  };

  const { report, writePlan } = await runGoogleHealthApiSync({
    uid: 'uid_alpha',
    initialAccessToken: 'tok_initial',
    grantedScopes: [SCOPE_ACTIVITY, SCOPE_HEALTH_METRICS, SCOPE_SLEEP, SCOPE_NUTRITION],
    existingStore: makeEmptyStore('uid_alpha'),
    days: 30,
    timeZone: 'UTC',
    fetchFn: mockFetch,
    now: new Date('2026-12-10T18:00:00Z'),
  });

  assert.equal(report.success, true);
  assert.ok(report.syncedAt);
  assert.equal(report.pairedDevicesSupported, false); // settings.readonly not granted

  // Verify every dailyRollUp call enforces pageSize <= 90
  const rollupCalls = seenCalls.filter((c) => c.url.includes(':dailyRollUp'));
  assert.ok(rollupCalls.length > 0);
  for (const call of rollupCalls) {
    const pageSize = (call.body as { pageSize?: number })?.pageSize ?? 0;
    assert.ok(pageSize > 0 && pageSize <= MAX_ROLLUP_PAGE_SIZE && pageSize <= 90);
  }

  // Verify 30-day chunking fired for total-calories (>14d limit => 3 chunks x 2 families = 6 calls)
  const calorieCalls = seenCalls.filter((c) => c.url.includes('total-calories'));
  assert.equal(calorieCalls.length, 6);
  const famUsed = new Set(calorieCalls.map((c) => (c.body as { dataSourceFamily?: string })?.dataSourceFamily));
  assert.ok(famUsed.has(WEARABLE_FAMILY));
  assert.ok(famUsed.has(ALL_SOURCES_FAMILY));

  // Verify pagination fetched both exercise workouts and parsed heartRateZoneDurations + fallback
  assert.equal(writePlan.workouts.length, 2);
  const runWorkout = writePlan.workouts.find((w) => w.data.category === 'Running')!.data;
  assert.equal(runWorkout.durationMin, 45);
  assert.equal(runWorkout.zone1Min, 5);
  assert.equal(runWorkout.zone2Min, 10);
  assert.equal(runWorkout.zone4Min, 20);
  assert.equal(runWorkout.zone5Min, 10);
  assert.match(runWorkout.sourceDetail ?? '', /^wearable:/);

  const manualExWorkout = writePlan.workouts.find((w) => w.data.category === 'Strength')!.data;
  assert.equal(manualExWorkout.zone2Min, 20);
  assert.equal(manualExWorkout.zone4Min, 10);
  assert.match(manualExWorkout.sourceDetail ?? '', /^manual_google_health:/);

  // Verify Dec 9 healthMetric has real RHR (55) and null HRV (NOT fabricated!), Incomplete readiness
  const dec9Health = writePlan.healthMetrics.find((h) => h.docId === '2026-12-09')!.data;
  assert.equal(dec9Health.rhrBpm, 55);
  assert.equal(dec9Health.hrvMs, null);
  assert.equal(dec9Health.recoveryScore, null);
  assert.equal(dec9Health.readinessState, 'Incomplete');

  // Verify Dec 10 healthMetric has both HRV (72) + RHR (52) + Sleep -> real recovery score
  const dec10Health = writePlan.healthMetrics.find((h) => h.docId === '2026-12-10')!.data;
  assert.equal(dec10Health.hrvMs, 72);
  assert.equal(dec10Health.rhrBpm, 52);
  assert.ok(dec10Health.recoveryScore !== null && dec10Health.recoveryScore > 50);

  // Verify Dec 10 sleep has stages, while Dec 9 CLASSIC sleep has 0 stages and 400 min duration
  const dec10Sleep = writePlan.sleepRecords.find((s) => s.docId === '2026-12-10')!.data;
  assert.equal(dec10Sleep.deepMinutes, 90);
  assert.equal(dec10Sleep.remMinutes, 100);
  assert.equal(dec10Sleep.lightMinutes, 240);
  assert.equal(dec10Sleep.sleepActualMinutes, 430);

  const dec9Sleep = writePlan.sleepRecords.find((s) => s.docId === '2026-12-09')!.data;
  assert.equal(dec9Sleep.deepMinutes, 0);
  assert.equal(dec9Sleep.remMinutes, 0);
  assert.equal(dec9Sleep.lightMinutes, 0);
  assert.equal(dec9Sleep.sleepActualMinutes, 400);

  // Verify Dec 9 body measurement has null weightKg and real bodyFatPct
  const dec9Body = writePlan.bodyMeasurements.find((b) => b.docId === '2026-12-09')!.data;
  assert.equal(dec9Body.weightKg, null);
  assert.equal(dec9Body.bodyFatPct, 15.6);

  // Verify nutrition (from nutrients[]) + hydration (from amountConsumed.milliliters) merged cleanly for Dec 10
  const dec10Nut = writePlan.nutritionLogs.find((n) => n.docId === '2026-12-10')!.data;
  assert.equal(dec10Nut.calories, 1850);
  assert.equal(dec10Nut.proteinGrams, 130);
  assert.equal(dec10Nut.carbsGrams, 200);
  assert.equal(dec10Nut.fatGrams, 55);
  assert.equal(dec10Nut.hydrationMl, 2500);

  // Verify wearable preference, chunk deduplication, and TDEE totalEnergyKcal vs activeCalories: null
  const dec9Activity = writePlan.activityLogs.find((a) => a.docId === '2026-12-09')!.data;
  assert.equal(dec9Activity.steps, 4200);
  assert.equal(dec9Activity.activeCalories, null);
  assert.equal(dec9Activity.totalEnergyKcal, null);
  assert.equal(dec9Activity.sourceDetail, 'non-wearable: Google Health All Sources');

  assert.match(dec10Health.notes, /Daily HR avg 68 bpm \(min 49, max 162\)/);

  const dec10Activity = writePlan.activityLogs.find((a) => a.docId === '2026-12-10')!.data;
  assert.equal(dec10Activity.steps, 9500);
  assert.equal(dec10Activity.activeCalories, null);
  assert.equal(dec10Activity.totalEnergyKcal, 2450);
  assert.equal(dec10Activity.activeMinutes, 45);
  assert.equal(dec10Activity.sourceDetail, 'wearable: Google Health Wearables');
  assert.equal(dec10Activity.provenanceOrigin, 'google_health_wearable');
  assert.equal(dec10Activity.verificationStatus, 'verified_wearable');

  assert.equal(dec9Activity.provenanceOrigin, 'google_health_other');
  assert.equal(dec9Activity.verificationStatus, 'imported_non_wearable');

  assert.equal(dec10Sleep.provenanceOrigin, 'google_health_wearable');
  assert.equal(dec10Sleep.verificationStatus, 'verified_wearable');

  assert.equal(dec10Health.provenanceOrigin, 'google_health_wearable');
  assert.equal(dec10Health.verificationStatus, 'verified_wearable');

  assert.equal(manualExWorkout.provenanceOrigin, 'google_health_manual');
  assert.equal(manualExWorkout.verificationStatus, 'user_logged');
});

test('planFirestoreSyncWrites prevents duplicate writes and preserves manual records without overwriting', () => {
  const existing = makeEmptyStore('uid_dup');
  existing.sleepRecords.push({
    uid: 'uid_dup',
    date: '2026-12-10',
    source: 'manual',
    deepMinutes: 100,
    remMinutes: 110,
    lightMinutes: 250,
    awakeMinutes: 10,
    efficiencyPct: 96,
    sleepActualMinutes: 460,
    sleepPerformancePct: 96,
  });
  existing.activityLogs.push({
    uid: 'uid_dup',
    date: '2026-12-10',
    source: 'google_health',
    steps: 8500,
    activeCalories: null,
    totalEnergyKcal: 2100,
    strainScore: 10.2,
    activeMinutes: 35,
    sourceDetail: 'wearable: Google Health Wearables',
  });
  existing.workouts.push({
    id: 'wo_manual_1',
    uid: 'uid_dup',
    date: '2026-12-10',
    source: 'manual',
    title: 'Manual Gym Lift',
    category: 'Strength',
    durationMin: 60,
    zone1Min: 15,
    zone2Min: 30,
    zone3Min: 15,
    zone4Min: 0,
    zone5Min: 0,
    strainScore: 11.4,
    caloriesBurned: 420,
  });

  const plan = planFirestoreSyncWrites(existing, {
    healthMetrics: [],
    sleepRecords: [
      // Incoming google_health sleep for same date MUST NOT overwrite manual record
      {
        uid: 'uid_dup',
        date: '2026-12-10',
        source: 'google_health',
        deepMinutes: 70,
        remMinutes: 80,
        lightMinutes: 200,
        awakeMinutes: 20,
        efficiencyPct: 90,
        sleepActualMinutes: 350,
        sleepPerformancePct: 73,
      },
    ],
    activityLogs: [
      // Identical google_health record -> should be skipped as unchanged (no duplicate/no-op write!)
      { ...existing.activityLogs[0] },
    ],
    workouts: [
      {
        id: 'gh_ex_abc123',
        uid: 'uid_dup',
        date: '2026-12-10',
        source: 'google_health',
        title: 'Running',
        category: 'Running',
        durationMin: 30,
        zone1Min: 0,
        zone2Min: 0,
        zone3Min: 0,
        zone4Min: 0,
        zone5Min: 0,
        strainScore: 5.3,
        caloriesBurned: 300,
      },
    ],
    nutritionLogs: [],
    bodyMeasurements: [],
  });

  assert.equal(plan.sleepRecords.length, 0);
  assert.equal(plan.counts.skippedManual, 1);
  assert.equal(plan.activityLogs.length, 0);
  assert.equal(plan.counts.unchanged, 1);
  assert.equal(plan.workouts.length, 1);
  assert.equal(plan.counts.created, 1);
});

test('retries with refreshed token on HTTP 401 and fails honestly when API returns 403/429 or empty responses', async () => {
  let refreshCalls = 0;
  let stepsAttempts = 0;

  const refreshFetch: FetchLike = async (url, init) => {
    const authHeader = (init?.headers as Record<string, string>)?.Authorization;
    if (url.includes('steps')) {
      stepsAttempts += 1;
      if (authHeader === 'Bearer expired_tok') {
        return jsonResponse({ error: { message: 'Token expired' } }, 401);
      }
      return jsonResponse({ rollupDataPoints: [] });
    }
    return jsonResponse({ rollupDataPoints: [], dataPoints: [] });
  };

  // Partial scope (only activity), empty data, plus 401 -> token refresh succeeds
  const { report: emptyReport } = await runGoogleHealthApiSync({
    uid: 'uid_refresh',
    initialAccessToken: 'expired_tok',
    grantedScopes: [SCOPE_ACTIVITY],
    existingStore: makeEmptyStore('uid_refresh'),
    days: 7,
    onUnauthorizedRefresh: async () => {
      refreshCalls += 1;
      return { accessToken: 'fresh_tok', grantedScopes: [SCOPE_ACTIVITY] };
    },
    fetchFn: refreshFetch,
  });

  assert.equal(refreshCalls, 1);
  assert.ok(stepsAttempts >= 2);
  assert.equal(emptyReport.refreshedAccessToken, true);
  assert.equal(emptyReport.success, true);
  assert.equal(emptyReport.writeCounts.retrievedTotal, 0);
  assert.ok(emptyReport.missingPermissionMetrics.includes('Sleep Duration & Stages'));
  assert.ok(emptyReport.missingPermissionMetrics.includes('Resting Heart Rate'));

  // API error (429 rate limit) MUST mark success = false and syncedAt = null
  const rateLimitFetch: FetchLike = async (url) => {
    if (url.includes('steps')) {
      return jsonResponse({ error: { message: 'Quota exceeded' } }, 429);
    }
    return jsonResponse({ rollupDataPoints: [], dataPoints: [] });
  };

  const { report: failedReport } = await runGoogleHealthApiSync({
    uid: 'uid_err',
    initialAccessToken: 'tok_ok',
    grantedScopes: [SCOPE_ACTIVITY],
    existingStore: makeEmptyStore('uid_err'),
    days: 7,
    fetchFn: rateLimitFetch,
  });

  assert.equal(failedReport.success, false);
  assert.equal(failedReport.syncedAt, null);
  assert.ok(failedReport.errors.length >= 1);
  assert.equal(
    failedReport.metricStatuses.find((m) => m.key === 'steps')?.status,
    'error'
  );
});

test('conditional pairedDevices executes only when googlehealth.settings.readonly is granted', async () => {
  const fetchWithSettings: FetchLike = async (url) => {
    if (url.endsWith('/users/me/pairedDevices')) {
      return jsonResponse({
        pairedDevices: [
          {
            deviceDisplayName: 'Google Pixel Watch 3',
            manufacturer: 'Google',
            model: 'Pixel Watch 3',
            deviceFormFactor: 'WATCH',
            lastSyncTime: '2026-12-10T17:45:00Z',
          },
        ],
      });
    }
    return jsonResponse({ rollupDataPoints: [], dataPoints: [] });
  };

  const { report } = await runGoogleHealthApiSync({
    uid: 'uid_settings',
    initialAccessToken: 'tok_ok',
    grantedScopes: [SCOPE_SETTINGS],
    existingStore: makeEmptyStore('uid_settings'),
    days: 7,
    fetchFn: fetchWithSettings,
  });

  assert.equal(report.pairedDevicesSupported, true);
  assert.equal(report.devicesObserved.length, 1);
  assert.equal(report.devicesObserved[0].displayName, 'Google Pixel Watch 3');
});

test('sync outcome metadata remains strictly isolated per authenticated Firebase UID', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fitweb-sync-iso-'));
  const storePath = path.join(tmpDir, 'connections.json');
  const prevKey = process.env['GOOGLE_HEALTH_TOKEN_ENCRYPTION_KEY'];
  const prevCid = process.env['GOOGLE_HEALTH_CLIENT_ID'];
  const prevSec = process.env['GOOGLE_HEALTH_CLIENT_SECRET'];
  process.env['GOOGLE_HEALTH_TOKEN_ENCRYPTION_KEY'] = 'test_encryption_key_32_bytes_long!';
  process.env['GOOGLE_HEALTH_CLIENT_ID'] = 'cid';
  process.env['GOOGLE_HEALTH_CLIENT_SECRET'] = 'csec';

  try {
    saveVerifiedGoogleHealthConnection(
      {
        uid: 'uid_user_1',
        accessToken: 'acc_1',
        refreshToken: 'ref_1',
        expiresInSec: 3600,
        grantedScopes: [SCOPE_ACTIVITY],
        healthUserId: 'gh_1',
        legacyFitbitUserId: null,
      },
      storePath
    );
    saveGoogleHealthSyncOutcome(
      {
        uid: 'uid_user_1',
        summary: {
          success: true,
          syncedAt: '2026-12-10T18:00:00.000Z',
          startDate: '2026-12-04',
          endDate: '2026-12-10',
          windowDays: 7,
          timeZone: 'UTC',
          retrievedTotal: 4,
          created: 4,
          updated: 0,
          unchanged: 0,
          skippedManual: 0,
          availableMetrics: ['Daily Steps'],
          unavailableMetrics: [],
          missingPermissionMetrics: [],
          provenanceSummary: {
            wearableRecords: 4,
            otherGoogleHealthRecords: 0,
            manualGoogleHealthRecords: 0,
            distinctDevicesObserved: 1,
          },
          devicesObserved: [],
          pairedDevicesSupported: false,
          pairedDevicesNote: 'Note',
          warnings: [],
          errors: [],
        },
      },
      storePath
    );

    const status1 = getGoogleHealthUserStatus('uid_user_1', storePath);
    const status2 = getGoogleHealthUserStatus('uid_user_2', storePath);
    assert.equal(status1.lastSyncedAt, '2026-12-10T18:00:00.000Z');
    assert.equal(status1.lastSyncSummary?.retrievedTotal, 4);
    assert.equal(status2.status, 'disconnected');
    assert.equal(status2.lastSyncedAt, null);
    assert.equal(status2.lastSyncSummary, null);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    process.env['GOOGLE_HEALTH_TOKEN_ENCRYPTION_KEY'] = prevKey;
    process.env['GOOGLE_HEALTH_CLIENT_ID'] = prevCid;
    process.env['GOOGLE_HEALTH_CLIENT_SECRET'] = prevSec;
  }
});

test('simultaneous HTTP 401 responses share one single-flight refresh, retry once, and clear lock on failure', async () => {
  let refreshCount = 0;
  let totalCalls = 0;

  const parallel401Fetch: FetchLike = async (_url, init) => {
    totalCalls += 1;
    const authHeader = (init?.headers as Record<string, string>)?.Authorization;
    if (authHeader === 'Bearer expired_parallel') {
      return jsonResponse({ error: { message: 'Expired' } }, 401);
    }
    return jsonResponse({ rollupDataPoints: [], dataPoints: [] });
  };

  const { report: okReport } = await runGoogleHealthApiSync({
    uid: 'uid_parallel_401',
    initialAccessToken: 'expired_parallel',
    grantedScopes: [SCOPE_ACTIVITY, SCOPE_HEALTH_METRICS, SCOPE_SLEEP, SCOPE_NUTRITION],
    existingStore: makeEmptyStore('uid_parallel_401'),
    days: 7,
    onUnauthorizedRefresh: async () => {
      refreshCount += 1;
      await new Promise((resolve) => setTimeout(resolve, 15));
      return {
        accessToken: 'fresh_parallel',
        grantedScopes: [SCOPE_ACTIVITY, SCOPE_HEALTH_METRICS, SCOPE_SLEEP, SCOPE_NUTRITION],
      };
    },
    fetchFn: parallel401Fetch,
  });

  assert.equal(refreshCount, 1);
  assert.equal(okReport.refreshedAccessToken, true);
  assert.equal(okReport.success, true);
  assert.ok(totalCalls >= 10);

  // When refresh rejects or fails, lock must clear and parallel requests must fail safely without retrying infinitely
  let failedRefreshCalls = 0;
  let always401Attempts = 0;
  const always401Fetch: FetchLike = async () => {
    always401Attempts += 1;
    return jsonResponse({ error: { message: 'Invalid grant' } }, 401);
  };

  const { report: errReport } = await runGoogleHealthApiSync({
    uid: 'uid_parallel_401_fail',
    initialAccessToken: 'expired_parallel',
    grantedScopes: [SCOPE_ACTIVITY, SCOPE_HEALTH_METRICS],
    existingStore: makeEmptyStore('uid_parallel_401_fail'),
    days: 7,
    onUnauthorizedRefresh: async () => {
      failedRefreshCalls += 1;
      await new Promise((resolve) => setTimeout(resolve, 10));
      throw new Error('Refresh token revoked');
    },
    fetchFn: always401Fetch,
  });

  assert.equal(failedRefreshCalls, 1);
  assert.equal(errReport.success, false);
  assert.equal(errReport.syncedAt, null);
  assert.ok(errReport.errors.length >= 1);
  // Exactly 13 single-attempt requests across 9 metrics (0 retries after failed refresh)
  assert.equal(always401Attempts, 13);
});

test('deduplicates overlapping daily rollup records across chunks and pages without double counting', async () => {
  const fetchWithOverlap: FetchLike = async (url, init) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const fam = body?.dataSourceFamily;

    if (url.includes('/dataTypes/steps/dataPoints:dailyRollUp')) {
      if (fam === WEARABLE_FAMILY) {
        return jsonResponse({
          rollupDataPoints: [
            { startTime: { date: { year: 2026, month: 12, day: 10 } }, steps: { countSum: '9500' } },
          ],
        });
      }
      return jsonResponse({
        rollupDataPoints: [
          { startTime: { date: { year: 2026, month: 12, day: 10 } }, steps: { countSum: '10100' } },
          { startTime: { date: { year: 2026, month: 12, day: 8 } }, steps: { countSum: '3100' } },
        ],
      });
    }

    if (url.includes('/dataTypes/total-calories/dataPoints:dailyRollUp')) {
      return jsonResponse({
        rollupDataPoints: [
          { startTime: { date: { year: 2026, month: 12, day: 10 } }, totalCalories: { kcalSum: 2450 } },
        ],
      });
    }

    if (url.includes('/dataTypes/active-minutes/dataPoints:dailyRollUp')) {
      return jsonResponse({
        rollupDataPoints: [
          {
            startTime: { date: { year: 2026, month: 12, day: 10 } },
            activeMinutes: {
              activeMinutesRollupByActivityLevel: [
                { activityLevelType: 'MODERATE', totalDuration: '1800s' },
                { activityLevelType: 'VIGOROUS', totalDuration: '900s' },
              ],
            },
          },
        ],
      });
    }

    if (url.includes('/dataTypes/heart-rate/dataPoints:dailyRollUp')) {
      return jsonResponse({
        rollupDataPoints: [
          {
            startTime: { date: { year: 2026, month: 12, day: 10 } },
            heartRate: { beatsPerMinuteAvg: 66 },
          },
        ],
      });
    }

    return jsonResponse({ rollupDataPoints: [], dataPoints: [] });
  };

  const { report, writePlan } = await runGoogleHealthApiSync({
    uid: 'uid_chunk_dedup',
    initialAccessToken: 'tok',
    grantedScopes: [SCOPE_ACTIVITY, SCOPE_HEALTH_METRICS],
    existingStore: makeEmptyStore('uid_chunk_dedup'),
    days: 30,
    timeZone: 'UTC',
    fetchFn: fetchWithOverlap,
    now: new Date('2026-12-10T18:00:00Z'),
  });

  const dec10 = writePlan.activityLogs.find((a) => a.docId === '2026-12-10')!.data;
  assert.equal(dec10.steps, 9500);
  assert.equal(dec10.activeMinutes, 45);
  assert.equal(dec10.totalEnergyKcal, 2450);
  assert.equal(dec10.activeCalories, null);
  assert.equal(report.metricStatuses.find((m) => m.key === 'heart_rate')?.retrievedCount, 1);

  const dec8 = writePlan.activityLogs.find((a) => a.docId === '2026-12-08')!.data;
  assert.equal(dec8.steps, 3100);
  assert.equal(dec8.sourceDetail, 'non-wearable: Google Health All Sources');
});

test('handles Google Health API v4 CivilDateTime objects across weight, bodyFat, exercise, sleep, and nutrition without slice crash', async () => {
  const civilObj = { date: { year: 2026, month: 12, day: 10 }, time: { hours: 7, minutes: 10, seconds: 5 } };
  assert.equal(toLocalDateFromTimestamp(civilObj, '+05:30', 'UTC'), '2026-12-10');
  assert.equal(formatCivilTimestampToIso(civilObj), '2026-12-10T07:10:05');
  assert.equal(formatCivilTimestampToIso({ date: { year: 2026, month: 12, day: 9 } }), '2026-12-09');

  const civilObjectFetch: FetchLike = async (url) => {
    if (url.includes('/dataTypes/weight/dataPoints')) {
      return jsonResponse({
        dataPoints: [
          {
            dataSource: { device: { displayName: 'Smart Scale', formFactor: 'SCALE' } },
            weight: {
              sampleTime: {
                civilTime: { date: { year: 2026, month: 12, day: 10 }, time: { hours: 7, minutes: 10, seconds: 0 } },
                utcOffset: '19800s',
              },
              weightGrams: 71800,
            },
          },
        ],
      });
    }
    if (url.includes('/dataTypes/body-fat/dataPoints')) {
      return jsonResponse({
        dataPoints: [
          {
            dataSource: { device: { displayName: 'Smart Scale', formFactor: 'SCALE' } },
            bodyFat: {
              sampleTime: {
                civilTime: { date: { year: 2026, month: 12, day: 10 }, time: { hours: 7, minutes: 10, seconds: 0 } },
              },
              percentage: 14.9,
            },
          },
        ],
      });
    }
    if (url.includes('/dataTypes/exercise/dataPoints')) {
      return jsonResponse({
        dataPoints: [
          {
            dataSource: { device: { displayName: 'Pixel Watch 3', formFactor: 'WATCH' } },
            exercise: {
              interval: {
                civilStartTime: { date: { year: 2026, month: 12, day: 10 }, time: { hours: 6, minutes: 0, seconds: 0 } },
                civilEndTime: { date: { year: 2026, month: 12, day: 10 }, time: { hours: 6, minutes: 40, seconds: 0 } },
              },
              exerciseType: 'RUNNING',
              activeDuration: '2400s',
              metricsSummary: { caloriesKcal: 390 },
            },
          },
        ],
      });
    }
    if (url.includes('/dataTypes/sleep/dataPoints:reconcile')) {
      return jsonResponse({
        dataPoints: [
          {
            dataSource: { device: { displayName: 'Pixel Watch 3', formFactor: 'WATCH' } },
            sleep: {
              type: 'STAGES',
              interval: {
                civilStartTime: { date: { year: 2026, month: 12, day: 9 }, time: { hours: 23, minutes: 0, seconds: 0 } },
                civilEndTime: { date: { year: 2026, month: 12, day: 10 }, time: { hours: 6, minutes: 30, seconds: 0 } },
              },
              summary: {
                stagesSummary: [
                  { stage: 'DEEP', totalDuration: '5400s' },
                  { stage: 'REM', totalDuration: '5400s' },
                  { stage: 'LIGHT', totalDuration: '14400s' },
                ],
              },
            },
          },
        ],
      });
    }
    if (url.includes('/dataTypes/nutrition-log/dataPoints')) {
      return jsonResponse({
        dataPoints: [
          {
            dataSource: { recordingMethod: 'MANUAL' },
            nutritionLog: {
              interval: {
                civilStartTime: { date: { year: 2026, month: 12, day: 10 }, time: { hours: 13, minutes: 0, seconds: 0 } },
              },
              energy: { kcal: 1950 },
              protein: { grams: 140 },
            },
          },
        ],
      });
    }
    if (url.includes('/dataTypes/hydration-log/dataPoints')) {
      return jsonResponse({
        dataPoints: [
          {
            dataSource: { recordingMethod: 'MANUAL' },
            hydrationLog: {
              interval: {
                civilStartTime: { date: { year: 2026, month: 12, day: 10 }, time: { hours: 15, minutes: 30, seconds: 0 } },
              },
              amountConsumed: { milliliters: 1500 },
            },
          },
        ],
      });
    }
    return jsonResponse({ rollupDataPoints: [], dataPoints: [] });
  };

  const { report, writePlan } = await runGoogleHealthApiSync({
    uid: 'uid_civil_obj',
    initialAccessToken: 'tok_ok',
    grantedScopes: [SCOPE_ACTIVITY, SCOPE_HEALTH_METRICS, SCOPE_SLEEP, SCOPE_NUTRITION],
    existingStore: makeEmptyStore('uid_civil_obj'),
    days: 7,
    timeZone: 'Asia/Kolkata',
    fetchFn: civilObjectFetch,
    now: new Date('2026-12-10T18:00:00Z'),
  });

  assert.equal(report.success, true);
  assert.deepEqual(report.errors, []);
  assert.equal(writePlan.bodyMeasurements.length, 1);
  assert.equal(writePlan.bodyMeasurements[0].docId, '2026-12-10');
  assert.equal(writePlan.bodyMeasurements[0].data.weightKg, 71.8);
  assert.equal(writePlan.bodyMeasurements[0].data.bodyFatPct, 14.9);
  assert.equal(writePlan.workouts.length, 1);
  assert.equal(writePlan.sleepRecords.length, 1);
  assert.equal(writePlan.nutritionLogs.length, 1);
  assert.equal(writePlan.nutritionLogs[0].data.hydrationMl, 1500);
  for (const dev of report.devicesObserved) {
    assert.ok(dev.lastTimestamp === null || typeof dev.lastTimestamp === 'string');
  }
});


