import type {
  DailyBiometricRecord,
  HeartRateZoneMinutes,
  ReadinessState,
  RecoveryBreakdown,
  RecoveryInputs,
} from '../types/health.ts';
import type {
  ActivityLogDoc,
  BodyMeasurementDoc,
  CoachMessageDoc,
  DeviceConnectionDoc,
  HealthDataBundleInput,
  HealthMetricDoc,
  NutritionLogDoc,
  SleepRecordDoc,
  UserProfileRecord,
  WorkoutCategory,
  WorkoutRecordDoc,
} from '../services/firebase/validation.ts';

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function getReadinessState(score: number): ReadinessState {
  if (score >= 67) return 'Optimal';
  if (score >= 34) return 'Moderate';
  return 'Low';
}

/**
 * Transparent weighted recovery calculation:
 * - 45% HRV ratio relative to personal rolling baseline
 * - 30% Resting Heart Rate delta relative to personal baseline
 * - 25% Sleep performance percentage
 */
export function calculateRecoveryScore(input: RecoveryInputs): RecoveryBreakdown {
  const safeBaselineHrv = Math.max(1, input.baselineHrvMs);
  const hrvRatio = input.hrvMs / safeBaselineHrv;
  // Normalize 0.70..1.25 ratio onto 0..100 scale
  const hrvNormalized = clamp(((hrvRatio - 0.7) / 0.55) * 100, 0, 100);

  // Lower RHR vs baseline improves readiness; +6 bpm above baseline drops score sharply
  const rhrDeltaBpm = input.rhrBpm - input.baselineRhrBpm;
  const rhrNormalized = clamp(((6 - rhrDeltaBpm) / 12) * 100, 0, 100);

  const sleepNormalized = clamp(input.sleepPerformancePct, 0, 100);

  const hrvContribution = Math.round(hrvNormalized * 0.45);
  const rhrContribution = Math.round(rhrNormalized * 0.30);
  const sleepContribution = Math.round(sleepNormalized * 0.25);

  const score = clamp(
    Math.round(hrvNormalized * 0.45 + rhrNormalized * 0.30 + sleepNormalized * 0.25),
    1,
    100
  );

  const hrvDeltaPct = Math.round(((input.hrvMs - safeBaselineHrv) / safeBaselineHrv) * 100);

  return {
    score,
    readinessState: getReadinessState(score),
    hrvContribution,
    rhrContribution,
    sleepContribution,
    hrvDeltaPct,
    rhrDeltaBpm: Number(rhrDeltaBpm.toFixed(1)),
  };
}

/**
 * Transparent cardiovascular strain curve mapped to 0.0 - 21.0 scale.
 * Higher HR zones contribute exponentially more physiological load.
 */
export function calculateStrainScore(zones: HeartRateZoneMinutes): number {
  const weightedLoad =
    zones.zone1 * 0.06 +
    zones.zone2 * 0.14 +
    zones.zone3 * 0.28 +
    zones.zone4 * 0.52 +
    zones.zone5 * 0.85;

  if (weightedLoad <= 0) return 0;
  // Logarithmic saturation approaching 21.0
  const raw = 21 * (1 - Math.exp(-weightedLoad / 34));
  return Number(clamp(raw, 0, 21).toFixed(1));
}

export function calculateSleepPerformance(
  actualMinutes: number,
  targetMinutes: number,
  efficiencyPct: number
): number {
  const safeTarget = Math.max(60, targetMinutes);
  const durationPct = clamp((actualMinutes / safeTarget) * 100, 0, 105);
  const safeEfficiency = clamp(efficiencyPct, 50, 100);
  // 80% duration sufficiency + 20% sleep efficiency
  return clamp(Math.round(durationPct * 0.8 + safeEfficiency * 0.2), 0, 100);
}

export const DEMO_DATASET_DAYS = 7;

export const DEMO_PROFILE_RECORD: UserProfileRecord = {
  uid: 'demonstration',
  displayName: 'Demonstration Sample Athlete',
  email: 'sample@fitweb.demo',
  baselineHrvMs: 66,
  baselineRhrBpm: 54,
  sleepTargetMinutes: 480,
  dailyCalorieTarget: 2450,
  preferredUnitSystem: 'metric',
};

interface RawDemoSeed {
  date: string;
  label: string;
  hrvMs: number;
  rhrBpm: number;
  deepMinutes: number;
  remMinutes: number;
  lightMinutes: number;
  awakeMinutes: number;
  efficiencyPct: number;
  zones: HeartRateZoneMinutes;
  activeCalories: number;
  totalEnergyKcal: number;
  activeMinutes: number;
  steps: number;
  workoutTitle: string | null;
  workoutCategory: WorkoutCategory | null;
  workoutCalories: number;
  nutritionCalories: number;
  proteinGrams: number;
  carbsGrams: number;
  fatGrams: number;
  hydrationMl: number;
  weightKg: number;
  bodyFatPct: number;
  waistCm: number;
  notes: string;
}

const RAW_DEMO_SEEDS_7D: RawDemoSeed[] = [
  {
    date: '2026-12-07',
    label: 'Dec 7',
    hrvMs: 74,
    rhrBpm: 51,
    deepMinutes: 94,
    remMinutes: 110,
    lightMinutes: 256,
    awakeMinutes: 14,
    efficiencyPct: 95,
    zones: { zone1: 18, zone2: 20, zone3: 10, zone4: 4, zone5: 0 },
    activeCalories: 590,
    totalEnergyKcal: 2390,
    activeMinutes: 68,
    steps: 10240,
    workoutTitle: 'Lower Body Power & Core',
    workoutCategory: 'Strength',
    workoutCalories: 440,
    nutritionCalories: 2510,
    proteinGrams: 168,
    carbsGrams: 288,
    fatGrams: 76,
    hydrationMl: 2950,
    weightKg: 73.8,
    bodyFatPct: 15.2,
    waistCm: 80.8,
    notes: 'Morning fasted check-in',
  },
  {
    date: '2026-12-08',
    label: 'Dec 8',
    hrvMs: 78,
    rhrBpm: 50,
    deepMinutes: 98,
    remMinutes: 114,
    lightMinutes: 262,
    awakeMinutes: 12,
    efficiencyPct: 96,
    zones: { zone1: 12, zone2: 16, zone3: 14, zone4: 10, zone5: 3 },
    activeCalories: 760,
    totalEnergyKcal: 2580,
    activeMinutes: 84,
    steps: 12480,
    workoutTitle: 'Threshold Track Intervals 6x800m',
    workoutCategory: 'Running',
    workoutCalories: 620,
    nutritionCalories: 2690,
    proteinGrams: 172,
    carbsGrams: 328,
    fatGrams: 77,
    hydrationMl: 3200,
    weightKg: 73.6,
    bodyFatPct: 15.1,
    waistCm: 80.6,
    notes: 'Peak readiness prior to track session',
  },
  {
    date: '2026-12-09',
    label: 'Dec 9',
    hrvMs: 67,
    rhrBpm: 53,
    deepMinutes: 84,
    remMinutes: 98,
    lightMinutes: 244,
    awakeMinutes: 22,
    efficiencyPct: 92,
    zones: { zone1: 16, zone2: 28, zone3: 6, zone4: 0, zone5: 0 },
    activeCalories: 520,
    totalEnergyKcal: 2330,
    activeMinutes: 62,
    steps: 9420,
    workoutTitle: 'Zone 2 Endurance Spin',
    workoutCategory: 'Cycling',
    workoutCalories: 410,
    nutritionCalories: 2420,
    proteinGrams: 160,
    carbsGrams: 275,
    fatGrams: 75,
    hydrationMl: 2850,
    weightKg: 73.5,
    bodyFatPct: 15.1,
    waistCm: 80.5,
    notes: 'Aerobic flush ride',
  },
  {
    date: '2026-12-10',
    label: 'Dec 10',
    hrvMs: 71,
    rhrBpm: 52,
    deepMinutes: 90,
    remMinutes: 106,
    lightMinutes: 250,
    awakeMinutes: 16,
    efficiencyPct: 94,
    zones: { zone1: 18, zone2: 12, zone3: 0, zone4: 0, zone5: 0 },
    activeCalories: 360,
    totalEnergyKcal: 2160,
    activeMinutes: 42,
    steps: 8650,
    workoutTitle: null,
    workoutCategory: null,
    workoutCalories: 0,
    nutritionCalories: 2280,
    proteinGrams: 155,
    carbsGrams: 250,
    fatGrams: 73,
    hydrationMl: 2750,
    weightKg: 73.3,
    bodyFatPct: 15.0,
    waistCm: 80.3,
    notes: 'Dedicated rest & light walking day',
  },
  {
    date: '2026-12-11',
    label: 'Dec 11',
    hrvMs: 73,
    rhrBpm: 51,
    deepMinutes: 92,
    remMinutes: 108,
    lightMinutes: 252,
    awakeMinutes: 15,
    efficiencyPct: 95,
    zones: { zone1: 10, zone2: 14, zone3: 12, zone4: 8, zone5: 2 },
    activeCalories: 680,
    totalEnergyKcal: 2490,
    activeMinutes: 76,
    steps: 11150,
    workoutTitle: 'Metabolic Conditioning & Sled',
    workoutCategory: 'HIIT',
    workoutCalories: 540,
    nutritionCalories: 2580,
    proteinGrams: 170,
    carbsGrams: 302,
    fatGrams: 77,
    hydrationMl: 3100,
    weightKg: 73.1,
    bodyFatPct: 14.9,
    waistCm: 80.2,
    notes: 'High-output conditioning block',
  },
  {
    date: '2026-12-12',
    label: 'Dec 12',
    hrvMs: 52,
    rhrBpm: 59,
    deepMinutes: 56,
    remMinutes: 68,
    lightMinutes: 206,
    awakeMinutes: 36,
    efficiencyPct: 85,
    zones: { zone1: 24, zone2: 6, zone3: 0, zone4: 0, zone5: 0 },
    activeCalories: 280,
    totalEnergyKcal: 2070,
    activeMinutes: 34,
    steps: 5840,
    workoutTitle: 'Recovery Mobility & Walk',
    workoutCategory: 'Mobility',
    workoutCalories: 160,
    nutritionCalories: 2140,
    proteinGrams: 148,
    carbsGrams: 230,
    fatGrams: 70,
    hydrationMl: 2300,
    weightKg: 72.9,
    bodyFatPct: 14.9,
    waistCm: 80.1,
    notes: 'Short sleep + post-HIIT fatigue',
  },
  {
    date: '2026-12-13',
    label: 'Dec 13',
    hrvMs: 48,
    rhrBpm: 60,
    deepMinutes: 54,
    remMinutes: 64,
    lightMinutes: 202,
    awakeMinutes: 38,
    efficiencyPct: 84,
    zones: { zone1: 14, zone2: 4, zone3: 0, zone4: 0, zone5: 0 },
    activeCalories: 240,
    totalEnergyKcal: 2020,
    activeMinutes: 28,
    steps: 5120,
    workoutTitle: null,
    workoutCategory: null,
    workoutCalories: 0,
    nutritionCalories: 2190,
    proteinGrams: 152,
    carbsGrams: 238,
    fatGrams: 70,
    hydrationMl: 2450,
    weightKg: 72.7,
    bodyFatPct: 14.8,
    waistCm: 79.9,
    notes: 'Autonomic suppression — recovery focus',
  },
];

export type DemoHealthMetric = Omit<HealthMetricDoc, 'source'> & { source: 'demonstration' };
export type DemoSleepRecord = Omit<SleepRecordDoc, 'source'> & { source: 'demonstration' };
export type DemoActivityLog = Omit<ActivityLogDoc, 'source'> & { source: 'demonstration' };
export type DemoWorkoutRecord = Omit<WorkoutRecordDoc, 'source'> & { source: 'demonstration' };
export type DemoNutritionLog = Omit<NutritionLogDoc, 'source'> & { source: 'demonstration' };
export type DemoBodyMeasurement = Omit<BodyMeasurementDoc, 'source'> & { source: 'demonstration' };

export interface DemoDashboardBundle extends HealthDataBundleInput {
  profile: UserProfileRecord;
  healthMetrics: DemoHealthMetric[];
  sleepRecords: DemoSleepRecord[];
  activityLogs: DemoActivityLog[];
  workouts: DemoWorkoutRecord[];
  nutritionLogs: DemoNutritionLog[];
  bodyMeasurements: DemoBodyMeasurement[];
  deviceConnection: DeviceConnectionDoc;
  coachMessages: CoachMessageDoc[];
}

let cachedDemoBundle: DemoDashboardBundle | null = null;

export function getDemoDashboardBundle(): DemoDashboardBundle {
  if (cachedDemoBundle) return cachedDemoBundle;

  const healthMetrics: DemoHealthMetric[] = [];
  const sleepRecords: DemoSleepRecord[] = [];
  const activityLogs: DemoActivityLog[] = [];
  const workouts: DemoWorkoutRecord[] = [];
  const nutritionLogs: DemoNutritionLog[] = [];
  const bodyMeasurements: DemoBodyMeasurement[] = [];

  RAW_DEMO_SEEDS_7D.forEach((seed, idx) => {
    const sleepActualMinutes = seed.deepMinutes + seed.remMinutes + seed.lightMinutes;
    const sleepPerformancePct = calculateSleepPerformance(
      sleepActualMinutes,
      DEMO_PROFILE_RECORD.sleepTargetMinutes,
      seed.efficiencyPct
    );
    const recovery = calculateRecoveryScore({
      hrvMs: seed.hrvMs,
      baselineHrvMs: DEMO_PROFILE_RECORD.baselineHrvMs,
      rhrBpm: seed.rhrBpm,
      baselineRhrBpm: DEMO_PROFILE_RECORD.baselineRhrBpm,
      sleepPerformancePct,
    });
    const strainScore = calculateStrainScore(seed.zones);

    healthMetrics.push({
      uid: DEMO_PROFILE_RECORD.uid,
      date: seed.date,
      source: 'demonstration',
      hrvMs: seed.hrvMs,
      rhrBpm: seed.rhrBpm,
      recoveryScore: recovery.score,
      readinessState: recovery.readinessState,
      notes: seed.notes,
    });

    sleepRecords.push({
      uid: DEMO_PROFILE_RECORD.uid,
      date: seed.date,
      source: 'demonstration',
      deepMinutes: seed.deepMinutes,
      remMinutes: seed.remMinutes,
      lightMinutes: seed.lightMinutes,
      awakeMinutes: seed.awakeMinutes,
      efficiencyPct: seed.efficiencyPct,
      sleepActualMinutes,
      sleepPerformancePct,
    });

    activityLogs.push({
      uid: DEMO_PROFILE_RECORD.uid,
      date: seed.date,
      source: 'demonstration',
      steps: seed.steps,
      activeCalories: seed.activeCalories,
      totalEnergyKcal: seed.totalEnergyKcal,
      strainScore,
      activeMinutes: seed.activeMinutes,
    });

    if (seed.workoutTitle && seed.workoutCategory) {
      const durationMin =
        seed.zones.zone1 +
        seed.zones.zone2 +
        seed.zones.zone3 +
        seed.zones.zone4 +
        seed.zones.zone5;
      workouts.push({
        id: `demo_wo_${idx + 1}`,
        uid: DEMO_PROFILE_RECORD.uid,
        date: seed.date,
        source: 'demonstration',
        title: seed.workoutTitle,
        category: seed.workoutCategory,
        durationMin,
        zone1Min: seed.zones.zone1,
        zone2Min: seed.zones.zone2,
        zone3Min: seed.zones.zone3,
        zone4Min: seed.zones.zone4,
        zone5Min: seed.zones.zone5,
        strainScore,
        caloriesBurned: seed.workoutCalories,
      });
    }

    nutritionLogs.push({
      uid: DEMO_PROFILE_RECORD.uid,
      date: seed.date,
      source: 'demonstration',
      calories: seed.nutritionCalories,
      proteinGrams: seed.proteinGrams,
      carbsGrams: seed.carbsGrams,
      fatGrams: seed.fatGrams,
      hydrationMl: seed.hydrationMl,
    });

    bodyMeasurements.push({
      uid: DEMO_PROFILE_RECORD.uid,
      date: seed.date,
      source: 'demonstration',
      weightKg: seed.weightKg,
      bodyFatPct: seed.bodyFatPct,
      waistCm: seed.waistCm,
      notes: seed.notes,
    });
  });

  cachedDemoBundle = {
    profile: DEMO_PROFILE_RECORD,
    healthMetrics,
    sleepRecords,
    activityLogs,
    workouts: [...workouts].sort((a, b) => b.date.localeCompare(a.date)),
    nutritionLogs,
    bodyMeasurements,
    deviceConnection: {
      uid: DEMO_PROFILE_RECORD.uid,
      provider: 'google_health',
      status: 'connected',
      lastSyncedAt: '2026-12-13T07:30:00Z',
      grantedScopesCount: 0,
    },
    coachMessages: [],
  };

  return cachedDemoBundle;
}

export const DEMO_SERIES_7D: DailyBiometricRecord[] = RAW_DEMO_SEEDS_7D.map((seed) => {
  const sleepActualMinutes = seed.deepMinutes + seed.remMinutes + seed.lightMinutes;
  const sleepPerformancePct = calculateSleepPerformance(
    sleepActualMinutes,
    DEMO_PROFILE_RECORD.sleepTargetMinutes,
    seed.efficiencyPct
  );
  const recovery = calculateRecoveryScore({
    hrvMs: seed.hrvMs,
    baselineHrvMs: DEMO_PROFILE_RECORD.baselineHrvMs,
    rhrBpm: seed.rhrBpm,
    baselineRhrBpm: DEMO_PROFILE_RECORD.baselineRhrBpm,
    sleepPerformancePct,
  });
  const strainScore = calculateStrainScore(seed.zones);
  const durationMin =
    seed.workoutTitle
      ? seed.zones.zone1 + seed.zones.zone2 + seed.zones.zone3 + seed.zones.zone4 + seed.zones.zone5
      : 0;

  return {
    date: seed.date,
    label: seed.label,
    source: 'demonstration',
    sourcesPresent: ['demonstration'],
    provenanceOrigin: 'demonstration',
    verificationStatus: 'demonstration',
    hrvMs: seed.hrvMs,
    baselineHrvMs: DEMO_PROFILE_RECORD.baselineHrvMs,
    rhrBpm: seed.rhrBpm,
    baselineRhrBpm: DEMO_PROFILE_RECORD.baselineRhrBpm,
    sleepActualMinutes,
    sleepTargetMinutes: DEMO_PROFILE_RECORD.sleepTargetMinutes,
    sleepStages: {
      deepMinutes: seed.deepMinutes,
      remMinutes: seed.remMinutes,
      lightMinutes: seed.lightMinutes,
      awakeMinutes: seed.awakeMinutes,
      efficiencyPct: seed.efficiencyPct,
    },
    sleepPerformancePct,
    recovery,
    strainScore,
    activeCalories: seed.activeCalories,
    totalEnergyKcal: seed.totalEnergyKcal,
    steps: seed.steps,
    workoutTitle: seed.workoutTitle,
    workoutDurationMin: durationMin,
    nutritionCalories: seed.nutritionCalories,
    proteinGrams: seed.proteinGrams,
    carbsGrams: seed.carbsGrams,
    fatGrams: seed.fatGrams,
    weightKg: seed.weightKg,
    bodyFatPct: seed.bodyFatPct,
    waistCm: seed.waistCm,
  };
});

export function formatMinutesAsHoursMinutes(totalMinutes: number): string {
  const hours = Math.floor(totalMinutes / 60);
  const mins = Math.round(totalMinutes % 60);
  return `${hours}h ${mins.toString().padStart(2, '0')}m`;
}
