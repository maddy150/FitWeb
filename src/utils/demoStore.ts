import {
  calculateRecoveryScore,
  calculateSleepPerformance,
  calculateStrainScore,
  getDemoDashboardBundle,
  type DemoActivityLog,
  type DemoBodyMeasurement,
  type DemoDashboardBundle,
  type DemoHealthMetric,
  type DemoNutritionLog,
  type DemoSleepRecord,
  type DemoWorkoutRecord,
} from './biometrics.ts';
import {
  DATE_PATTERN,
  sanitizeUserProfileInput,
  type UserProfileRecord,
  type WorkoutCategory,
} from '../services/firebase/validation.ts';

const VALID_WORKOUT_CATEGORIES: ReadonlySet<WorkoutCategory> = new Set([
  'Running',
  'Cycling',
  'Strength',
  'HIIT',
  'Mobility',
  'Rowing',
  'Other',
]);

export function isValidIsoCalendarDate(value: string): boolean {
  if (!DATE_PATTERN.test(value)) return false;
  const [yStr, mStr, dStr] = value.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  const d = Number(dStr);
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return false;
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

function assertValidCalendarDate(date: string): string {
  const trimmed = date.trim();
  if (!isValidIsoCalendarDate(trimmed)) {
    throw new Error('Enter a valid calendar date in YYYY-MM-DD format.');
  }
  return trimmed;
}

function assertFiniteRange(value: number, label: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    throw new Error(`${label} must be a number between ${min} and ${max}.`);
  }
  return value;
}

function sortByDateAsc<T extends { date: string }>(items: T[]): T[] {
  return [...items].sort((a, b) => a.date.localeCompare(b.date));
}

function sortWorkoutsDesc(items: DemoWorkoutRecord[]): DemoWorkoutRecord[] {
  return [...items].sort((a, b) => {
    const cmp = b.date.localeCompare(a.date);
    return cmp !== 0 ? cmp : b.id.localeCompare(a.id);
  });
}

export function createInitialDemoBundle(): DemoDashboardBundle {
  const seed = getDemoDashboardBundle();
  return {
    profile: { ...seed.profile },
    healthMetrics: seed.healthMetrics.map((m) => ({ ...m })),
    sleepRecords: seed.sleepRecords.map((s) => ({ ...s })),
    activityLogs: seed.activityLogs.map((a) => ({ ...a })),
    workouts: seed.workouts.map((w) => ({ ...w })),
    nutritionLogs: seed.nutritionLogs.map((n) => ({ ...n })),
    bodyMeasurements: seed.bodyMeasurements.map((b) => ({ ...b })),
    deviceConnection: { ...seed.deviceConnection },
    coachMessages: [...seed.coachMessages],
  };
}

export interface DemoHealthMetricInput {
  date: string;
  hrvMs: number;
  rhrBpm: number;
  notes?: string;
}

function buildDemoHealthMetricRecord(
  bundle: DemoDashboardBundle,
  input: DemoHealthMetricInput
): DemoHealthMetric {
  const date = assertValidCalendarDate(input.date);
  const hrvMs = Math.round(assertFiniteRange(input.hrvMs, 'HRV (ms)', 5, 300));
  const rhrBpm = Math.round(assertFiniteRange(input.rhrBpm, 'Resting HR (bpm)', 25, 160));
  const sleepOnDate = bundle.sleepRecords.find((s) => s.date === date);
  const sleepPerf = sleepOnDate?.sleepPerformancePct ?? 90;
  const recovery = calculateRecoveryScore({
    hrvMs,
    baselineHrvMs: bundle.profile.baselineHrvMs,
    rhrBpm,
    baselineRhrBpm: bundle.profile.baselineRhrBpm,
    sleepPerformancePct: sleepPerf,
  });

  return {
    uid: 'demonstration',
    date,
    source: 'demonstration',
    hrvMs,
    rhrBpm,
    recoveryScore: recovery.score,
    readinessState: recovery.readinessState,
    notes: (input.notes ?? '').trim().slice(0, 500),
  };
}

export function addDemoHealthMetric(
  bundle: DemoDashboardBundle,
  input: DemoHealthMetricInput
): DemoDashboardBundle {
  const date = assertValidCalendarDate(input.date);
  if (bundle.healthMetrics.some((m) => m.date === date)) {
    throw new Error(
      `A demonstration recovery record already exists for ${date}. Click Edit on that row to modify it.`
    );
  }
  const nextRecord = buildDemoHealthMetricRecord(bundle, input);
  return {
    ...bundle,
    healthMetrics: sortByDateAsc([...bundle.healthMetrics, nextRecord]),
  };
}

export function updateDemoHealthMetric(
  bundle: DemoDashboardBundle,
  originalDate: string,
  input: DemoHealthMetricInput
): DemoDashboardBundle {
  const nextDate = assertValidCalendarDate(input.date);
  if (!bundle.healthMetrics.some((m) => m.date === originalDate)) {
    throw new Error(`No demonstration recovery record found for ${originalDate}.`);
  }
  if (nextDate !== originalDate && bundle.healthMetrics.some((m) => m.date === nextDate)) {
    throw new Error(
      `A demonstration recovery record already exists for ${nextDate}. Choose a unique date.`
    );
  }
  const updated = buildDemoHealthMetricRecord(bundle, input);
  return {
    ...bundle,
    healthMetrics: sortByDateAsc(
      bundle.healthMetrics.map((m) => (m.date === originalDate ? updated : m))
    ),
  };
}

export function deleteDemoHealthMetric(
  bundle: DemoDashboardBundle,
  date: string
): DemoDashboardBundle {
  return {
    ...bundle,
    healthMetrics: bundle.healthMetrics.filter((m) => m.date !== date),
  };
}

export interface DemoSleepRecordInput {
  date: string;
  mode: 'stages' | 'duration_only';
  deepMinutes?: number;
  remMinutes?: number;
  lightMinutes?: number;
  totalMinutesOnly?: number;
  awakeMinutes?: number;
  efficiencyPct: number;
}

function recomputeHealthMetricsForDate(
  healthMetrics: DemoHealthMetric[],
  profile: UserProfileRecord,
  sleepRecords: DemoSleepRecord[],
  date: string
): DemoHealthMetric[] {
  const sleepOnDate = sleepRecords.find((s) => s.date === date);
  const sleepPerf = sleepOnDate?.sleepPerformancePct ?? 90;
  return healthMetrics.map((m) => {
    if (m.date !== date || m.hrvMs === null || m.rhrBpm === null) return m;
    const recovery = calculateRecoveryScore({
      hrvMs: m.hrvMs,
      baselineHrvMs: profile.baselineHrvMs,
      rhrBpm: m.rhrBpm,
      baselineRhrBpm: profile.baselineRhrBpm,
      sleepPerformancePct: sleepPerf,
    });
    return {
      ...m,
      recoveryScore: recovery.score,
      readinessState: recovery.readinessState,
    };
  });
}

function buildDemoSleepRecord(
  bundle: DemoDashboardBundle,
  input: DemoSleepRecordInput
): DemoSleepRecord {
  const date = assertValidCalendarDate(input.date);
  const awakeMinutes = Math.round(assertFiniteRange(input.awakeMinutes ?? 0, 'Awake (min)', 0, 480));
  const efficiencyPct = Math.round(assertFiniteRange(input.efficiencyPct, 'Efficiency (%)', 1, 100));

  let deepMinutes = 0;
  let remMinutes = 0;
  let lightMinutes = 0;
  let sleepActualMinutes = 0;

  if (input.mode === 'duration_only') {
    sleepActualMinutes = Math.round(
      assertFiniteRange(input.totalMinutesOnly ?? NaN, 'Total Sleep (min)', 1, 1440)
    );
  } else {
    deepMinutes = Math.round(assertFiniteRange(input.deepMinutes ?? 0, 'Deep Sleep (min)', 0, 600));
    remMinutes = Math.round(assertFiniteRange(input.remMinutes ?? 0, 'REM Sleep (min)', 0, 600));
    lightMinutes = Math.round(assertFiniteRange(input.lightMinutes ?? 0, 'Light Sleep (min)', 0, 900));
    sleepActualMinutes = deepMinutes + remMinutes + lightMinutes;
    if (sleepActualMinutes < 1 || sleepActualMinutes > 1440) {
      throw new Error('Total sleep across Deep, REM, and Light stages must be between 1 and 1440 minutes.');
    }
  }

  const sleepPerformancePct = calculateSleepPerformance(
    sleepActualMinutes,
    bundle.profile.sleepTargetMinutes,
    efficiencyPct
  );

  return {
    uid: 'demonstration',
    date,
    source: 'demonstration',
    deepMinutes,
    remMinutes,
    lightMinutes,
    awakeMinutes,
    efficiencyPct,
    sleepActualMinutes,
    sleepPerformancePct,
  };
}

export function addDemoSleepRecord(
  bundle: DemoDashboardBundle,
  input: DemoSleepRecordInput
): DemoDashboardBundle {
  const date = assertValidCalendarDate(input.date);
  if (bundle.sleepRecords.some((s) => s.date === date)) {
    throw new Error(
      `A demonstration sleep record already exists for ${date}. Click Edit on that row to modify it.`
    );
  }
  const nextRecord = buildDemoSleepRecord(bundle, input);
  const sleepRecords = sortByDateAsc([...bundle.sleepRecords, nextRecord]);
  return {
    ...bundle,
    sleepRecords,
    healthMetrics: recomputeHealthMetricsForDate(bundle.healthMetrics, bundle.profile, sleepRecords, date),
  };
}

export function updateDemoSleepRecord(
  bundle: DemoDashboardBundle,
  originalDate: string,
  input: DemoSleepRecordInput
): DemoDashboardBundle {
  const nextDate = assertValidCalendarDate(input.date);
  if (!bundle.sleepRecords.some((s) => s.date === originalDate)) {
    throw new Error(`No demonstration sleep record found for ${originalDate}.`);
  }
  if (nextDate !== originalDate && bundle.sleepRecords.some((s) => s.date === nextDate)) {
    throw new Error(
      `A demonstration sleep record already exists for ${nextDate}. Choose a unique date.`
    );
  }
  const updated = buildDemoSleepRecord(bundle, input);
  const sleepRecords = sortByDateAsc(
    bundle.sleepRecords.map((s) => (s.date === originalDate ? updated : s))
  );
  let healthMetrics = recomputeHealthMetricsForDate(
    bundle.healthMetrics,
    bundle.profile,
    sleepRecords,
    nextDate
  );
  if (nextDate !== originalDate) {
    healthMetrics = recomputeHealthMetricsForDate(
      healthMetrics,
      bundle.profile,
      sleepRecords,
      originalDate
    );
  }
  return {
    ...bundle,
    sleepRecords,
    healthMetrics,
  };
}

export function deleteDemoSleepRecord(
  bundle: DemoDashboardBundle,
  date: string
): DemoDashboardBundle {
  const sleepRecords = bundle.sleepRecords.filter((s) => s.date !== date);
  return {
    ...bundle,
    sleepRecords,
    healthMetrics: recomputeHealthMetricsForDate(bundle.healthMetrics, bundle.profile, sleepRecords, date),
  };
}

export interface DemoActivityLogInput {
  date: string;
  steps: number;
  activeCalories: number;
  activeMinutes?: number | null;
  strainScore: number;
}

function buildDemoActivityLog(input: DemoActivityLogInput): DemoActivityLog {
  const date = assertValidCalendarDate(input.date);
  const steps = Math.round(assertFiniteRange(input.steps, 'Daily Steps', 0, 150000));
  const activeCalories = Math.round(
    assertFiniteRange(input.activeCalories, 'Active Calories (kcal)', 0, 12000)
  );
  const strainScore = Number(
    assertFiniteRange(input.strainScore, 'Day Strain', 0, 21).toFixed(1)
  );
  const activeMinutes =
    input.activeMinutes !== undefined && input.activeMinutes !== null
      ? Math.round(assertFiniteRange(input.activeMinutes, 'Activity Minutes', 0, 1440))
      : undefined;

  return {
    uid: 'demonstration',
    date,
    source: 'demonstration',
    steps,
    activeCalories,
    strainScore,
    ...(activeMinutes !== undefined ? { activeMinutes } : {}),
  };
}

export function addDemoActivityLog(
  bundle: DemoDashboardBundle,
  input: DemoActivityLogInput
): DemoDashboardBundle {
  const date = assertValidCalendarDate(input.date);
  if (bundle.activityLogs.some((a) => a.date === date)) {
    throw new Error(
      `A demonstration activity log already exists for ${date}. Click Edit on that row to modify it.`
    );
  }
  const nextRecord = buildDemoActivityLog(input);
  return {
    ...bundle,
    activityLogs: sortByDateAsc([...bundle.activityLogs, nextRecord]),
  };
}

export function updateDemoActivityLog(
  bundle: DemoDashboardBundle,
  originalDate: string,
  input: DemoActivityLogInput
): DemoDashboardBundle {
  const nextDate = assertValidCalendarDate(input.date);
  if (!bundle.activityLogs.some((a) => a.date === originalDate)) {
    throw new Error(`No demonstration activity log found for ${originalDate}.`);
  }
  if (nextDate !== originalDate && bundle.activityLogs.some((a) => a.date === nextDate)) {
    throw new Error(
      `A demonstration activity log already exists for ${nextDate}. Choose a unique date.`
    );
  }
  const updated = buildDemoActivityLog(input);
  return {
    ...bundle,
    activityLogs: sortByDateAsc(
      bundle.activityLogs.map((a) => (a.date === originalDate ? updated : a))
    ),
  };
}

export function deleteDemoActivityLog(
  bundle: DemoDashboardBundle,
  date: string
): DemoDashboardBundle {
  return {
    ...bundle,
    activityLogs: bundle.activityLogs.filter((a) => a.date !== date),
  };
}

export interface DemoWorkoutInput {
  date: string;
  title: string;
  category: WorkoutCategory;
  durationMin?: number | null;
  zones?: {
    zone1: number;
    zone2: number;
    zone3: number;
    zone4: number;
    zone5: number;
  };
  caloriesBurned: number;
}

function buildDemoWorkout(id: string, input: DemoWorkoutInput): DemoWorkoutRecord {
  const date = assertValidCalendarDate(input.date);
  const title = input.title.trim().slice(0, 100);
  if (!title) {
    throw new Error('Workout title is required.');
  }
  const category: WorkoutCategory = VALID_WORKOUT_CATEGORIES.has(input.category)
    ? input.category
    : 'Other';

  const rawZ1 = input.zones?.zone1 ?? 0;
  const rawZ2 = input.zones?.zone2 ?? 0;
  const rawZ3 = input.zones?.zone3 ?? 0;
  const rawZ4 = input.zones?.zone4 ?? 0;
  const rawZ5 = input.zones?.zone5 ?? 0;

  let zone1Min = Math.round(assertFiniteRange(rawZ1, 'Zone 1 (min)', 0, 1440));
  let zone2Min = Math.round(assertFiniteRange(rawZ2, 'Zone 2 (min)', 0, 1440));
  let zone3Min = Math.round(assertFiniteRange(rawZ3, 'Zone 3 (min)', 0, 1440));
  let zone4Min = Math.round(assertFiniteRange(rawZ4, 'Zone 4 (min)', 0, 1440));
  let zone5Min = Math.round(assertFiniteRange(rawZ5, 'Zone 5 (min)', 0, 1440));

  const zoneSum = zone1Min + zone2Min + zone3Min + zone4Min + zone5Min;
  let durationMin: number;
  if (zoneSum > 0) {
    if (zoneSum > 1440) {
      throw new Error('Total workout duration across heart-rate zones cannot exceed 1440 minutes.');
    }
    durationMin =
      input.durationMin !== undefined &&
      input.durationMin !== null &&
      Number.isFinite(input.durationMin) &&
      input.durationMin > 0
        ? Math.round(assertFiniteRange(input.durationMin, 'Workout Duration (min)', 1, 1440))
        : zoneSum;
  } else {
    durationMin = Math.round(
      assertFiniteRange(input.durationMin ?? NaN, 'Workout Duration (min)', 1, 1440)
    );
    // Allocate direct duration input to Zone 2 aerobic base so strain curve stays realistic
    zone2Min = durationMin;
  }

  const caloriesBurned = Math.round(
    assertFiniteRange(input.caloriesBurned, 'Calories Burned', 0, 10000)
  );
  const strainScore = calculateStrainScore({
    zone1: zone1Min,
    zone2: zone2Min,
    zone3: zone3Min,
    zone4: zone4Min,
    zone5: zone5Min,
  });

  return {
    id,
    uid: 'demonstration',
    date,
    source: 'demonstration',
    title,
    category,
    durationMin,
    zone1Min,
    zone2Min,
    zone3Min,
    zone4Min,
    zone5Min,
    strainScore,
    caloriesBurned,
  };
}

export function addDemoWorkout(
  bundle: DemoDashboardBundle,
  input: DemoWorkoutInput
): DemoDashboardBundle {
  const existingIds = new Set(bundle.workouts.map((w) => w.id));
  let seq = bundle.workouts.length + 1;
  let id = `demo_wo_${seq}`;
  while (existingIds.has(id)) {
    seq += 1;
    id = `demo_wo_${seq}`;
  }
  const nextWorkout = buildDemoWorkout(id, input);
  return {
    ...bundle,
    workouts: sortWorkoutsDesc([...bundle.workouts, nextWorkout]),
  };
}

export function updateDemoWorkout(
  bundle: DemoDashboardBundle,
  workoutId: string,
  input: DemoWorkoutInput
): DemoDashboardBundle {
  if (!bundle.workouts.some((w) => w.id === workoutId)) {
    throw new Error('Selected demonstration workout record no longer exists.');
  }
  const updated = buildDemoWorkout(workoutId, input);
  return {
    ...bundle,
    workouts: sortWorkoutsDesc(
      bundle.workouts.map((w) => (w.id === workoutId ? updated : w))
    ),
  };
}

export function deleteDemoWorkout(
  bundle: DemoDashboardBundle,
  workoutId: string
): DemoDashboardBundle {
  return {
    ...bundle,
    workouts: bundle.workouts.filter((w) => w.id !== workoutId),
  };
}

export interface DemoNutritionLogInput {
  date: string;
  calories: number;
  proteinGrams: number;
  carbsGrams: number;
  fatGrams: number;
  hydrationMl: number;
}

function buildDemoNutritionLog(input: DemoNutritionLogInput): DemoNutritionLog {
  const date = assertValidCalendarDate(input.date);
  return {
    uid: 'demonstration',
    date,
    source: 'demonstration',
    calories: Math.round(assertFiniteRange(input.calories, 'Calories (kcal)', 0, 15000)),
    proteinGrams: Math.round(assertFiniteRange(input.proteinGrams, 'Protein (g)', 0, 1000)),
    carbsGrams: Math.round(assertFiniteRange(input.carbsGrams, 'Carbs (g)', 0, 2000)),
    fatGrams: Math.round(assertFiniteRange(input.fatGrams, 'Fat (g)', 0, 1000)),
    hydrationMl: Math.round(assertFiniteRange(input.hydrationMl, 'Hydration (ml)', 0, 20000)),
  };
}

export function addDemoNutritionLog(
  bundle: DemoDashboardBundle,
  input: DemoNutritionLogInput
): DemoDashboardBundle {
  const date = assertValidCalendarDate(input.date);
  if (bundle.nutritionLogs.some((n) => n.date === date)) {
    throw new Error(
      `A demonstration nutrition log already exists for ${date}. Click Edit on that row to modify it.`
    );
  }
  const nextRecord = buildDemoNutritionLog(input);
  return {
    ...bundle,
    nutritionLogs: sortByDateAsc([...bundle.nutritionLogs, nextRecord]),
  };
}

export function updateDemoNutritionLog(
  bundle: DemoDashboardBundle,
  originalDate: string,
  input: DemoNutritionLogInput
): DemoDashboardBundle {
  const nextDate = assertValidCalendarDate(input.date);
  if (!bundle.nutritionLogs.some((n) => n.date === originalDate)) {
    throw new Error(`No demonstration nutrition log found for ${originalDate}.`);
  }
  if (nextDate !== originalDate && bundle.nutritionLogs.some((n) => n.date === nextDate)) {
    throw new Error(
      `A demonstration nutrition log already exists for ${nextDate}. Choose a unique date.`
    );
  }
  const updated = buildDemoNutritionLog(input);
  return {
    ...bundle,
    nutritionLogs: sortByDateAsc(
      bundle.nutritionLogs.map((n) => (n.date === originalDate ? updated : n))
    ),
  };
}

export function deleteDemoNutritionLog(
  bundle: DemoDashboardBundle,
  date: string
): DemoDashboardBundle {
  return {
    ...bundle,
    nutritionLogs: bundle.nutritionLogs.filter((n) => n.date !== date),
  };
}

export interface DemoBodyMeasurementInput {
  date: string;
  weightKg: number;
  bodyFatPct?: number | null;
  waistCm?: number | null;
  notes?: string;
}

function buildDemoBodyMeasurement(input: DemoBodyMeasurementInput): DemoBodyMeasurement {
  const date = assertValidCalendarDate(input.date);
  const weightKg = Number(assertFiniteRange(input.weightKg, 'Weight (kg)', 20, 350).toFixed(1));
  const bodyFatPct =
    input.bodyFatPct !== undefined && input.bodyFatPct !== null
      ? Number(assertFiniteRange(input.bodyFatPct, 'Body Fat %', 2, 70).toFixed(1))
      : null;
  const waistCm =
    input.waistCm !== undefined && input.waistCm !== null
      ? Number(assertFiniteRange(input.waistCm, 'Waist (cm)', 30, 250).toFixed(1))
      : null;

  return {
    uid: 'demonstration',
    date,
    source: 'demonstration',
    weightKg,
    bodyFatPct,
    waistCm,
    notes: (input.notes ?? '').trim().slice(0, 500),
  };
}

export function addDemoBodyMeasurement(
  bundle: DemoDashboardBundle,
  input: DemoBodyMeasurementInput
): DemoDashboardBundle {
  const date = assertValidCalendarDate(input.date);
  if (bundle.bodyMeasurements.some((b) => b.date === date)) {
    throw new Error(
      `A demonstration body measurement already exists for ${date}. Click Edit on that row to modify it.`
    );
  }
  const nextRecord = buildDemoBodyMeasurement(input);
  return {
    ...bundle,
    bodyMeasurements: sortByDateAsc([...bundle.bodyMeasurements, nextRecord]),
  };
}

export function updateDemoBodyMeasurement(
  bundle: DemoDashboardBundle,
  originalDate: string,
  input: DemoBodyMeasurementInput
): DemoDashboardBundle {
  const nextDate = assertValidCalendarDate(input.date);
  if (!bundle.bodyMeasurements.some((b) => b.date === originalDate)) {
    throw new Error(`No demonstration body measurement found for ${originalDate}.`);
  }
  if (nextDate !== originalDate && bundle.bodyMeasurements.some((b) => b.date === nextDate)) {
    throw new Error(
      `A demonstration body measurement already exists for ${nextDate}. Choose a unique date.`
    );
  }
  const updated = buildDemoBodyMeasurement(input);
  return {
    ...bundle,
    bodyMeasurements: sortByDateAsc(
      bundle.bodyMeasurements.map((b) => (b.date === originalDate ? updated : b))
    ),
  };
}

export function deleteDemoBodyMeasurement(
  bundle: DemoDashboardBundle,
  date: string
): DemoDashboardBundle {
  return {
    ...bundle,
    bodyMeasurements: bundle.bodyMeasurements.filter((b) => b.date !== date),
  };
}

export function updateDemoProfile(
  bundle: DemoDashboardBundle,
  updates: Partial<UserProfileRecord>
): DemoDashboardBundle {
  if (
    updates.baselineHrvMs !== undefined &&
    (!Number.isFinite(updates.baselineHrvMs) ||
      updates.baselineHrvMs < 10 ||
      updates.baselineHrvMs > 250)
  ) {
    throw new Error('Baseline HRV (ms) must be a number between 10 and 250.');
  }
  if (
    updates.baselineRhrBpm !== undefined &&
    (!Number.isFinite(updates.baselineRhrBpm) ||
      updates.baselineRhrBpm < 30 ||
      updates.baselineRhrBpm > 120)
  ) {
    throw new Error('Baseline Resting HR (bpm) must be a number between 30 and 120.');
  }
  if (
    updates.sleepTargetMinutes !== undefined &&
    (!Number.isFinite(updates.sleepTargetMinutes) ||
      updates.sleepTargetMinutes < 240 ||
      updates.sleepTargetMinutes > 720)
  ) {
    throw new Error('Nightly Sleep Target (minutes) must be between 240 and 720.');
  }
  if (
    updates.dailyCalorieTarget !== undefined &&
    (!Number.isFinite(updates.dailyCalorieTarget) ||
      updates.dailyCalorieTarget < 800 ||
      updates.dailyCalorieTarget > 8000)
  ) {
    throw new Error('Daily Calorie Target (kcal) must be between 800 and 8000.');
  }

  const nextProfile = sanitizeUserProfileInput('demonstration', {
    ...bundle.profile,
    ...updates,
    email: bundle.profile.email,
  });

  const nextSleepRecords = bundle.sleepRecords.map((s) => ({
    ...s,
    sleepPerformancePct: calculateSleepPerformance(
      s.sleepActualMinutes,
      nextProfile.sleepTargetMinutes,
      s.efficiencyPct
    ),
  }));

  const sleepByDate = new Map(nextSleepRecords.map((s) => [s.date, s]));
  const nextHealthMetrics = bundle.healthMetrics.map((m) => {
    if (m.hrvMs === null || m.rhrBpm === null) return { ...m };
    const sleepPerf = sleepByDate.get(m.date)?.sleepPerformancePct ?? 90;
    const recovery = calculateRecoveryScore({
      hrvMs: m.hrvMs,
      baselineHrvMs: nextProfile.baselineHrvMs,
      rhrBpm: m.rhrBpm,
      baselineRhrBpm: nextProfile.baselineRhrBpm,
      sleepPerformancePct: sleepPerf,
    });
    return {
      ...m,
      recoveryScore: recovery.score,
      readinessState: recovery.readinessState,
    };
  });

  return {
    ...bundle,
    profile: nextProfile,
    sleepRecords: nextSleepRecords,
    healthMetrics: nextHealthMetrics,
  };
}

export function getLatestDateFromDemoBundle(bundle: DemoDashboardBundle): string | null {
  let latest: string | null = null;
  const check = (d: string) => {
    if (!latest || d > latest) latest = d;
  };
  bundle.healthMetrics.forEach((r) => check(r.date));
  bundle.sleepRecords.forEach((r) => check(r.date));
  bundle.activityLogs.forEach((r) => check(r.date));
  bundle.workouts.forEach((r) => check(r.date));
  bundle.nutritionLogs.forEach((r) => check(r.date));
  bundle.bodyMeasurements.forEach((r) => check(r.date));
  return latest;
}

function clampNum(val: unknown, min: number, max: number, fallback: number): number {
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function clampOptionalNum(val: unknown, min: number, max: number): number | null {
  if (val === null || val === undefined || val === '') return null;
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n)) return null;
  return Math.min(max, Math.max(min, n));
}

/**
 * Validates and sanitizes an untrusted client-submitted demoSnapshot payload for server RAG.
 * Strictly strips any personal UIDs/origins and forces source='demonstration' & uid='demonstration'.
 */
export function sanitizeDemoBundlePayload(raw: unknown): DemoDashboardBundle | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const hasKnownArrays =
    Array.isArray(obj.healthMetrics) ||
    Array.isArray(obj.sleepRecords) ||
    Array.isArray(obj.activityLogs) ||
    Array.isArray(obj.workouts) ||
    Array.isArray(obj.nutritionLogs) ||
    Array.isArray(obj.bodyMeasurements);
  if (!hasKnownArrays) return null;

  const base = createInitialDemoBundle();
  const rawProfile =
    obj.profile && typeof obj.profile === 'object'
      ? (obj.profile as Partial<UserProfileRecord>)
      : {};
  const profile = sanitizeUserProfileInput('demonstration', {
    displayName: typeof rawProfile.displayName === 'string' ? rawProfile.displayName : base.profile.displayName,
    email: base.profile.email,
    baselineHrvMs: rawProfile.baselineHrvMs ?? base.profile.baselineHrvMs,
    baselineRhrBpm: rawProfile.baselineRhrBpm ?? base.profile.baselineRhrBpm,
    sleepTargetMinutes: rawProfile.sleepTargetMinutes ?? base.profile.sleepTargetMinutes,
    dailyCalorieTarget: rawProfile.dailyCalorieTarget ?? base.profile.dailyCalorieTarget,
    preferredUnitSystem: rawProfile.preferredUnitSystem ?? base.profile.preferredUnitSystem,
  });

  const maxItems = 120;

  const rawSleep = Array.isArray(obj.sleepRecords) ? obj.sleepRecords.slice(0, maxItems) : [];
  const sleepMap = new Map<string, DemoSleepRecord>();
  for (const item of rawSleep) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    if (typeof r.date !== 'string' || !isValidIsoCalendarDate(r.date)) continue;
    const deepMinutes = Math.round(clampNum(r.deepMinutes, 0, 600, 0));
    const remMinutes = Math.round(clampNum(r.remMinutes, 0, 600, 0));
    const lightMinutes = Math.round(clampNum(r.lightMinutes, 0, 900, 0));
    const awakeMinutes = Math.round(clampNum(r.awakeMinutes, 0, 480, 0));
    const efficiencyPct = Math.round(clampNum(r.efficiencyPct, 1, 100, 90));
    const stageSum = deepMinutes + remMinutes + lightMinutes;
    const sleepActualMinutes =
      stageSum > 0
        ? Math.min(1440, stageSum)
        : Math.round(clampNum(r.sleepActualMinutes, 1, 1440, 0));
    if (sleepActualMinutes <= 0) continue;
    sleepMap.set(r.date, {
      uid: 'demonstration',
      date: r.date,
      source: 'demonstration',
      deepMinutes,
      remMinutes,
      lightMinutes,
      awakeMinutes,
      efficiencyPct,
      sleepActualMinutes,
      sleepPerformancePct: calculateSleepPerformance(
        sleepActualMinutes,
        profile.sleepTargetMinutes,
        efficiencyPct
      ),
    });
  }
  const sleepRecords = sortByDateAsc(Array.from(sleepMap.values()));

  const rawHealth = Array.isArray(obj.healthMetrics) ? obj.healthMetrics.slice(0, maxItems) : [];
  const hmMap = new Map<string, DemoHealthMetric>();
  for (const item of rawHealth) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    if (typeof r.date !== 'string' || !isValidIsoCalendarDate(r.date)) continue;
    const hrvMs = clampOptionalNum(r.hrvMs, 5, 300);
    const rhrBpm = clampOptionalNum(r.rhrBpm, 25, 160);
    if (hrvMs === null || rhrBpm === null) continue;
    const sleepPerf = sleepMap.get(r.date)?.sleepPerformancePct ?? 90;
    const rec = calculateRecoveryScore({
      hrvMs: Math.round(hrvMs),
      baselineHrvMs: profile.baselineHrvMs,
      rhrBpm: Math.round(rhrBpm),
      baselineRhrBpm: profile.baselineRhrBpm,
      sleepPerformancePct: sleepPerf,
    });
    hmMap.set(r.date, {
      uid: 'demonstration',
      date: r.date,
      source: 'demonstration',
      hrvMs: Math.round(hrvMs),
      rhrBpm: Math.round(rhrBpm),
      recoveryScore: rec.score,
      readinessState: rec.readinessState,
      notes: typeof r.notes === 'string' ? r.notes.trim().slice(0, 500) : '',
    });
  }
  const healthMetrics = sortByDateAsc(Array.from(hmMap.values()));

  const rawAct = Array.isArray(obj.activityLogs) ? obj.activityLogs.slice(0, maxItems) : [];
  const actMap = new Map<string, DemoActivityLog>();
  for (const item of rawAct) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    if (typeof r.date !== 'string' || !isValidIsoCalendarDate(r.date)) continue;
    const activeMinutes = clampOptionalNum(r.activeMinutes, 0, 1440);
    const totalEnergyKcal = clampOptionalNum(r.totalEnergyKcal, 0, 15000);
    actMap.set(r.date, {
      uid: 'demonstration',
      date: r.date,
      source: 'demonstration',
      steps: Math.round(clampNum(r.steps, 0, 150000, 0)),
      activeCalories: Math.round(clampNum(r.activeCalories, 0, 12000, 0)),
      ...(totalEnergyKcal !== null ? { totalEnergyKcal: Math.round(totalEnergyKcal) } : {}),
      strainScore: Number(clampNum(r.strainScore, 0, 21, 0).toFixed(1)),
      ...(activeMinutes !== null ? { activeMinutes: Math.round(activeMinutes) } : {}),
    });
  }
  const activityLogs = sortByDateAsc(Array.from(actMap.values()));

  const rawWorkouts = Array.isArray(obj.workouts) ? obj.workouts.slice(0, 200) : [];
  const workouts: DemoWorkoutRecord[] = [];
  rawWorkouts.forEach((item, idx) => {
    if (!item || typeof item !== 'object') return;
    const r = item as Record<string, unknown>;
    if (typeof r.date !== 'string' || !isValidIsoCalendarDate(r.date)) return;
    const title = typeof r.title === 'string' ? r.title.trim().slice(0, 100) : '';
    if (!title) return;
    const rawCat = typeof r.category === 'string' ? (r.category as WorkoutCategory) : 'Other';
    const category: WorkoutCategory = VALID_WORKOUT_CATEGORIES.has(rawCat) ? rawCat : 'Other';
    const zone1Min = Math.round(clampNum(r.zone1Min, 0, 1440, 0));
    const zone2Min = Math.round(clampNum(r.zone2Min, 0, 1440, 0));
    const zone3Min = Math.round(clampNum(r.zone3Min, 0, 1440, 0));
    const zone4Min = Math.round(clampNum(r.zone4Min, 0, 1440, 0));
    const zone5Min = Math.round(clampNum(r.zone5Min, 0, 1440, 0));
    const zoneSum = zone1Min + zone2Min + zone3Min + zone4Min + zone5Min;
    const durationMin = Math.round(clampNum(r.durationMin, 1, 1440, Math.max(1, zoneSum)));
    const strainZones = {
      zone1: zone1Min,
      zone2: zoneSum > 0 ? zone2Min : durationMin,
      zone3: zone3Min,
      zone4: zone4Min,
      zone5: zone5Min,
    };
    const id =
      typeof r.id === 'string' && /^[a-zA-Z0-9_-]{1,60}$/.test(r.id)
        ? r.id
        : `demo_wo_s_${idx + 1}`;
    workouts.push({
      id,
      uid: 'demonstration',
      date: r.date,
      source: 'demonstration',
      title,
      category,
      durationMin,
      zone1Min,
      zone2Min,
      zone3Min,
      zone4Min,
      zone5Min,
      strainScore: calculateStrainScore(strainZones),
      caloriesBurned: Math.round(clampNum(r.caloriesBurned, 0, 10000, 0)),
    });
  });

  const rawNutrition = Array.isArray(obj.nutritionLogs) ? obj.nutritionLogs.slice(0, maxItems) : [];
  const nutMap = new Map<string, DemoNutritionLog>();
  for (const item of rawNutrition) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    if (typeof r.date !== 'string' || !isValidIsoCalendarDate(r.date)) continue;
    nutMap.set(r.date, {
      uid: 'demonstration',
      date: r.date,
      source: 'demonstration',
      calories: Math.round(clampNum(r.calories, 0, 15000, 0)),
      proteinGrams: Math.round(clampNum(r.proteinGrams, 0, 1000, 0)),
      carbsGrams: Math.round(clampNum(r.carbsGrams, 0, 2000, 0)),
      fatGrams: Math.round(clampNum(r.fatGrams, 0, 1000, 0)),
      hydrationMl: Math.round(clampNum(r.hydrationMl, 0, 20000, 0)),
    });
  }
  const nutritionLogs = sortByDateAsc(Array.from(nutMap.values()));

  const rawBody = Array.isArray(obj.bodyMeasurements) ? obj.bodyMeasurements.slice(0, maxItems) : [];
  const bodyMap = new Map<string, DemoBodyMeasurement>();
  for (const item of rawBody) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    if (typeof r.date !== 'string' || !isValidIsoCalendarDate(r.date)) continue;
    const weightKg = clampOptionalNum(r.weightKg, 20, 350);
    if (weightKg === null) continue;
    const bodyFatPct = clampOptionalNum(r.bodyFatPct, 2, 70);
    const waistCm = clampOptionalNum(r.waistCm, 30, 250);
    bodyMap.set(r.date, {
      uid: 'demonstration',
      date: r.date,
      source: 'demonstration',
      weightKg: Number(weightKg.toFixed(1)),
      bodyFatPct: bodyFatPct !== null ? Number(bodyFatPct.toFixed(1)) : null,
      waistCm: waistCm !== null ? Number(waistCm.toFixed(1)) : null,
      notes: typeof r.notes === 'string' ? r.notes.trim().slice(0, 500) : '',
    });
  }
  const bodyMeasurements = sortByDateAsc(Array.from(bodyMap.values()));

  return {
    ...base,
    profile,
    healthMetrics,
    sleepRecords,
    activityLogs,
    workouts: sortWorkoutsDesc(workouts),
    nutritionLogs,
    bodyMeasurements,
  };
}
