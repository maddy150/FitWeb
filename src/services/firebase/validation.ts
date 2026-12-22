import {
  calculateRecoveryScore,
  calculateSleepPerformance,
  calculateStrainScore,
} from '../../utils/biometrics.ts';
import type {
  DailyBiometricRecord,
  DataSourceType,
  FlaggedAuditRecordSummary,
  HealthDomainCollection,
  HeartRateZoneMinutes,
  PersistedProvenanceOrigin,
  PersistedVerificationStatus,
  ProvenanceOrigin,
  ReadinessState,
  RecordProvenanceFields,
  VerificationStatus,
} from '../../types/health.ts';

export const DATE_PATTERN = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
export const ID_PATTERN = /^[a-zA-Z0-9_-]+$/;

export interface UserProfileRecord {
  uid: string;
  displayName: string;
  email: string;
  baselineHrvMs: number;
  baselineRhrBpm: number;
  sleepTargetMinutes: number;
  dailyCalorieTarget: number;
  preferredUnitSystem: 'metric' | 'imperial';
}

export interface HealthMetricDoc extends RecordProvenanceFields {
  uid: string;
  date: string;
  source: Exclude<DataSourceType, 'demonstration'>;
  hrvMs: number | null;
  rhrBpm: number | null;
  recoveryScore: number | null;
  readinessState: ReadinessState | 'Incomplete';
  notes: string;
  sourceDetail?: string;
}

export interface SleepRecordDoc extends RecordProvenanceFields {
  uid: string;
  date: string;
  source: Exclude<DataSourceType, 'demonstration'>;
  deepMinutes: number;
  remMinutes: number;
  lightMinutes: number;
  awakeMinutes: number;
  efficiencyPct: number;
  sleepActualMinutes: number;
  sleepPerformancePct: number;
  sourceDetail?: string;
}

export interface ActivityLogDoc extends RecordProvenanceFields {
  uid: string;
  date: string;
  source: Exclude<DataSourceType, 'demonstration'>;
  steps: number;
  activeCalories: number | null;
  totalEnergyKcal?: number | null;
  strainScore: number;
  activeMinutes?: number | null;
  sourceDetail?: string;
}

export type WorkoutCategory =
  | 'Running'
  | 'Cycling'
  | 'Strength'
  | 'HIIT'
  | 'Mobility'
  | 'Rowing'
  | 'Other';

export interface WorkoutRecordDoc extends RecordProvenanceFields {
  id: string;
  uid: string;
  date: string;
  source: Exclude<DataSourceType, 'demonstration'>;
  title: string;
  category: WorkoutCategory;
  durationMin: number;
  zone1Min: number;
  zone2Min: number;
  zone3Min: number;
  zone4Min: number;
  zone5Min: number;
  strainScore: number;
  caloriesBurned: number;
  sourceDetail?: string;
}

export interface NutritionLogDoc extends RecordProvenanceFields {
  uid: string;
  date: string;
  source: Exclude<DataSourceType, 'demonstration'>;
  calories: number;
  proteinGrams: number;
  carbsGrams: number;
  fatGrams: number;
  hydrationMl: number;
  sourceDetail?: string;
}

export interface DeviceConnectionDoc {
  uid: string;
  provider: 'google_health';
  status: 'not_configured' | 'disconnected' | 'connected';
  lastSyncedAt: string;
  grantedScopesCount: number;
}

export interface CoachMessageDoc {
  id: string;
  uid: string;
  role: 'user' | 'assistant';
  content: string;
  contextDate: string;
  createdAtMs?: number;
}

export interface BodyMeasurementDoc extends RecordProvenanceFields {
  uid: string;
  date: string;
  source: Exclude<DataSourceType, 'demonstration'>;
  weightKg: number | null;
  bodyFatPct: number | null;
  waistCm: number | null;
  notes: string;
  sourceDetail?: string;
}

export interface HealthDataBundleInput {
  profile: UserProfileRecord;
  healthMetrics: Array<Omit<HealthMetricDoc, 'source'> & { source: DataSourceType }>;
  sleepRecords: Array<Omit<SleepRecordDoc, 'source'> & { source: DataSourceType }>;
  activityLogs: Array<Omit<ActivityLogDoc, 'source'> & { source: DataSourceType }>;
  workouts: Array<Omit<WorkoutRecordDoc, 'source'> & { source: DataSourceType }>;
  nutritionLogs: Array<Omit<NutritionLogDoc, 'source'> & { source: DataSourceType }>;
  bodyMeasurements?: Array<Omit<BodyMeasurementDoc, 'source'> & { source: DataSourceType }>;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function isValidDateString(value: string): boolean {
  return DATE_PATTERN.test(value);
}

export function sanitizeUserProfileInput(
  uid: string,
  input: Partial<UserProfileRecord>
): UserProfileRecord {
  const displayName = (input.displayName ?? 'FitWeb Athlete').trim().slice(0, 80) || 'FitWeb Athlete';
  const email = (input.email ?? 'athlete@fitweb.local').trim().slice(0, 160);
  return {
    uid,
    displayName,
    email,
    baselineHrvMs: Math.round(clamp(Number(input.baselineHrvMs) || 65, 10, 250)),
    baselineRhrBpm: Math.round(clamp(Number(input.baselineRhrBpm) || 55, 30, 120)),
    sleepTargetMinutes: Math.round(clamp(Number(input.sleepTargetMinutes) || 480, 240, 720)),
    dailyCalorieTarget: Math.round(clamp(Number(input.dailyCalorieTarget) || 2400, 800, 8000)),
    preferredUnitSystem: input.preferredUnitSystem === 'imperial' ? 'imperial' : 'metric',
  };
}

export function buildHealthMetricPayload(
  uid: string,
  input: {
    date: string;
    hrvMs: number;
    rhrBpm: number;
    baselineHrvMs: number;
    baselineRhrBpm: number;
    sleepPerformancePct: number;
    notes?: string;
  }
): HealthMetricDoc {
  if (!isValidDateString(input.date)) {
    throw new Error('Date must use YYYY-MM-DD format.');
  }
  const hrvMs = Math.round(clamp(input.hrvMs, 5, 300));
  const rhrBpm = Math.round(clamp(input.rhrBpm, 25, 160));
  const recovery = calculateRecoveryScore({
    hrvMs,
    baselineHrvMs: input.baselineHrvMs,
    rhrBpm,
    baselineRhrBpm: input.baselineRhrBpm,
    sleepPerformancePct: input.sleepPerformancePct,
  });

  return {
    uid,
    date: input.date,
    source: 'manual',
    hrvMs,
    rhrBpm,
    recoveryScore: recovery.score,
    readinessState: recovery.readinessState,
    notes: (input.notes ?? '').trim().slice(0, 500),
    provenanceOrigin: 'fitweb_manual',
    verificationStatus: 'user_logged',
    excludeFromAnalytics: false,
    flagReason: '',
  };
}

export function buildSleepRecordPayload(
  uid: string,
  input: {
    date: string;
    deepMinutes: number;
    remMinutes: number;
    lightMinutes: number;
    awakeMinutes: number;
    efficiencyPct: number;
    sleepTargetMinutes: number;
    totalMinutesOnly?: number;
  }
): SleepRecordDoc {
  if (!isValidDateString(input.date)) {
    throw new Error('Date must use YYYY-MM-DD format.');
  }
  const deepMinutes = Math.round(clamp(input.deepMinutes, 0, 600));
  const remMinutes = Math.round(clamp(input.remMinutes, 0, 600));
  const lightMinutes = Math.round(clamp(input.lightMinutes, 0, 900));
  const awakeMinutes = Math.round(clamp(input.awakeMinutes, 0, 480));
  const efficiencyPct = Math.round(clamp(input.efficiencyPct, 0, 100));
  const stageSum = deepMinutes + remMinutes + lightMinutes;
  const sleepActualMinutes =
    stageSum > 0
      ? clamp(stageSum, 0, 1440)
      : clamp(Math.round(input.totalMinutesOnly ?? 0), 0, 1440);
  const sleepPerformancePct = calculateSleepPerformance(
    sleepActualMinutes,
    input.sleepTargetMinutes,
    efficiencyPct
  );

  return {
    uid,
    date: input.date,
    source: 'manual',
    deepMinutes,
    remMinutes,
    lightMinutes,
    awakeMinutes,
    efficiencyPct,
    sleepActualMinutes,
    sleepPerformancePct,
    provenanceOrigin: 'fitweb_manual',
    verificationStatus: 'user_logged',
    excludeFromAnalytics: false,
    flagReason: '',
  };
}

export function buildActivityLogPayload(
  uid: string,
  input: {
    date: string;
    steps: number;
    activeCalories: number;
    strainScore: number;
    activeMinutes?: number | null;
  }
): ActivityLogDoc {
  if (!isValidDateString(input.date)) {
    throw new Error('Date must use YYYY-MM-DD format.');
  }
  const activeMinutes =
    input.activeMinutes !== undefined && input.activeMinutes !== null && Number.isFinite(input.activeMinutes)
      ? Math.round(clamp(input.activeMinutes, 0, 1440))
      : undefined;
  return {
    uid,
    date: input.date,
    source: 'manual',
    steps: Math.round(clamp(input.steps, 0, 150000)),
    activeCalories: Math.round(clamp(input.activeCalories, 0, 12000)),
    strainScore: Number(clamp(input.strainScore, 0, 21).toFixed(1)),
    ...(activeMinutes !== undefined ? { activeMinutes } : {}),
    provenanceOrigin: 'fitweb_manual',
    verificationStatus: 'user_logged',
    excludeFromAnalytics: false,
    flagReason: '',
  };
}

export function buildWorkoutRecordPayload(
  uid: string,
  input: {
    date: string;
    title: string;
    category: WorkoutCategory;
    zones: HeartRateZoneMinutes;
    caloriesBurned: number;
  }
): Omit<WorkoutRecordDoc, 'id'> {
  if (!isValidDateString(input.date)) {
    throw new Error('Date must use YYYY-MM-DD format.');
  }
  const title = input.title.trim().slice(0, 100);
  if (!title) {
    throw new Error('Workout title is required.');
  }
  const zone1Min = Math.round(clamp(input.zones.zone1, 0, 1440));
  const zone2Min = Math.round(clamp(input.zones.zone2, 0, 1440));
  const zone3Min = Math.round(clamp(input.zones.zone3, 0, 1440));
  const zone4Min = Math.round(clamp(input.zones.zone4, 0, 1440));
  const zone5Min = Math.round(clamp(input.zones.zone5, 0, 1440));
  const durationMin = clamp(zone1Min + zone2Min + zone3Min + zone4Min + zone5Min, 1, 1440);
  const strainScore = calculateStrainScore({
    zone1: zone1Min,
    zone2: zone2Min,
    zone3: zone3Min,
    zone4: zone4Min,
    zone5: zone5Min,
  });

  return {
    uid,
    date: input.date,
    source: 'manual',
    title,
    category: input.category,
    durationMin,
    zone1Min,
    zone2Min,
    zone3Min,
    zone4Min,
    zone5Min,
    strainScore,
    caloriesBurned: Math.round(clamp(input.caloriesBurned, 0, 10000)),
    provenanceOrigin: 'fitweb_manual',
    verificationStatus: 'user_logged',
    excludeFromAnalytics: false,
    flagReason: '',
  };
}

export function buildNutritionLogPayload(
  uid: string,
  input: {
    date: string;
    calories: number;
    proteinGrams: number;
    carbsGrams: number;
    fatGrams: number;
    hydrationMl: number;
  }
): NutritionLogDoc {
  if (!isValidDateString(input.date)) {
    throw new Error('Date must use YYYY-MM-DD format.');
  }
  return {
    uid,
    date: input.date,
    source: 'manual',
    calories: Math.round(clamp(input.calories, 0, 15000)),
    proteinGrams: Math.round(clamp(input.proteinGrams, 0, 1000)),
    carbsGrams: Math.round(clamp(input.carbsGrams, 0, 2000)),
    fatGrams: Math.round(clamp(input.fatGrams, 0, 1000)),
    hydrationMl: Math.round(clamp(input.hydrationMl, 0, 20000)),
    provenanceOrigin: 'fitweb_manual',
    verificationStatus: 'user_logged',
    excludeFromAnalytics: false,
    flagReason: '',
  };
}

export function buildBodyMeasurementPayload(
  uid: string,
  input: {
    date: string;
    weightKg: number;
    bodyFatPct?: number | null;
    waistCm?: number | null;
    notes?: string;
  }
): BodyMeasurementDoc {
  if (!isValidDateString(input.date)) {
    throw new Error('Date must use YYYY-MM-DD format.');
  }
  if (!Number.isFinite(input.weightKg) || input.weightKg < 20 || input.weightKg > 350) {
    throw new Error('Weight must be between 20 kg and 350 kg.');
  }
  const weightKg = Number(clamp(input.weightKg, 20, 350).toFixed(1));
  const bodyFatPct =
    input.bodyFatPct !== undefined && input.bodyFatPct !== null && Number.isFinite(input.bodyFatPct)
      ? Number(clamp(input.bodyFatPct, 2, 70).toFixed(1))
      : null;
  const waistCm =
    input.waistCm !== undefined && input.waistCm !== null && Number.isFinite(input.waistCm)
      ? Number(clamp(input.waistCm, 30, 250).toFixed(1))
      : null;

  return {
    uid,
    date: input.date,
    source: 'manual',
    weightKg,
    bodyFatPct,
    waistCm,
    notes: (input.notes ?? '').trim().slice(0, 500),
    provenanceOrigin: 'fitweb_manual',
    verificationStatus: 'user_logged',
    excludeFromAnalytics: false,
    flagReason: '',
  };
}

export const PERSISTED_PROVENANCE_ORIGINS: PersistedProvenanceOrigin[] = [
  'fitweb_manual',
  'google_health_manual',
  'google_health_wearable',
  'google_health_phone',
  'google_health_other',
];

export const PERSISTED_VERIFICATION_STATUSES: PersistedVerificationStatus[] = [
  'verified_wearable',
  'user_logged',
  'imported_non_wearable',
  'unverified_prefill',
  'flagged_questionable',
];

export function isRecordExcludedFromAnalytics(
  doc:
    | {
        excludeFromAnalytics?: boolean;
        verificationStatus?: PersistedVerificationStatus | VerificationStatus;
      }
    | null
    | undefined
): boolean {
  if (!doc) return false;
  return (
    doc.excludeFromAnalytics === true ||
    doc.verificationStatus === 'unverified_prefill' ||
    doc.verificationStatus === 'flagged_questionable'
  );
}

export function resolveRecordProvenance(doc: {
  source: DataSourceType;
  sourceDetail?: string | null;
  provenanceOrigin?: PersistedProvenanceOrigin | ProvenanceOrigin;
  verificationStatus?: PersistedVerificationStatus | VerificationStatus;
  excludeFromAnalytics?: boolean;
  flagReason?: string;
}): {
  provenanceOrigin: ProvenanceOrigin;
  verificationStatus: VerificationStatus;
  excludeFromAnalytics: boolean;
  flagReason: string;
} {
  if (doc.source === 'demonstration') {
    return {
      provenanceOrigin: 'demonstration',
      verificationStatus: 'demonstration',
      excludeFromAnalytics: false,
      flagReason: '',
    };
  }

  const detailLower = (doc.sourceDetail ?? '').toLowerCase();
  let inferredOrigin: ProvenanceOrigin;
  let inferredStatus: VerificationStatus;

  if (doc.source === 'manual') {
    inferredOrigin = 'fitweb_manual';
    inferredStatus = 'user_logged';
  } else if (detailLower.includes('manual_google_health')) {
    inferredOrigin = 'google_health_manual';
    inferredStatus = 'user_logged';
  } else if (
    /\bwearable\b/.test(detailLower) &&
    !detailLower.includes('non-wearable') &&
    !detailLower.includes('all-sources')
  ) {
    inferredOrigin = 'google_health_wearable';
    inferredStatus = 'verified_wearable';
  } else if (detailLower.includes('phone')) {
    inferredOrigin = 'google_health_phone';
    inferredStatus = 'imported_non_wearable';
  } else {
    inferredOrigin = 'google_health_other';
    inferredStatus = 'imported_non_wearable';
  }

  const provenanceOrigin =
    doc.provenanceOrigin &&
    PERSISTED_PROVENANCE_ORIGINS.includes(doc.provenanceOrigin as PersistedProvenanceOrigin)
      ? doc.provenanceOrigin
      : inferredOrigin;

  const verificationStatus =
    doc.verificationStatus &&
    PERSISTED_VERIFICATION_STATUSES.includes(
      doc.verificationStatus as PersistedVerificationStatus
    )
      ? doc.verificationStatus
      : inferredStatus;

  const excludeFromAnalytics =
    doc.excludeFromAnalytics === true ||
    verificationStatus === 'unverified_prefill' ||
    verificationStatus === 'flagged_questionable';

  return {
    provenanceOrigin,
    verificationStatus,
    excludeFromAnalytics,
    flagReason: (doc.flagReason ?? '').trim(),
  };
}

export const DEC11_PREFILL_DATE = '2026-12-11';
export const DEC11_PREFILL_FLAG_REASON =
  'Matches pre-filled quick-log defaults on 2026-12-11 (unverified form submission).';

export interface Dec11AuditTargetResult {
  collection: 'healthMetrics' | 'sleepRecords' | 'activityLogs';
  docId: string;
  label: string;
  expectedFingerprint: string;
  status: 'match_unflagged' | 'already_flagged' | 'missing' | 'different_values';
  actualSummary: string;
  currentlyExcluded: boolean;
}

export interface Dec11PrefillAuditReport {
  date: string;
  targets: Dec11AuditTargetResult[];
  eligibleToFlagCount: number;
  alreadyFlaggedCount: number;
  protectedBodyMeasurements: {
    dec11WeightKg: number | null;
    dec11Excluded: boolean;
    dec11SourceDetail: string | null;
    dec12WeightKg: number | null;
    dec12Excluded: boolean;
  };
}

export function isDec11PrefillHealthMetric(doc: HealthMetricDoc | null | undefined): boolean {
  return Boolean(
    doc &&
      doc.date === DEC11_PREFILL_DATE &&
      doc.source === 'manual' &&
      doc.hrvMs === 70 &&
      doc.rhrBpm === 52
  );
}

export function isDec11PrefillSleepRecord(doc: SleepRecordDoc | null | undefined): boolean {
  return Boolean(
    doc &&
      doc.date === DEC11_PREFILL_DATE &&
      doc.source === 'manual' &&
      doc.deepMinutes === 88 &&
      doc.remMinutes === 104 &&
      doc.lightMinutes === 248
  );
}

export function isDec11PrefillActivityLog(doc: ActivityLogDoc | null | undefined): boolean {
  return Boolean(
    doc &&
      doc.date === DEC11_PREFILL_DATE &&
      doc.source === 'manual' &&
      doc.steps === 9500 &&
      doc.activeCalories === 560 &&
      Number(doc.strainScore) === 11.4
  );
}

export function inspectDec11PrefillAudit(params: {
  healthMetrics: HealthMetricDoc[];
  sleepRecords: SleepRecordDoc[];
  activityLogs: ActivityLogDoc[];
  bodyMeasurements?: BodyMeasurementDoc[];
}): Dec11PrefillAuditReport {
  const hm = params.healthMetrics.find((r) => r.date === DEC11_PREFILL_DATE);
  const sl = params.sleepRecords.find((r) => r.date === DEC11_PREFILL_DATE);
  const ac = params.activityLogs.find((r) => r.date === DEC11_PREFILL_DATE);

  const hmExcluded = isRecordExcludedFromAnalytics(hm);
  const slExcluded = isRecordExcludedFromAnalytics(sl);
  const acExcluded = isRecordExcludedFromAnalytics(ac);

  const hmResult: Dec11AuditTargetResult = !hm
    ? {
        collection: 'healthMetrics',
        docId: DEC11_PREFILL_DATE,
        label: 'Recovery / Autonomic',
        expectedFingerprint: 'source=manual, hrvMs=70, rhrBpm=52',
        status: 'missing',
        actualSummary: 'No document on 2026-12-11',
        currentlyExcluded: false,
      }
    : isDec11PrefillHealthMetric(hm)
    ? {
        collection: 'healthMetrics',
        docId: DEC11_PREFILL_DATE,
        label: 'Recovery / Autonomic',
        expectedFingerprint: 'source=manual, hrvMs=70, rhrBpm=52',
        status: hmExcluded ? 'already_flagged' : 'match_unflagged',
        actualSummary: `HRV ${hm.hrvMs} ms, RHR ${hm.rhrBpm} bpm (${hm.source})`,
        currentlyExcluded: hmExcluded,
      }
    : {
        collection: 'healthMetrics',
        docId: DEC11_PREFILL_DATE,
        label: 'Recovery / Autonomic',
        expectedFingerprint: 'source=manual, hrvMs=70, rhrBpm=52',
        status: 'different_values',
        actualSummary: `HRV ${hm.hrvMs ?? 'null'} ms, RHR ${hm.rhrBpm ?? 'null'} bpm (${hm.source})`,
        currentlyExcluded: hmExcluded,
      };

  const slResult: Dec11AuditTargetResult = !sl
    ? {
        collection: 'sleepRecords',
        docId: DEC11_PREFILL_DATE,
        label: 'Sleep Stages',
        expectedFingerprint: 'source=manual, deep=88m, rem=104m, light=248m',
        status: 'missing',
        actualSummary: 'No document on 2026-12-11',
        currentlyExcluded: false,
      }
    : isDec11PrefillSleepRecord(sl)
    ? {
        collection: 'sleepRecords',
        docId: DEC11_PREFILL_DATE,
        label: 'Sleep Stages',
        expectedFingerprint: 'source=manual, deep=88m, rem=104m, light=248m',
        status: slExcluded ? 'already_flagged' : 'match_unflagged',
        actualSummary: `Deep ${sl.deepMinutes}m, REM ${sl.remMinutes}m, Light ${sl.lightMinutes}m (${sl.source})`,
        currentlyExcluded: slExcluded,
      }
    : {
        collection: 'sleepRecords',
        docId: DEC11_PREFILL_DATE,
        label: 'Sleep Stages',
        expectedFingerprint: 'source=manual, deep=88m, rem=104m, light=248m',
        status: 'different_values',
        actualSummary: `Deep ${sl.deepMinutes}m, REM ${sl.remMinutes}m, Light ${sl.lightMinutes}m (${sl.source})`,
        currentlyExcluded: slExcluded,
      };

  const acResult: Dec11AuditTargetResult = !ac
    ? {
        collection: 'activityLogs',
        docId: DEC11_PREFILL_DATE,
        label: 'Daily Activity',
        expectedFingerprint: 'source=manual, steps=9500, activeCalories=560, strainScore=11.4',
        status: 'missing',
        actualSummary: 'No document on 2026-12-11',
        currentlyExcluded: false,
      }
    : isDec11PrefillActivityLog(ac)
    ? {
        collection: 'activityLogs',
        docId: DEC11_PREFILL_DATE,
        label: 'Daily Activity',
        expectedFingerprint: 'source=manual, steps=9500, activeCalories=560, strainScore=11.4',
        status: acExcluded ? 'already_flagged' : 'match_unflagged',
        actualSummary: `${ac.steps.toLocaleString()} steps, ${ac.activeCalories} kcal, strain ${ac.strainScore} (${ac.source})`,
        currentlyExcluded: acExcluded,
      }
    : {
        collection: 'activityLogs',
        docId: DEC11_PREFILL_DATE,
        label: 'Daily Activity',
        expectedFingerprint: 'source=manual, steps=9500, activeCalories=560, strainScore=11.4',
        status: 'different_values',
        actualSummary: `${ac.steps.toLocaleString()} steps, ${ac.activeCalories ?? 'null'} kcal, strain ${ac.strainScore} (${ac.source})`,
        currentlyExcluded: acExcluded,
      };

  const targets = [hmResult, slResult, acResult];
  const body = params.bodyMeasurements ?? [];
  const dec11Body = body.find((b) => b.date === '2026-12-11');
  const dec12Body = body.find((b) => b.date === '2026-12-12');

  return {
    date: DEC11_PREFILL_DATE,
    targets,
    eligibleToFlagCount: targets.filter((t) => t.status === 'match_unflagged').length,
    alreadyFlaggedCount: targets.filter((t) => t.status === 'already_flagged').length,
    protectedBodyMeasurements: {
      dec11WeightKg: dec11Body?.weightKg ?? null,
      dec11Excluded: isRecordExcludedFromAnalytics(dec11Body),
      dec11SourceDetail: dec11Body?.sourceDetail ?? null,
      dec12WeightKg: dec12Body?.weightKg ?? null,
      dec12Excluded: isRecordExcludedFromAnalytics(dec12Body),
    },
  };
}

export function collectExcludedAuditRecords(
  params: Omit<HealthDataBundleInput, 'profile'>
): FlaggedAuditRecordSummary[] {
  const results: FlaggedAuditRecordSummary[] = [];

  const pushIfExcluded = (
    collection: HealthDomainCollection,
    docId: string,
    date: string,
    doc: {
      source: DataSourceType;
      sourceDetail?: string;
      provenanceOrigin?: PersistedProvenanceOrigin;
      verificationStatus?: PersistedVerificationStatus;
      excludeFromAnalytics?: boolean;
      flagReason?: string;
    },
    summary: string
  ) => {
    if (!isRecordExcludedFromAnalytics(doc)) return;
    const prov = resolveRecordProvenance(doc);
    results.push({
      collection,
      docId,
      date,
      source: doc.source,
      provenanceOrigin: prov.provenanceOrigin,
      verificationStatus: prov.verificationStatus,
      flagReason: prov.flagReason || 'Excluded from analytics pending verification',
      summary,
    });
  };

  for (const h of params.healthMetrics) {
    pushIfExcluded(
      'healthMetrics',
      h.date,
      h.date,
      h,
      `HRV ${h.hrvMs ?? '—'} ms · RHR ${h.rhrBpm ?? '—'} bpm`
    );
  }
  for (const s of params.sleepRecords) {
    pushIfExcluded(
      'sleepRecords',
      s.date,
      s.date,
      s,
      `Sleep ${(s.sleepActualMinutes / 60).toFixed(1)}h (Deep ${s.deepMinutes}m · REM ${s.remMinutes}m · Light ${s.lightMinutes}m)`
    );
  }
  for (const a of params.activityLogs) {
    pushIfExcluded(
      'activityLogs',
      a.date,
      a.date,
      a,
      `${a.steps.toLocaleString()} steps · ${a.activeCalories ?? '—'} kcal · Strain ${a.strainScore}`
    );
  }
  for (const w of params.workouts) {
    pushIfExcluded(
      'workouts',
      w.id,
      w.date,
      w,
      `${w.title} (${w.durationMin} min · Strain ${w.strainScore})`
    );
  }
  for (const n of params.nutritionLogs) {
    pushIfExcluded(
      'nutritionLogs',
      n.date,
      n.date,
      n,
      `${n.calories} kcal · P ${n.proteinGrams}g / C ${n.carbsGrams}g / F ${n.fatGrams}g`
    );
  }
  for (const b of params.bodyMeasurements ?? []) {
    pushIfExcluded(
      'bodyMeasurements',
      b.date,
      b.date,
      b,
      `Weight ${b.weightKg ?? '—'} kg`
    );
  }

  return results.sort((a, b) => a.date.localeCompare(b.date));
}

function formatDateLabel(dateStr: string): string {
  const parts = dateStr.split('-');
  if (parts.length !== 3) return dateStr;
  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const monthIdx = Number(parts[1]) - 1;
  const day = Number(parts[2]);
  return `${monthNames[monthIdx] ?? parts[1]} ${day}`;
}

export function mergeUserRecordsToDailyBiometrics(
  params: HealthDataBundleInput
): DailyBiometricRecord[] {
  const allBodyMeasurements = params.bodyMeasurements ?? [];
  const excludedRecords = collectExcludedAuditRecords({
    healthMetrics: params.healthMetrics,
    sleepRecords: params.sleepRecords,
    activityLogs: params.activityLogs,
    workouts: params.workouts,
    nutritionLogs: params.nutritionLogs,
    bodyMeasurements: allBodyMeasurements,
  });
  const excludedByDate = new Map<string, FlaggedAuditRecordSummary[]>();
  for (const item of excludedRecords) {
    const list = excludedByDate.get(item.date) ?? [];
    list.push(item);
    excludedByDate.set(item.date, list);
  }

  const activeHealthMetrics = params.healthMetrics.filter((h) => !isRecordExcludedFromAnalytics(h));
  const activeSleepRecords = params.sleepRecords.filter((s) => !isRecordExcludedFromAnalytics(s));
  const activeActivityLogs = params.activityLogs.filter((a) => !isRecordExcludedFromAnalytics(a));
  const activeWorkouts = params.workouts.filter((w) => !isRecordExcludedFromAnalytics(w));
  const activeNutritionLogs = params.nutritionLogs.filter((n) => !isRecordExcludedFromAnalytics(n));
  const activeBodyMeasurements = allBodyMeasurements.filter(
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

    const trackProv = (doc: {
      source: DataSourceType;
      sourceDetail?: string;
      provenanceOrigin?: PersistedProvenanceOrigin;
      verificationStatus?: PersistedVerificationStatus;
      excludeFromAnalytics?: boolean;
      flagReason?: string;
    }) => {
      sourcesPresentSet.add(doc.source);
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

    const detailSet = new Set<string>();
    if (h?.sourceDetail) detailSet.add(h.sourceDetail);
    if (s?.sourceDetail) detailSet.add(s.sourceDetail);
    if (a?.sourceDetail) detailSet.add(a.sourceDetail);
    dayWorkouts.forEach((w) => {
      if (w.sourceDetail) detailSet.add(w.sourceDetail);
    });
    if (n?.sourceDetail) detailSet.add(n.sourceDetail);
    if (b?.sourceDetail) detailSet.add(b.sourceDetail);
    const sourceDetail = detailSet.size > 0 ? Array.from(detailSet).join(' | ') : null;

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

    const hasHrv = Boolean(h && h.hrvMs !== null && h.hrvMs > 0);
    const hasRhr = Boolean(h && h.rhrBpm !== null && h.rhrBpm > 0);

    const hrvMs = hasHrv ? h!.hrvMs! : params.profile.baselineHrvMs;
    const rhrBpm = hasRhr ? h!.rhrBpm! : params.profile.baselineRhrBpm;
    const deepMinutes = s?.deepMinutes ?? 0;
    const remMinutes = s?.remMinutes ?? 0;
    const lightMinutes = s?.lightMinutes ?? 0;
    const awakeMinutes = s?.awakeMinutes ?? 0;
    const efficiencyPct = s?.efficiencyPct ?? 90;
    const sleepActualMinutes = s?.sleepActualMinutes ?? deepMinutes + remMinutes + lightMinutes;
    const sleepPerformancePct =
      s?.sleepPerformancePct ??
      calculateSleepPerformance(sleepActualMinutes, params.profile.sleepTargetMinutes, efficiencyPct);

    const recovery = calculateRecoveryScore({
      hrvMs,
      baselineHrvMs: params.profile.baselineHrvMs,
      rhrBpm,
      baselineRhrBpm: params.profile.baselineRhrBpm,
      sleepPerformancePct,
    });

    const workoutStrainSum = dayWorkouts.reduce((acc, w) => acc + w.strainScore, 0);
    const strainScore = a?.strainScore ?? Number(Math.min(21, workoutStrainSum).toFixed(1));
    const workoutCalories = dayWorkouts.reduce((acc, w) => acc + w.caloriesBurned, 0);
    const workoutDurationMin = dayWorkouts.reduce((acc, w) => acc + w.durationMin, 0);

    const hasBodyMeasurement = Boolean(
      b && (b.weightKg !== null || b.bodyFatPct !== null || b.waistCm !== null)
    );

    const dayExcluded = excludedByDate.get(date);

    return {
      date,
      label: formatDateLabel(date),
      source,
      sourceDetail,
      sourcesPresent: Array.from(sourcesPresentSet),
      provenanceOrigin,
      verificationStatus,
      ...(dayExcluded ? { excludedRecords: dayExcluded } : {}),
      hrvMs,
      baselineHrvMs: params.profile.baselineHrvMs,
      rhrBpm,
      baselineRhrBpm: params.profile.baselineRhrBpm,
      sleepActualMinutes,
      sleepTargetMinutes: params.profile.sleepTargetMinutes,
      sleepStages: {
        deepMinutes,
        remMinutes,
        lightMinutes,
        awakeMinutes,
        efficiencyPct,
      },
      sleepPerformancePct,
      recovery,
      strainScore,
      activeCalories: a ? a.activeCalories : dayWorkouts.length > 0 ? workoutCalories : null,
      totalEnergyKcal: a?.totalEnergyKcal ?? null,
      steps: a?.steps ?? 0,
      workoutTitle: dayWorkouts.length > 0 ? dayWorkouts.map((w) => w.title).join(', ') : null,
      workoutDurationMin,
      nutritionCalories: n?.calories ?? 0,
      proteinGrams: n?.proteinGrams ?? 0,
      carbsGrams: n?.carbsGrams ?? 0,
      fatGrams: n?.fatGrams ?? 0,
      weightKg: b?.weightKg ?? null,
      bodyFatPct: b?.bodyFatPct ?? null,
      waistCm: b?.waistCm ?? null,
      completeness: {
        hasHrv,
        hasRhr,
        hasSleep: Boolean(s && s.sleepActualMinutes > 0),
        hasSleepStages: Boolean(s && s.deepMinutes + s.remMinutes + s.lightMinutes > 0),
        hasActivity: Boolean(a || dayWorkouts.length > 0),
        hasNutrition: Boolean(n),
        hasBodyMeasurement,
      },
    };
  });
}
