import {
  calculateRecoveryScore,
  calculateSleepPerformance,
  getDemoDashboardBundle,
  getReadinessState,
} from './biometrics.ts';
import {
  isRecordExcludedFromAnalytics,
  resolveRecordProvenance,
  type HealthDataBundleInput,
  type UserProfileRecord,
} from '../services/firebase/validation.ts';
import type {
  DataSourceType,
  PersistedProvenanceOrigin,
  PersistedVerificationStatus,
  ProvenanceOrigin,
  ReadinessState,
  VerificationStatus,
} from '../types/health.ts';

export type AnalyticsRangeMode = '1d' | '7d' | '14d' | '30d' | 'custom';

export const MIN_BASELINE_SAMPLE_DAYS = 5;
export const MIN_CONSISTENCY_DAYS = 3;

export interface AnalyticsDayRecord {
  date: string;
  label: string;
  source: DataSourceType;
  sourcesPresent?: DataSourceType[];
  sourceDetail?: string | null;
  provenanceOrigin?: ProvenanceOrigin | 'mixed';
  verificationStatus?: VerificationStatus | 'mixed';
  hrvMs: number | null;
  rhrBpm: number | null;
  sleepActualMinutes: number | null;
  sleepEfficiencyPct: number | null;
  sleepPerformancePct: number | null;
  sleepStages: {
    deepMinutes: number;
    remMinutes: number;
    lightMinutes: number;
    awakeMinutes: number;
  } | null;
  steps: number | null;
  activeMinutes?: number | null;
  activeCalories: number | null;
  totalEnergyKcal: number | null;
  strainScore: number | null;
  workoutCount: number;
  workoutDurationMin: number;
  workoutCalories: number;
  workoutTitles: string[];
  nutritionCalories: number | null;
  proteinGrams: number | null;
  carbsGrams: number | null;
  fatGrams: number | null;
  hydrationMl: number | null;
  weightKg: number | null;
  bodyFatPct: number | null;
  waistCm: number | null;
}

export interface MetricBaselineSummary {
  metric: 'hrvMs' | 'rhrBpm' | 'sleepMinutes' | 'steps' | 'activityDurationMin';
  label: string;
  unit: string;
  mean: number | null;
  stdDev: number | null;
  sampleCount: number;
  minRequired: number;
  isSufficient: boolean;
  recentMean: number | null;
  recentSampleCount: number;
  delta: number | null;
  deltaPct: number | null;
}

export interface PersonalBaselines {
  hrvMs: MetricBaselineSummary;
  rhrBpm: MetricBaselineSummary;
  sleepMinutes: MetricBaselineSummary;
  steps: MetricBaselineSummary;
  activityDurationMin: MetricBaselineSummary;
}

export interface RecoveryIntelligence {
  date: string | null;
  isComplete: boolean;
  missingComponents: string[];
  definitiveScore: number | null;
  partialEstimateScore: number | null;
  availableWeightPct: number;
  readinessState: ReadinessState | 'Incomplete';
  baselineSource: 'personal_history' | 'profile_target';
  baselineHrvUsed: number;
  baselineRhrUsed: number;
  hrvComponent: {
    available: boolean;
    valueMs: number | null;
    baselineMs: number;
    weightPct: 45;
    contributionPts: number | null;
    normalizedPct: number | null;
    deltaPct: number | null;
  };
  rhrComponent: {
    available: boolean;
    valueBpm: number | null;
    baselineBpm: number;
    weightPct: 30;
    contributionPts: number | null;
    normalizedPct: number | null;
    deltaBpm: number | null;
  };
  sleepComponent: {
    available: boolean;
    sleepMinutes: number | null;
    sleepPerformancePct: number | null;
    weightPct: 25;
    contributionPts: number | null;
    normalizedPct: number | null;
  };
  explanation: string;
  disclaimer: string;
}

export interface ActivitySleepIntelligence {
  weeklyConsistencyPct: number | null;
  activeDaysCount: number;
  evaluatedDaysCount: number;
  consistencySufficient: boolean;
  avgDailySteps: number | null;
  stepsSampleCount: number;
  sleepRegularityScore: number | null;
  sleepDurationStdDevMin: number | null;
  sleepSampleCount: number;
  sleepRegularitySufficient: boolean;
  sleepDebtMinutes: number | null;
  avgNightlySleepDeltaMin: number | null;
  sleepDebtSufficient: boolean;
  workoutCount: number;
  workoutsPerWeek: number | null;
  totalWorkoutDurationMin: number;
  avgWorkoutDurationMin: number | null;
  activityChangeStepsPct: number | null;
  activityChangeWorkoutMinPct: number | null;
  activityChangeComparisonLabel: string | null;
}

export interface NutritionBodySummary {
  avgCalories: number | null;
  avgProteinGrams: number | null;
  avgCarbsGrams: number | null;
  avgFatGrams: number | null;
  avgHydrationMl: number | null;
  proteinCaloriePct: number | null;
  carbsCaloriePct: number | null;
  fatCaloriePct: number | null;
  nutritionSampleCount: number;
  latestWeightKg: number | null;
  earliestWeightKg: number | null;
  weightDeltaKg: number | null;
  latestBodyFatPct: number | null;
  latestWaistCm: number | null;
  measurementSampleCount: number;
}

export interface HealthAnomalyInsight {
  id: string;
  metric: 'hrv' | 'rhr' | 'sleep' | 'activity' | 'weight';
  severity: 'attention' | 'info';
  title: string;
  observation: string;
  comparisonPeriod: string;
  supportingValues: string;
  disclaimer: string;
}

export interface FilteredRangeResult {
  records: AnalyticsDayRecord[];
  startDate: string;
  endDate: string;
  windowDays: number;
  error: string | null;
}

const DATE_RE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

export function formatShortDateLabel(dateStr: string): string {
  const parts = dateStr.split('-');
  if (parts.length !== 3) return dateStr;
  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const monthIdx = Number(parts[1]) - 1;
  const day = Number(parts[2]);
  return `${monthNames[monthIdx] ?? parts[1]} ${day}`;
}

export function shiftIsoDate(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

export function diffIsoDaysInclusive(startStr: string, endStr: string): number {
  const startMs = Date.parse(`${startStr}T00:00:00Z`);
  const endMs = Date.parse(`${endStr}T00:00:00Z`);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) return 0;
  return Math.floor((endMs - startMs) / 86_400_000) + 1;
}

function meanOf(values: number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

function stdDevOf(values: number[]): number | null {
  if (values.length < 2) return null;
  const m = values.reduce((a, b) => a + b, 0) / values.length;
  const variance = values.reduce((acc, v) => acc + (v - m) ** 2, 0) / values.length;
  return Math.sqrt(variance);
}

export function buildAnalyticsTimelineFromUserRecords(
  params: HealthDataBundleInput
): AnalyticsDayRecord[] {
  const activeHealthMetrics = params.healthMetrics.filter((h) => !isRecordExcludedFromAnalytics(h));
  const activeSleepRecords = params.sleepRecords.filter((s) => !isRecordExcludedFromAnalytics(s));
  const activeActivityLogs = params.activityLogs.filter((a) => !isRecordExcludedFromAnalytics(a));
  const activeWorkouts = params.workouts.filter((w) => !isRecordExcludedFromAnalytics(w));
  const activeNutritionLogs = params.nutritionLogs.filter((n) => !isRecordExcludedFromAnalytics(n));
  const activeBodyMeasurements = (params.bodyMeasurements ?? []).filter(
    (b) => !isRecordExcludedFromAnalytics(b)
  );

  const dates = new Set<string>();
  activeHealthMetrics.forEach((h) => dates.add(h.date));
  activeSleepRecords.forEach((s) => dates.add(s.date));
  activeActivityLogs.forEach((a) => dates.add(a.date));
  activeWorkouts.forEach((w) => dates.add(w.date));
  activeNutritionLogs.forEach((n) => dates.add(n.date));
  activeBodyMeasurements.forEach((b) => dates.add(b.date));

  const sortedDates = Array.from(dates).sort((a, b) => a.localeCompare(b));

  return sortedDates.map((date) => {
    const h = activeHealthMetrics.find((item) => item.date === date);
    const s = activeSleepRecords.find((item) => item.date === date);
    const a = activeActivityLogs.find((item) => item.date === date);
    const dayWorkouts = activeWorkouts.filter((item) => item.date === date);
    const n = activeNutritionLogs.find((item) => item.date === date);
    const b = activeBodyMeasurements.find((item) => item.date === date);

    const sourcesPresentSet = new Set<DataSourceType>();
    const originsSet = new Set<ProvenanceOrigin>();
    const statusesSet = new Set<VerificationStatus>();
    const detailSet = new Set<string>();

    const trackProv = (doc: {
      source: DataSourceType;
      sourceDetail?: string;
      provenanceOrigin?: PersistedProvenanceOrigin;
      verificationStatus?: PersistedVerificationStatus;
      excludeFromAnalytics?: boolean;
      flagReason?: string;
    }) => {
      sourcesPresentSet.add(doc.source);
      if (doc.sourceDetail) detailSet.add(doc.sourceDetail);
      const prov = resolveRecordProvenance(doc);
      originsSet.add(prov.provenanceOrigin);
      statusesSet.add(prov.verificationStatus);
    };

    if (h) trackProv(h);
    if (s) trackProv(s);
    if (a) trackProv(a);
    dayWorkouts.forEach(trackProv);
    if (n) trackProv(n);
    if (b) trackProv(b);

    const source: DataSourceType =
      h?.source ??
      s?.source ??
      a?.source ??
      dayWorkouts[0]?.source ??
      n?.source ??
      b?.source ??
      'manual';

    const hasSleepStages = Boolean(s && s.deepMinutes + s.remMinutes + s.lightMinutes > 0);
    const sleepActualMinutes = s && s.sleepActualMinutes > 0 ? s.sleepActualMinutes : null;
    const sleepPerformancePct =
      s && sleepActualMinutes !== null
        ? s.sleepPerformancePct ??
          calculateSleepPerformance(sleepActualMinutes, params.profile.sleepTargetMinutes, s.efficiencyPct)
        : null;

    const workoutDurationMin = dayWorkouts.reduce((acc, w) => acc + w.durationMin, 0);
    const workoutCalories = dayWorkouts.reduce((acc, w) => acc + w.caloriesBurned, 0);
    const workoutStrain = dayWorkouts.reduce((acc, w) => acc + w.strainScore, 0);

    const provenanceOrigin: ProvenanceOrigin | 'mixed' =
      originsSet.size === 1
        ? Array.from(originsSet)[0]
        : originsSet.size > 1
        ? 'mixed'
        : 'fitweb_manual';
    const verificationStatus: VerificationStatus | 'mixed' =
      statusesSet.size === 1
        ? Array.from(statusesSet)[0]
        : statusesSet.size > 1
        ? 'mixed'
        : 'user_logged';

    return {
      date,
      label: formatShortDateLabel(date),
      source,
      sourcesPresent: Array.from(sourcesPresentSet),
      sourceDetail: detailSet.size > 0 ? Array.from(detailSet).join(' | ') : null,
      provenanceOrigin,
      verificationStatus,
      hrvMs: h ? h.hrvMs : null,
      rhrBpm: h ? h.rhrBpm : null,
      sleepActualMinutes,
      sleepEfficiencyPct: s ? s.efficiencyPct : null,
      sleepPerformancePct,
      sleepStages:
        s && hasSleepStages
          ? {
              deepMinutes: s.deepMinutes,
              remMinutes: s.remMinutes,
              lightMinutes: s.lightMinutes,
              awakeMinutes: s.awakeMinutes,
            }
          : null,
      steps: a ? a.steps : null,
      activeMinutes: a?.activeMinutes ?? null,
      activeCalories: a ? a.activeCalories : dayWorkouts.length > 0 ? workoutCalories : null,
      totalEnergyKcal: a?.totalEnergyKcal ?? null,
      strainScore: a
        ? a.strainScore
        : dayWorkouts.length > 0
        ? Number(clamp(workoutStrain, 0, 21).toFixed(1))
        : null,
      workoutCount: dayWorkouts.length,
      workoutDurationMin,
      workoutCalories,
      workoutTitles: dayWorkouts.map((w) => w.title),
      nutritionCalories: n ? n.calories : null,
      proteinGrams: n ? n.proteinGrams : null,
      carbsGrams: n ? n.carbsGrams : null,
      fatGrams: n ? n.fatGrams : null,
      hydrationMl: n ? n.hydrationMl : null,
      weightKg: b ? b.weightKg : null,
      bodyFatPct: b ? b.bodyFatPct : null,
      waistCm: b ? b.waistCm : null,
    };
  });
}

export function buildDemoAnalyticsTimeline(): AnalyticsDayRecord[] {
  return buildAnalyticsTimelineFromUserRecords(getDemoDashboardBundle());
}

export function filterTimelineByRange(
  timeline: AnalyticsDayRecord[],
  options: {
    mode: AnalyticsRangeMode;
    selectedDate?: string;
    customStart?: string;
    customEnd?: string;
  }
): FilteredRangeResult {
  if (timeline.length === 0) {
    const fallback = options.selectedDate ?? new Date().toISOString().slice(0, 10);
    return {
      records: [],
      startDate: fallback,
      endDate: fallback,
      windowDays: options.mode === '1d' ? 1 : options.mode === '7d' ? 7 : options.mode === '14d' ? 14 : 30,
      error: null,
    };
  }

  const latestDate = timeline[timeline.length - 1].date;

  if (options.mode === '1d') {
    const target =
      options.selectedDate && timeline.some((r) => r.date === options.selectedDate)
        ? options.selectedDate
        : latestDate;
    return {
      records: timeline.filter((r) => r.date === target),
      startDate: target,
      endDate: target,
      windowDays: 1,
      error: null,
    };
  }

  if (options.mode === 'custom') {
    const start = options.customStart ?? timeline[0].date;
    const end = options.customEnd ?? latestDate;
    if (!DATE_RE.test(start) || !DATE_RE.test(end)) {
      return {
        records: [],
        startDate: start,
        endDate: end,
        windowDays: 0,
        error: 'Custom dates must use YYYY-MM-DD format.',
      };
    }
    if (start > end) {
      return {
        records: [],
        startDate: start,
        endDate: end,
        windowDays: 0,
        error: 'Start date must be on or before end date.',
      };
    }
    const records = timeline.filter((r) => r.date >= start && r.date <= end);
    return {
      records,
      startDate: start,
      endDate: end,
      windowDays: diffIsoDaysInclusive(start, end),
      error: null,
    };
  }

  const days = options.mode === '7d' ? 7 : options.mode === '14d' ? 14 : 30;
  const endDate = latestDate;
  const startDate = shiftIsoDate(endDate, -(days - 1));
  const records = timeline.filter((r) => r.date >= startDate && r.date <= endDate);

  return {
    records,
    startDate,
    endDate,
    windowDays: days,
    error: null,
  };
}

function buildBaselineMetric(
  metric: MetricBaselineSummary['metric'],
  label: string,
  unit: string,
  fullValues: number[],
  recentValues: number[],
  decimals = 0,
  minRequired = MIN_BASELINE_SAMPLE_DAYS
): MetricBaselineSummary {
  const sampleCount = fullValues.length;
  const recentSampleCount = recentValues.length;
  const rawMean = meanOf(fullValues);
  const rawStdDev = stdDevOf(fullValues);
  const rawRecent = meanOf(recentValues);
  const isSufficient = sampleCount >= minRequired;

  const round = (n: number) =>
    decimals === 0 ? Math.round(n) : Number(n.toFixed(decimals));

  const mean = rawMean !== null ? round(rawMean) : null;
  const stdDev = rawStdDev !== null ? Number(rawStdDev.toFixed(1)) : null;
  const recentMean = rawRecent !== null ? round(rawRecent) : null;

  let delta: number | null = null;
  let deltaPct: number | null = null;
  if (isSufficient && rawMean !== null && rawRecent !== null && rawMean !== 0) {
    delta = Number((rawRecent - rawMean).toFixed(decimals === 0 ? 1 : decimals));
    deltaPct = Number((((rawRecent - rawMean) / rawMean) * 100).toFixed(1));
  }

  return {
    metric,
    label,
    unit,
    mean,
    stdDev,
    sampleCount,
    minRequired,
    isSufficient,
    recentMean,
    recentSampleCount,
    delta,
    deltaPct,
  };
}

export function computePersonalBaselines(
  fullTimeline: AnalyticsDayRecord[],
  recentWindow: AnalyticsDayRecord[] = fullTimeline.slice(-7),
  minRequired = MIN_BASELINE_SAMPLE_DAYS
): PersonalBaselines {
  const fullHrv = fullTimeline.map((r) => r.hrvMs).filter((v): v is number => v !== null);
  const recentHrv = recentWindow.map((r) => r.hrvMs).filter((v): v is number => v !== null);

  const fullRhr = fullTimeline.map((r) => r.rhrBpm).filter((v): v is number => v !== null);
  const recentRhr = recentWindow.map((r) => r.rhrBpm).filter((v): v is number => v !== null);

  const fullSleep = fullTimeline
    .map((r) => r.sleepActualMinutes)
    .filter((v): v is number => v !== null);
  const recentSleep = recentWindow
    .map((r) => r.sleepActualMinutes)
    .filter((v): v is number => v !== null);

  const fullSteps = fullTimeline.map((r) => r.steps).filter((v): v is number => v !== null);
  const recentSteps = recentWindow.map((r) => r.steps).filter((v): v is number => v !== null);

  const fullDuration = fullTimeline
    .filter((r) => r.workoutDurationMin > 0)
    .map((r) => r.workoutDurationMin);
  const recentDuration = recentWindow
    .filter((r) => r.workoutDurationMin > 0)
    .map((r) => r.workoutDurationMin);

  return {
    hrvMs: buildBaselineMetric('hrvMs', 'Average HRV', 'ms', fullHrv, recentHrv, 0, minRequired),
    rhrBpm: buildBaselineMetric(
      'rhrBpm',
      'Average Resting HR',
      'bpm',
      fullRhr,
      recentRhr,
      0,
      minRequired
    ),
    sleepMinutes: buildBaselineMetric(
      'sleepMinutes',
      'Average Sleep Duration',
      'min',
      fullSleep,
      recentSleep,
      0,
      minRequired
    ),
    steps: buildBaselineMetric(
      'steps',
      'Average Daily Steps',
      'steps',
      fullSteps,
      recentSteps,
      0,
      minRequired
    ),
    activityDurationMin: buildBaselineMetric(
      'activityDurationMin',
      'Avg Workout Duration',
      'min',
      fullDuration,
      recentDuration,
      0,
      minRequired
    ),
  };
}

export function computeRecoveryIntelligence(
  day: AnalyticsDayRecord | null,
  baselines: PersonalBaselines,
  profile: {
    baselineHrvMs: number;
    baselineRhrBpm: number;
    sleepTargetMinutes: number;
  }
): RecoveryIntelligence {
  const usePersonalBaseline = baselines.hrvMs.isSufficient && baselines.rhrBpm.isSufficient;
  const baselineHrvUsed =
    baselines.hrvMs.isSufficient && baselines.hrvMs.mean !== null
      ? baselines.hrvMs.mean
      : profile.baselineHrvMs;
  const baselineRhrUsed =
    baselines.rhrBpm.isSufficient && baselines.rhrBpm.mean !== null
      ? baselines.rhrBpm.mean
      : profile.baselineRhrBpm;
  const baselineSource: RecoveryIntelligence['baselineSource'] = usePersonalBaseline
    ? 'personal_history'
    : 'profile_target';

  const disclaimer =
    'Computed wellness estimate based on weighted biometric ratios — not a medical measurement or diagnosis.';

  if (!day) {
    return {
      date: null,
      isComplete: false,
      missingComponents: ['HRV', 'Resting HR', 'Sleep'],
      definitiveScore: null,
      partialEstimateScore: null,
      availableWeightPct: 0,
      readinessState: 'Incomplete',
      baselineSource,
      baselineHrvUsed,
      baselineRhrUsed,
      hrvComponent: {
        available: false,
        valueMs: null,
        baselineMs: baselineHrvUsed,
        weightPct: 45,
        contributionPts: null,
        normalizedPct: null,
        deltaPct: null,
      },
      rhrComponent: {
        available: false,
        valueBpm: null,
        baselineBpm: baselineRhrUsed,
        weightPct: 30,
        contributionPts: null,
        normalizedPct: null,
        deltaBpm: null,
      },
      sleepComponent: {
        available: false,
        sleepMinutes: null,
        sleepPerformancePct: null,
        weightPct: 25,
        contributionPts: null,
        normalizedPct: null,
      },
      explanation: 'No biometric records are available for the selected date.',
      disclaimer,
    };
  }

  const hasHrv = day.hrvMs !== null;
  const hasRhr = day.rhrBpm !== null;
  const hasSleep = day.sleepActualMinutes !== null && day.sleepPerformancePct !== null;

  const missingComponents: string[] = [];
  if (!hasHrv) missingComponents.push('HRV');
  if (!hasRhr) missingComponents.push('Resting HR');
  if (!hasSleep) missingComponents.push('Sleep');

  const safeBaselineHrv = Math.max(1, baselineHrvUsed);
  const hrvNormalized = hasHrv
    ? clamp((((day.hrvMs! / safeBaselineHrv) - 0.7) / 0.55) * 100, 0, 100)
    : null;
  const hrvContribution = hrvNormalized !== null ? Math.round(hrvNormalized * 0.45) : null;
  const hrvDeltaPct = hasHrv
    ? Math.round(((day.hrvMs! - safeBaselineHrv) / safeBaselineHrv) * 100)
    : null;

  const rhrDeltaBpm = hasRhr ? Number((day.rhrBpm! - baselineRhrUsed).toFixed(1)) : null;
  const rhrNormalized = rhrDeltaBpm !== null ? clamp(((6 - rhrDeltaBpm) / 12) * 100, 0, 100) : null;
  const rhrContribution = rhrNormalized !== null ? Math.round(rhrNormalized * 0.3) : null;

  const sleepNormalized = hasSleep ? clamp(day.sleepPerformancePct!, 0, 100) : null;
  const sleepContribution = sleepNormalized !== null ? Math.round(sleepNormalized * 0.25) : null;

  const availableWeightPct =
    (hasHrv ? 45 : 0) + (hasRhr ? 30 : 0) + (hasSleep ? 25 : 0);

  if (hasHrv && hasRhr && hasSleep) {
    const full = calculateRecoveryScore({
      hrvMs: day.hrvMs!,
      baselineHrvMs: safeBaselineHrv,
      rhrBpm: day.rhrBpm!,
      baselineRhrBpm: baselineRhrUsed,
      sleepPerformancePct: day.sleepPerformancePct!,
    });

    const baselineNote =
      baselineSource === 'personal_history'
        ? `Normalized against your personal historical baselines (${baselines.hrvMs.sampleCount}+ days).`
        : `Normalized against your configured profile baseline (fewer than ${MIN_BASELINE_SAMPLE_DAYS} historical days available).`;

    return {
      date: day.date,
      isComplete: true,
      missingComponents: [],
      definitiveScore: full.score,
      partialEstimateScore: full.score,
      availableWeightPct: 100,
      readinessState: full.readinessState,
      baselineSource,
      baselineHrvUsed,
      baselineRhrUsed,
      hrvComponent: {
        available: true,
        valueMs: day.hrvMs,
        baselineMs: baselineHrvUsed,
        weightPct: 45,
        contributionPts: full.hrvContribution,
        normalizedPct: Math.round(hrvNormalized!),
        deltaPct: full.hrvDeltaPct,
      },
      rhrComponent: {
        available: true,
        valueBpm: day.rhrBpm,
        baselineBpm: baselineRhrUsed,
        weightPct: 30,
        contributionPts: full.rhrContribution,
        normalizedPct: Math.round(rhrNormalized!),
        deltaBpm: full.rhrDeltaBpm,
      },
      sleepComponent: {
        available: true,
        sleepMinutes: day.sleepActualMinutes,
        sleepPerformancePct: day.sleepPerformancePct,
        weightPct: 25,
        contributionPts: full.sleepContribution,
        normalizedPct: Math.round(sleepNormalized!),
      },
      explanation: `Weighted sum of HRV (+${full.hrvContribution} pts), Resting HR (+${full.rhrContribution} pts), and Sleep (+${full.sleepContribution} pts). ${baselineNote}`,
      disclaimer,
    };
  }

  // Incomplete day: NEVER invent missing values or claim a definitive score
  const availableWeightedSum =
    (hrvNormalized !== null ? hrvNormalized * 0.45 : 0) +
    (rhrNormalized !== null ? rhrNormalized * 0.3 : 0) +
    (sleepNormalized !== null ? sleepNormalized * 0.25 : 0);

  const partialEstimateScore =
    availableWeightPct > 0
      ? clamp(Math.round((availableWeightedSum / availableWeightPct) * 100), 1, 100)
      : null;

  return {
    date: day.date,
    isComplete: false,
    missingComponents,
    definitiveScore: null,
    partialEstimateScore,
    availableWeightPct,
    readinessState:
      partialEstimateScore !== null && availableWeightPct >= 50
        ? getReadinessState(partialEstimateScore)
        : 'Incomplete',
    baselineSource,
    baselineHrvUsed,
    baselineRhrUsed,
    hrvComponent: {
      available: hasHrv,
      valueMs: day.hrvMs,
      baselineMs: baselineHrvUsed,
      weightPct: 45,
      contributionPts: hrvContribution,
      normalizedPct: hrvNormalized !== null ? Math.round(hrvNormalized) : null,
      deltaPct: hrvDeltaPct,
    },
    rhrComponent: {
      available: hasRhr,
      valueBpm: day.rhrBpm,
      baselineBpm: baselineRhrUsed,
      weightPct: 30,
      contributionPts: rhrContribution,
      normalizedPct: rhrNormalized !== null ? Math.round(rhrNormalized) : null,
      deltaBpm: rhrDeltaBpm,
    },
    sleepComponent: {
      available: hasSleep,
      sleepMinutes: day.sleepActualMinutes,
      sleepPerformancePct: day.sleepPerformancePct,
      weightPct: 25,
      contributionPts: sleepContribution,
      normalizedPct: sleepNormalized !== null ? Math.round(sleepNormalized) : null,
    },
    explanation: `Incomplete recovery data for ${day.date}: missing ${missingComponents.join(', ')}. Showing only ${availableWeightPct}% of weighted inputs without inventing missing values.`,
    disclaimer,
  };
}

export function computeActivityAndSleepIntelligence(
  windowRecords: AnalyticsDayRecord[],
  windowDays: number,
  sleepTargetMinutes: number
): ActivitySleepIntelligence {
  // Activity consistency across logged days in window (active if steps >= 7000 or workout logged or activeCalories >= 250; never infer activity from totalEnergyKcal TDEE)
  const activityEvaluated = windowRecords.filter(
    (r) =>
      r.steps !== null ||
      r.workoutCount > 0 ||
      r.activeCalories !== null ||
      r.totalEnergyKcal !== null
  );
  const activeDaysCount = activityEvaluated.filter(
    (r) => (r.steps ?? 0) >= 7000 || r.workoutCount > 0 || (r.activeCalories ?? 0) >= 250
  ).length;
  const consistencySufficient = activityEvaluated.length >= MIN_CONSISTENCY_DAYS;
  const weeklyConsistencyPct =
    activityEvaluated.length > 0
      ? Math.round((activeDaysCount / activityEvaluated.length) * 100)
      : null;

  const stepsVals = windowRecords.map((r) => r.steps).filter((v): v is number => v !== null);
  const avgDailySteps = stepsVals.length > 0 ? Math.round(meanOf(stepsVals)!) : null;

  const sleepVals = windowRecords
    .map((r) => r.sleepActualMinutes)
    .filter((v): v is number => v !== null);
  const sleepStdDev = stdDevOf(sleepVals);
  const sleepRegularitySufficient = sleepVals.length >= MIN_CONSISTENCY_DAYS;
  const sleepDurationStdDevMin = sleepStdDev !== null ? Math.round(sleepStdDev) : null;
  const sleepRegularityScore =
    sleepRegularitySufficient && sleepStdDev !== null
      ? clamp(Math.round(100 - (sleepStdDev / 90) * 100), 0, 100)
      : null;

  const sleepDebtSufficient = sleepVals.length >= MIN_CONSISTENCY_DAYS;
  const cumulativeDelta = sleepVals.reduce((acc, mins) => acc + (sleepTargetMinutes - mins), 0);
  const sleepDebtMinutes = sleepDebtSufficient ? Math.max(0, Math.round(cumulativeDelta)) : null;
  const avgNightlySleepDeltaMin =
    sleepVals.length > 0 ? Math.round(-cumulativeDelta / sleepVals.length) : null;

  const workoutCount = windowRecords.reduce((acc, r) => acc + r.workoutCount, 0);
  const totalWorkoutDurationMin = windowRecords.reduce((acc, r) => acc + r.workoutDurationMin, 0);
  const avgWorkoutDurationMin =
    workoutCount > 0 ? Math.round(totalWorkoutDurationMin / workoutCount) : null;
  const workoutsPerWeek =
    windowDays >= 7 ? Number(((workoutCount / windowDays) * 7).toFixed(1)) : null;

  // Activity change over time: compare earlier half vs recent half of selected window
  let activityChangeStepsPct: number | null = null;
  let activityChangeWorkoutMinPct: number | null = null;
  let activityChangeComparisonLabel: string | null = null;

  if (windowRecords.length >= 4) {
    const mid = Math.floor(windowRecords.length / 2);
    const earlier = windowRecords.slice(0, mid);
    const recent = windowRecords.slice(mid);

    const earlierSteps = earlier.map((r) => r.steps).filter((v): v is number => v !== null);
    const recentSteps = recent.map((r) => r.steps).filter((v): v is number => v !== null);
    if (earlierSteps.length >= 2 && recentSteps.length >= 2) {
      const m1 = meanOf(earlierSteps)!;
      const m2 = meanOf(recentSteps)!;
      if (m1 > 0) {
        activityChangeStepsPct = Number((((m2 - m1) / m1) * 100).toFixed(1));
      }
    }

    const earlierAvgWorkout = earlier.reduce((a, r) => a + r.workoutDurationMin, 0) / earlier.length;
    const recentAvgWorkout = recent.reduce((a, r) => a + r.workoutDurationMin, 0) / recent.length;
    if (earlierAvgWorkout > 0) {
      activityChangeWorkoutMinPct = Number(
        (((recentAvgWorkout - earlierAvgWorkout) / earlierAvgWorkout) * 100).toFixed(1)
      );
    }
    activityChangeComparisonLabel = `${recent[0].label}–${recent[recent.length - 1].label} vs ${earlier[0].label}–${earlier[earlier.length - 1].label}`;
  }

  return {
    weeklyConsistencyPct,
    activeDaysCount,
    evaluatedDaysCount: activityEvaluated.length,
    consistencySufficient,
    avgDailySteps,
    stepsSampleCount: stepsVals.length,
    sleepRegularityScore,
    sleepDurationStdDevMin,
    sleepSampleCount: sleepVals.length,
    sleepRegularitySufficient,
    sleepDebtMinutes,
    avgNightlySleepDeltaMin,
    sleepDebtSufficient,
    workoutCount,
    workoutsPerWeek,
    totalWorkoutDurationMin,
    avgWorkoutDurationMin,
    activityChangeStepsPct,
    activityChangeWorkoutMinPct,
    activityChangeComparisonLabel,
  };
}

export function computeNutritionAndBodySummary(
  windowRecords: AnalyticsDayRecord[],
  fullTimeline: AnalyticsDayRecord[]
): NutritionBodySummary {
  const nutDays = windowRecords.filter((r) => r.nutritionCalories !== null);
  const avgCalories =
    nutDays.length > 0
      ? Math.round(meanOf(nutDays.map((r) => r.nutritionCalories!))!)
      : null;
  const avgProteinGrams =
    nutDays.length > 0
      ? Math.round(meanOf(nutDays.map((r) => r.proteinGrams ?? 0))!)
      : null;
  const avgCarbsGrams =
    nutDays.length > 0
      ? Math.round(meanOf(nutDays.map((r) => r.carbsGrams ?? 0))!)
      : null;
  const avgFatGrams =
    nutDays.length > 0 ? Math.round(meanOf(nutDays.map((r) => r.fatGrams ?? 0))!) : null;
  const hydrationVals = nutDays
    .map((r) => r.hydrationMl)
    .filter((v): v is number => v !== null && v > 0);
  const avgHydrationMl =
    hydrationVals.length > 0 ? Math.round(meanOf(hydrationVals)!) : null;

  let proteinCaloriePct: number | null = null;
  let carbsCaloriePct: number | null = null;
  let fatCaloriePct: number | null = null;
  if (avgProteinGrams !== null && avgCarbsGrams !== null && avgFatGrams !== null) {
    const macroKcal = avgProteinGrams * 4 + avgCarbsGrams * 4 + avgFatGrams * 9;
    if (macroKcal > 0) {
      proteinCaloriePct = Math.round(((avgProteinGrams * 4) / macroKcal) * 100);
      carbsCaloriePct = Math.round(((avgCarbsGrams * 4) / macroKcal) * 100);
      fatCaloriePct = Math.max(0, 100 - proteinCaloriePct - carbsCaloriePct);
    }
  }

  const weightDays = windowRecords.filter((r) => r.weightKg !== null);
  const weightSource = weightDays.length > 0 ? weightDays : fullTimeline.filter((r) => r.weightKg !== null);
  const latestWeightRecord = weightSource[weightSource.length - 1] ?? null;
  const earliestWeightRecord = weightSource[0] ?? null;
  const weightDeltaKg =
    weightSource.length >= 2 &&
    latestWeightRecord?.weightKg !== null &&
    earliestWeightRecord?.weightKg !== null
      ? Number((latestWeightRecord.weightKg! - earliestWeightRecord.weightKg!).toFixed(1))
      : null;

  const anyMeasurementDays = windowRecords.filter(
    (r) => r.weightKg !== null || r.bodyFatPct !== null || r.waistCm !== null
  );
  const measurementSource =
    anyMeasurementDays.length > 0
      ? anyMeasurementDays
      : fullTimeline.filter(
          (r) => r.weightKg !== null || r.bodyFatPct !== null || r.waistCm !== null
        );
  const latestBfRecord = [...measurementSource].reverse().find((r) => r.bodyFatPct !== null) ?? null;
  const latestWaistRecord = [...measurementSource].reverse().find((r) => r.waistCm !== null) ?? null;

  return {
    avgCalories,
    avgProteinGrams,
    avgCarbsGrams,
    avgFatGrams,
    avgHydrationMl,
    proteinCaloriePct,
    carbsCaloriePct,
    fatCaloriePct,
    nutritionSampleCount: nutDays.length,
    latestWeightKg: latestWeightRecord?.weightKg ?? null,
    earliestWeightKg: earliestWeightRecord?.weightKg ?? null,
    weightDeltaKg,
    latestBodyFatPct: latestBfRecord?.bodyFatPct ?? null,
    latestWaistCm: latestWaistRecord?.waistCm ?? null,
    measurementSampleCount: anyMeasurementDays.length,
  };
}

export function detectHealthAnomalies(
  windowRecords: AnalyticsDayRecord[],
  fullTimeline: AnalyticsDayRecord[],
  baselines: PersonalBaselines,
  sleepTargetMinutes: number
): HealthAnomalyInsight[] {
  const insights: HealthAnomalyInsight[] = [];
  const disclaimer = 'Statistical comparison against your own history — not a medical diagnosis.';
  const recent3 = (windowRecords.length > 0 ? windowRecords : fullTimeline).slice(-3);

  // 1. HRV significantly below personal baseline
  if (baselines.hrvMs.isSufficient && baselines.hrvMs.mean !== null) {
    const recentHrvDays = recent3.filter((r) => r.hrvMs !== null);
    if (recentHrvDays.length > 0) {
      const latestDay = recentHrvDays[recentHrvDays.length - 1];
      const recentMean = meanOf(recentHrvDays.map((r) => r.hrvMs!))!;
      const dropPct = ((recentMean - baselines.hrvMs.mean) / baselines.hrvMs.mean) * 100;
      const singleDropPct = ((latestDay.hrvMs! - baselines.hrvMs.mean) / baselines.hrvMs.mean) * 100;
      const sd = baselines.hrvMs.stdDev ?? 5;
      const zDrop = (baselines.hrvMs.mean - latestDay.hrvMs!) / Math.max(1, sd);

      if (dropPct <= -12 || singleDropPct <= -15 || zDrop >= 1.4) {
        insights.push({
          id: 'hrv-below-baseline',
          metric: 'hrv',
          severity: 'attention',
          title: 'HRV below personal baseline',
          observation: `Recent HRV dropped meaningfully below your ${baselines.hrvMs.sampleCount}-day personal average.`,
          comparisonPeriod: `${recentHrvDays[0].label}–${latestDay.label} vs. ${baselines.hrvMs.sampleCount}-day baseline`,
          supportingValues: `Latest ${latestDay.hrvMs} ms (recent avg ${Math.round(recentMean)} ms) vs. ${baselines.hrvMs.mean} ms baseline (${singleDropPct.toFixed(1)}%)`,
          disclaimer,
        });
      }
    }
  }

  // 2. Resting heart rate elevated above personal baseline
  if (baselines.rhrBpm.isSufficient && baselines.rhrBpm.mean !== null) {
    const recentRhrDays = recent3.filter((r) => r.rhrBpm !== null);
    if (recentRhrDays.length > 0) {
      const latestDay = recentRhrDays[recentRhrDays.length - 1];
      const recentMean = meanOf(recentRhrDays.map((r) => r.rhrBpm!))!;
      const deltaMean = recentMean - baselines.rhrBpm.mean;
      const deltaSingle = latestDay.rhrBpm! - baselines.rhrBpm.mean;

      if (deltaMean >= 3 || deltaSingle >= 4) {
        insights.push({
          id: 'rhr-above-baseline',
          metric: 'rhr',
          severity: 'attention',
          title: 'Resting heart rate elevated above baseline',
          observation: 'Recent resting heart rate is measurably higher than your historical resting average.',
          comparisonPeriod: `${recentRhrDays[0].label}–${latestDay.label} vs. ${baselines.rhrBpm.sampleCount}-day baseline`,
          supportingValues: `Latest ${latestDay.rhrBpm} bpm (recent avg ${recentMean.toFixed(1)} bpm) vs. ${baselines.rhrBpm.mean} bpm baseline (+${deltaSingle.toFixed(1)} bpm)`,
          disclaimer,
        });
      }
    }
  }

  // 3. Several days of reduced sleep
  const recentSleepDays = (windowRecords.length > 0 ? windowRecords : fullTimeline)
    .slice(-5)
    .filter((r) => r.sleepActualMinutes !== null);
  const sleepRefMinutes =
    baselines.sleepMinutes.isSufficient && baselines.sleepMinutes.mean !== null
      ? Math.min(baselines.sleepMinutes.mean, sleepTargetMinutes)
      : sleepTargetMinutes;
  const shortNights = recentSleepDays.filter((r) => r.sleepActualMinutes! < sleepRefMinutes * 0.85);
  if (shortNights.length >= 2) {
    const avgShort = Math.round(meanOf(shortNights.map((r) => r.sleepActualMinutes!))!);
    insights.push({
      id: 'reduced-sleep-streak',
      metric: 'sleep',
      severity: 'attention',
      title: 'Multiple days of reduced sleep duration',
      observation: `${shortNights.length} of your last ${recentSleepDays.length} recorded nights fell more than 15% below your reference sleep duration.`,
      comparisonPeriod: `${shortNights[0].label}–${shortNights[shortNights.length - 1].label} vs. ${(sleepRefMinutes / 60).toFixed(1)}h reference`,
      supportingValues: `Short nights avg ${(avgShort / 60).toFixed(1)}h vs. ${(sleepRefMinutes / 60).toFixed(1)}h reference`,
      disclaimer,
    });
  }

  // 4. Sudden reduction in activity
  if (baselines.steps.isSufficient && baselines.steps.mean !== null) {
    const windowStepsSource = (windowRecords.length > 0 ? windowRecords : fullTimeline).filter(
      (r) => r.steps !== null
    );
    if (windowStepsSource.length >= 5) {
      const recentCount = windowStepsSource.length >= 7 ? 2 : 2;
      const recentStepDays = windowStepsSource.slice(-recentCount);
      const priorStepDays = windowStepsSource.slice(0, -recentCount);
      const priorMean =
        priorStepDays.length >= 3 ? meanOf(priorStepDays.map((r) => r.steps!))! : baselines.steps.mean;
      const recentStepsAvg = meanOf(recentStepDays.map((r) => r.steps!))!;
      const stepsDropPct = ((recentStepsAvg - priorMean) / Math.max(1, priorMean)) * 100;
      if (stepsDropPct <= -28) {
        insights.push({
          id: 'activity-reduction',
          metric: 'activity',
          severity: 'info',
          title: 'Noticeable reduction in daily step volume',
          observation: 'Recent daily step count declined sharply compared with your prior baseline.',
          comparisonPeriod: `${recentStepDays[0].label}–${recentStepDays[recentStepDays.length - 1].label} vs. prior ${priorStepDays.length >= 3 ? priorStepDays.length : baselines.steps.sampleCount}-day baseline`,
          supportingValues: `Recent avg ${Math.round(recentStepsAvg).toLocaleString()} steps vs. ${Math.round(priorMean).toLocaleString()} steps baseline (${stepsDropPct.toFixed(1)}%)`,
          disclaimer,
        });
      }
    }
  }

  // 5. Weight trend over time
  const weightRecords = (windowRecords.length >= 2 ? windowRecords : fullTimeline).filter(
    (r) => r.weightKg !== null
  );
  if (weightRecords.length >= 2) {
    const first = weightRecords[0];
    const last = weightRecords[weightRecords.length - 1];
    const deltaKg = Number((last.weightKg! - first.weightKg!).toFixed(1));
    const pctChange = (deltaKg / first.weightKg!) * 100;
    if (Math.abs(deltaKg) >= 0.8 || Math.abs(pctChange) >= 1.5) {
      const direction = deltaKg > 0 ? 'increased' : 'decreased';
      insights.push({
        id: 'weight-change-trend',
        metric: 'weight',
        severity: 'info',
        title: `Body weight ${direction} over period`,
        observation: `Recorded body weight ${direction} across ${weightRecords.length} measurements in this window.`,
        comparisonPeriod: `${first.label} to ${last.label}`,
        supportingValues: `${first.weightKg} kg → ${last.weightKg} kg (${deltaKg > 0 ? '+' : ''}${deltaKg} kg / ${pctChange > 0 ? '+' : ''}${pctChange.toFixed(1)}%)`,
        disclaimer,
      });
    }
  }

  return insights;
}
