import type {
  DailyBiometricRecord,
  DataSourceType,
  ProvenanceOrigin,
  VerificationStatus,
} from '../types/health.ts';
import {
  isRecordExcludedFromAnalytics,
  type BodyMeasurementDoc,
} from '../services/firebase/validation.ts';
import {
  DEMO_PROFILE_RECORD,
  getDemoDashboardBundle,
} from './biometrics.ts';

export type DashboardDataMode = 'personal' | 'demo';
export type AppDataMode = DashboardDataMode;

export { DEMO_PROFILE_RECORD };

export interface DemoBodyMeasurementEntry {
  date: string;
  weightKg: number;
  bodyFatPct: number;
  waistCm: number;
  sourceLabel: 'Demonstration';
}

export function getDemoBodyMeasurements(): DemoBodyMeasurementEntry[] {
  return getDemoDashboardBundle().bodyMeasurements.map((b) => ({
    date: b.date,
    weightKg: b.weightKg ?? 0,
    bodyFatPct: b.bodyFatPct ?? 0,
    waistCm: b.waistCm ?? 0,
    sourceLabel: 'Demonstration',
  }));
}

export type SourceOriginKind =
  | 'demonstration'
  | 'fitweb_manual'
  | 'google_health_manual'
  | 'google_health_wearable'
  | 'google_health_phone'
  | 'google_health_other'
  | 'google_health'
  | 'mixed';

export interface SourceProvenanceSummary {
  label: string;
  shortLabel: string;
  originKind: SourceOriginKind;
  isWearable: boolean;
  detailText: string | null;
  verificationStatus: VerificationStatus | 'mixed';
  verificationLabel: string;
  isExcluded: boolean;
}

export function formatVerificationLabel(status: VerificationStatus | 'mixed'): string {
  switch (status) {
    case 'verified_wearable':
      return 'Verified Wearable';
    case 'user_logged':
      return 'User Logged';
    case 'imported_non_wearable':
      return 'Imported Non-Wearable';
    case 'unverified_prefill':
      return 'Flagged · Prefill';
    case 'flagged_questionable':
      return 'Flagged · Excluded';
    case 'demonstration':
      return 'Demo Sample';
    case 'mixed':
      return 'Mixed Verification';
  }
}

export interface PersonalAggregateSummary {
  days: 7 | 14 | 30;
  records: DailyBiometricRecord[];
  avgRecovery: number | null;
  avgStrain: number | null;
  avgSleepHours: number | null;
  avgHrvMs: number | null;
  avgRhrBpm: number | null;
  avgSteps: number | null;
  avgNutritionCalories: number | null;
  latestWeightKg: number | null;
  latestWeightDate: string | null;
  latestBodyFatPct: number | null;
  latestWaistCm: number | null;
  latestWeightSourceLabel: string | null;
  latestWeightIsWearable: boolean;
  completeRecoveryDays: number;
  hrvDays: number;
  rhrDays: number;
  sleepDays: number;
  activityDays: number;
  nutritionDays: number;
  bodyMeasurementDays: number;
  windowStartDate: string | null;
  windowEndDate: string | null;
}

export function resolveDashboardMode(params: {
  isSignedIn: boolean;
  requestedMode: DashboardDataMode;
}): DashboardDataMode {
  if (!params.isSignedIn) return 'demo';
  return params.requestedMode;
}

export const resolveAppDataMode = resolveDashboardMode;

export function assertPersonalWriteAllowed(params: {
  isSignedIn: boolean;
  dataMode: DashboardDataMode;
}): void {
  if (!params.isSignedIn) {
    throw new Error('Please sign in first to save personal records to Firestore.');
  }
  if (params.dataMode !== 'personal') {
    throw new Error(
      'Demonstration Mode is read-only. Switch to Live Personal Data mode to save or modify Firestore records.'
    );
  }
}

export function selectBodyMeasurementsForMode(params: {
  effectiveMode: DashboardDataMode;
  personalBodyMeasurements: BodyMeasurementDoc[];
  demoBodyMeasurements?: Array<
    Omit<BodyMeasurementDoc, 'source'> & { source: DataSourceType }
  >;
}): Array<{
  date: string;
  weightKg: number | null;
  bodyFatPct: number | null;
  waistCm: number | null;
  sourceLabel: string;
  notes: string;
}> {
  if (params.effectiveMode === 'demo') {
    if (params.demoBodyMeasurements) {
      return [...params.demoBodyMeasurements]
        .sort((a, b) => b.date.localeCompare(a.date))
        .map((item) => ({
          date: item.date,
          weightKg: item.weightKg,
          bodyFatPct: item.bodyFatPct,
          waistCm: item.waistCm,
          sourceLabel: 'Demonstration',
          notes: item.notes?.trim() || 'Demonstration sample',
        }));
    }
    return getDemoBodyMeasurements()
      .slice(-7)
      .reverse()
      .map((item) => ({
        date: item.date,
        weightKg: item.weightKg,
        bodyFatPct: item.bodyFatPct,
        waistCm: item.waistCm,
        sourceLabel: item.sourceLabel,
        notes: 'Demonstration sample',
      }));
  }

  return [...params.personalBodyMeasurements]
    .filter((m) => !isRecordExcludedFromAnalytics(m))
    .sort((a, b) => b.date.localeCompare(a.date))
    .map((m) => ({
      date: m.date,
      weightKg: m.weightKg,
      bodyFatPct: m.bodyFatPct,
      waistCm: m.waistCm,
      sourceLabel: formatRecordSourceProvenance({
        source: m.source,
        sourceDetail: m.sourceDetail,
        provenanceOrigin: m.provenanceOrigin,
        verificationStatus: m.verificationStatus,
        excludeFromAnalytics: m.excludeFromAnalytics,
        flagReason: m.flagReason,
      }).label,
      notes: m.notes,
    }));
}

export function isRecordRecoveryComplete(record: DailyBiometricRecord): boolean {
  if (!record.completeness) return true;
  return record.completeness.hasHrv && record.completeness.hasRhr && record.completeness.hasSleep;
}

export function shiftIsoDate(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  if (!y || !m || !d) return dateStr;
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

export function filterBiometricsByDays(
  records: DailyBiometricRecord[],
  days: 7 | 14 | 30
): DailyBiometricRecord[] {
  if (records.length === 0) return [];
  const sorted = [...records].sort((a, b) => a.date.localeCompare(b.date));
  const latestDate = sorted[sorted.length - 1].date;
  const startDate = shiftIsoDate(latestDate, -(days - 1));
  return sorted.filter((r) => r.date >= startDate && r.date <= latestDate);
}

export function formatRecordSourceProvenance(
  record: Pick<DailyBiometricRecord, 'source' | 'sourceDetail' | 'sourcesPresent'> & {
    provenanceOrigin?: ProvenanceOrigin | 'mixed';
    verificationStatus?: VerificationStatus | 'mixed';
    excludeFromAnalytics?: boolean;
    flagReason?: string;
  }
): SourceProvenanceSummary {
  const present: DataSourceType[] =
    record.sourcesPresent && record.sourcesPresent.length > 0
      ? record.sourcesPresent
      : [record.source];

  const hasManual = present.includes('manual');
  const hasGoogleHealth = present.includes('google_health');
  const detailLower = (record.sourceDetail ?? '').toLowerCase();

  if (record.source === 'demonstration' || present.includes('demonstration')) {
    return {
      label: 'Demonstration',
      shortLabel: 'Demo',
      originKind: 'demonstration',
      isWearable: false,
      detailText: null,
      verificationStatus: 'demonstration',
      verificationLabel: formatVerificationLabel('demonstration'),
      isExcluded: false,
    };
  }

  const isExcluded = Boolean(
    record.excludeFromAnalytics === true ||
      record.verificationStatus === 'unverified_prefill' ||
      record.verificationStatus === 'flagged_questionable'
  );

  // Classify Google Health sub-origin strictly without mislabeling manual_google_health or mixed all-sources as wearable
  const hasManualGhDetail = detailLower.includes('manual_google_health');
  const hasWearableDetail =
    !hasManualGhDetail &&
    /\bwearable\b/.test(detailLower) &&
    !detailLower.includes('non-wearable') &&
    !detailLower.includes('all-sources');

  if (hasManual && hasGoogleHealth) {
    const verificationStatus: VerificationStatus | 'mixed' =
      record.verificationStatus ??
      (hasWearableDetail
        ? 'mixed'
        : hasManualGhDetail
        ? 'user_logged'
        : 'imported_non_wearable');
    return {
      label: hasManualGhDetail
        ? 'Mixed (FitWeb Manual + Google Health Manual)'
        : hasWearableDetail
        ? 'Mixed (FitWeb Manual + Google Health Wearable)'
        : 'Mixed (FitWeb Manual + Google Health)',
      shortLabel: 'Mixed',
      originKind: 'mixed',
      isWearable:
        record.provenanceOrigin === 'google_health_wearable' ||
        (record.provenanceOrigin !== 'google_health_other' && hasWearableDetail),
      detailText: record.sourceDetail ?? null,
      verificationStatus,
      verificationLabel: formatVerificationLabel(verificationStatus),
      isExcluded,
    };
  }

  if (hasGoogleHealth) {
    if (record.provenanceOrigin === 'google_health_manual' || hasManualGhDetail) {
      const verificationStatus: VerificationStatus | 'mixed' =
        record.verificationStatus ?? 'user_logged';
      return {
        label: 'Google Health (Manual Entry)',
        shortLabel: 'GH Manual',
        originKind: 'google_health_manual',
        isWearable: false,
        detailText: record.sourceDetail ?? null,
        verificationStatus,
        verificationLabel: formatVerificationLabel(verificationStatus),
        isExcluded,
      };
    }
    if (
      record.provenanceOrigin === 'google_health_wearable' ||
      (!record.provenanceOrigin && hasWearableDetail)
    ) {
      const verificationStatus: VerificationStatus | 'mixed' =
        record.verificationStatus ?? 'verified_wearable';
      return {
        label: 'Google Health (Wearable)',
        shortLabel: 'GH Wearable',
        originKind: 'google_health_wearable',
        isWearable: true,
        detailText: record.sourceDetail ?? null,
        verificationStatus,
        verificationLabel: formatVerificationLabel(verificationStatus),
        isExcluded,
      };
    }
    if (record.provenanceOrigin === 'google_health_phone' || detailLower.includes('phone')) {
      const verificationStatus: VerificationStatus | 'mixed' =
        record.verificationStatus ?? 'imported_non_wearable';
      return {
        label: 'Google Health (Phone)',
        shortLabel: 'GH Phone',
        originKind: 'google_health_phone',
        isWearable: false,
        detailText: record.sourceDetail ?? null,
        verificationStatus,
        verificationLabel: formatVerificationLabel(verificationStatus),
        isExcluded,
      };
    }
    if (record.provenanceOrigin === 'google_health_other') {
      const verificationStatus: VerificationStatus | 'mixed' =
        record.verificationStatus ?? 'imported_non_wearable';
      return {
        label: 'Google Health (Non-Wearable)',
        shortLabel: 'GH Non-Wearable',
        originKind: 'google_health_other',
        isWearable: false,
        detailText: record.sourceDetail ?? null,
        verificationStatus,
        verificationLabel: formatVerificationLabel(verificationStatus),
        isExcluded,
      };
    }
    const verificationStatus: VerificationStatus | 'mixed' =
      record.verificationStatus ?? 'imported_non_wearable';
    return {
      label: 'Google Health',
      shortLabel: 'Google Health',
      originKind: 'google_health',
      isWearable: false,
      detailText: record.sourceDetail ?? null,
      verificationStatus,
      verificationLabel: formatVerificationLabel(verificationStatus),
      isExcluded,
    };
  }

  const verificationStatus: VerificationStatus | 'mixed' =
    record.verificationStatus ?? 'user_logged';
  return {
    label: 'Manual (FitWeb)',
    shortLabel: 'Manual',
    originKind: 'fitweb_manual',
    isWearable: false,
    detailText: record.sourceDetail ?? null,
    verificationStatus,
    verificationLabel: formatVerificationLabel(verificationStatus),
    isExcluded,
  };
}

function avgOrNull(values: number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

export function buildPersonalAggregate(
  records: DailyBiometricRecord[],
  days: 7 | 14 | 30
): PersonalAggregateSummary {
  const slice = filterBiometricsByDays(records, days);

  const completeRec = slice
    .filter((r) => isRecordRecoveryComplete(r))
    .map((r) => r.recovery.score);
  const hrvVals = slice
    .filter((r) => !r.completeness || r.completeness.hasHrv)
    .map((r) => r.hrvMs);
  const rhrVals = slice
    .filter((r) => !r.completeness || r.completeness.hasRhr)
    .map((r) => r.rhrBpm);
  const sleepVals = slice
    .filter((r) => !r.completeness || r.completeness.hasSleep)
    .map((r) => r.sleepActualMinutes / 60);
  const activitySlice = slice.filter((r) => !r.completeness || r.completeness.hasActivity);
  const nutritionVals = slice
    .filter((r) => !r.completeness || r.completeness.hasNutrition)
    .map((r) => r.nutritionCalories);
  const bodySlice = slice.filter(
    (r) => r.weightKg !== undefined && r.weightKg !== null && Number.isFinite(r.weightKg)
  );

  const recAvg = avgOrNull(completeRec);
  const hrvAvg = avgOrNull(hrvVals);
  const rhrAvg = avgOrNull(rhrVals);
  const sleepAvg = avgOrNull(sleepVals);
  const strainAvg = avgOrNull(activitySlice.map((r) => r.strainScore));
  const stepsAvg = avgOrNull(activitySlice.map((r) => r.steps));
  const nutritionAvg = avgOrNull(nutritionVals);

  const latestBodyRecord =
    bodySlice.length > 0
      ? bodySlice[bodySlice.length - 1]
      : [...records]
          .sort((a, b) => a.date.localeCompare(b.date))
          .reverse()
          .find((r) => r.weightKg !== undefined && r.weightKg !== null) ?? null;

  const latestWeightProv = latestBodyRecord
    ? formatRecordSourceProvenance(latestBodyRecord)
    : null;

  const windowEndDate = slice.length > 0 ? slice[slice.length - 1].date : null;
  const windowStartDate = windowEndDate ? shiftIsoDate(windowEndDate, -(days - 1)) : null;

  return {
    days,
    records: slice,
    avgRecovery: recAvg !== null ? Math.round(recAvg) : null,
    avgStrain: strainAvg !== null ? Number(strainAvg.toFixed(1)) : null,
    avgSleepHours: sleepAvg !== null ? Number(sleepAvg.toFixed(1)) : null,
    avgHrvMs: hrvAvg !== null ? Math.round(hrvAvg) : null,
    avgRhrBpm: rhrAvg !== null ? Math.round(rhrAvg) : null,
    avgSteps: stepsAvg !== null ? Math.round(stepsAvg) : null,
    avgNutritionCalories: nutritionAvg !== null ? Math.round(nutritionAvg) : null,
    latestWeightKg: latestBodyRecord?.weightKg ?? null,
    latestWeightDate: latestBodyRecord?.date ?? null,
    latestBodyFatPct: latestBodyRecord?.bodyFatPct ?? null,
    latestWaistCm: latestBodyRecord?.waistCm ?? null,
    latestWeightSourceLabel: latestWeightProv?.label ?? null,
    latestWeightIsWearable: latestWeightProv?.isWearable ?? false,
    completeRecoveryDays: completeRec.length,
    hrvDays: hrvVals.length,
    rhrDays: rhrVals.length,
    sleepDays: sleepVals.length,
    activityDays: activitySlice.length,
    nutritionDays: nutritionVals.length,
    bodyMeasurementDays: bodySlice.length,
    windowStartDate,
    windowEndDate,
  };
}
