export type DataSourceType = 'demonstration' | 'manual' | 'google_health';

export type ProvenanceOrigin =
  | 'demonstration'
  | 'fitweb_manual'
  | 'google_health_manual'
  | 'google_health_wearable'
  | 'google_health_phone'
  | 'google_health_other';

export type PersistedProvenanceOrigin = Exclude<ProvenanceOrigin, 'demonstration'>;

export type VerificationStatus =
  | 'verified_wearable'
  | 'user_logged'
  | 'imported_non_wearable'
  | 'unverified_prefill'
  | 'flagged_questionable'
  | 'demonstration';

export type PersistedVerificationStatus = Exclude<VerificationStatus, 'demonstration'>;

export interface RecordProvenanceFields {
  provenanceOrigin?: PersistedProvenanceOrigin;
  verificationStatus?: PersistedVerificationStatus;
  excludeFromAnalytics?: boolean;
  flagReason?: string;
}

export type HealthDomainCollection =
  | 'healthMetrics'
  | 'sleepRecords'
  | 'activityLogs'
  | 'workouts'
  | 'nutritionLogs'
  | 'bodyMeasurements';

export interface FlaggedAuditRecordSummary {
  collection: HealthDomainCollection;
  docId: string;
  date: string;
  source: DataSourceType;
  provenanceOrigin: ProvenanceOrigin;
  verificationStatus: VerificationStatus;
  flagReason: string;
  summary: string;
}

export type AppSectionId =
  | 'dashboard'
  | 'recovery'
  | 'sleep'
  | 'activity'
  | 'workouts'
  | 'nutrition'
  | 'analytics'
  | 'coach'
  | 'devices'
  | 'profile'
  | 'auth';

export type ReadinessState = 'Optimal' | 'Moderate' | 'Low';

export interface RecoveryInputs {
  hrvMs: number;
  baselineHrvMs: number;
  rhrBpm: number;
  baselineRhrBpm: number;
  sleepPerformancePct: number;
}

export interface RecoveryBreakdown {
  score: number;
  readinessState: ReadinessState;
  hrvContribution: number;
  rhrContribution: number;
  sleepContribution: number;
  hrvDeltaPct: number;
  rhrDeltaBpm: number;
}

export interface HeartRateZoneMinutes {
  zone1: number;
  zone2: number;
  zone3: number;
  zone4: number;
  zone5: number;
}

export interface SleepStages {
  deepMinutes: number;
  remMinutes: number;
  lightMinutes: number;
  awakeMinutes: number;
  efficiencyPct: number;
}

export interface RecordCompleteness {
  hasHrv: boolean;
  hasRhr: boolean;
  hasSleep: boolean;
  hasSleepStages: boolean;
  hasActivity: boolean;
  hasNutrition: boolean;
  hasBodyMeasurement?: boolean;
}

export interface DailyBiometricRecord {
  date: string;
  label: string;
  source: DataSourceType;
  sourceDetail?: string | null;
  sourcesPresent?: DataSourceType[];
  provenanceOrigin?: ProvenanceOrigin | 'mixed';
  verificationStatus?: VerificationStatus | 'mixed';
  excludedRecords?: FlaggedAuditRecordSummary[];
  hrvMs: number;
  baselineHrvMs: number;
  rhrBpm: number;
  baselineRhrBpm: number;
  sleepActualMinutes: number;
  sleepTargetMinutes: number;
  sleepStages: SleepStages;
  sleepPerformancePct: number;
  recovery: RecoveryBreakdown;
  strainScore: number;
  activeCalories: number | null;
  totalEnergyKcal?: number | null;
  steps: number;
  workoutTitle: string | null;
  workoutDurationMin: number;
  nutritionCalories: number;
  proteinGrams: number;
  carbsGrams: number;
  fatGrams: number;
  weightKg?: number | null;
  bodyFatPct?: number | null;
  waistCm?: number | null;
  completeness?: RecordCompleteness;
}

export interface DatasetAggregate {
  days: 7 | 14 | 30;
  records: DailyBiometricRecord[];
  avgRecovery: number;
  avgStrain: number;
  avgSleepHours: number;
  avgHrvMs: number;
  avgRhrBpm: number;
  avgSteps: number;
  avgNutritionCalories: number;
  recoveryDeltaVsPrev: number;
}

export interface FirebaseArchitectureStatus {
  configured: boolean;
  authInitialized: boolean;
  firestoreInitialized: boolean;
  databaseId: string | null;
  projectId: string | null;
  pendingReason: string;
}
