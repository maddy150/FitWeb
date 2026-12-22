export interface ExportedDatasetMeta {
  name: string;
  authors: string;
  publication: string;
  repository: string;
  license: string;
  role: string;
  device: string;
}

export interface ExportedVariantManifestEntry {
  exported: boolean;
  file?: string;
  sizeMb?: number;
  features?: string[];
  kmeansClusters?: number;
  hasWithinPersonForest?: boolean;
  parityVerified?: boolean;
  reason?: string;
}

export interface ExportedModelManifest {
  bundleVersion: string;
  schemaVersion: string;
  targetContract: string;
  exportedAt: string;
  datasets: Record<string, ExportedDatasetMeta>;
  excludedIncompatibleFeatures: Array<{
    source_dataset: string;
    source_field: string;
    reason: string;
  }>;
  variants: Record<string, ExportedVariantManifestEntry>;
  disclaimer: string;
}

export interface RobustScalerParams {
  method: string;
  featureNames: string[];
  medians: number[];
  iqrs: number[];
  means: number[];
  stds: number[];
  clipLow: number[];
  clipHigh: number[];
}

export interface WinsorizedZScoreScalerParams {
  method: string;
  featureNames: string[];
  means: number[];
  stds: number[];
  clipLow: number[];
  clipHigh: number[];
  zClip: number;
}

export interface ClusterProfileFeatureStat {
  unit: string;
  median: number;
  mean: number;
  std: number;
  q25: number;
  q75: number;
}

export interface ClusterProfile {
  clusterId: number;
  label: string;
  topDrivers: Array<{
    feature: string;
    scaledCentroid: number;
    direction: 'above_median' | 'below_median';
  }>;
  trainCount: number;
  trainShare: number;
  radiusP95Scaled: number;
  centroidScaled: number[];
  centroidOriginalMedian: number[];
  featureStats: Record<string, ClusterProfileFeatureStat>;
}

export interface KMeansExportData {
  k: number;
  scaler?: WinsorizedZScoreScalerParams;
  centroidsScaled: number[][];
  clusterRadiusP95Scaled: number[];
  clusterProfiles: ClusterProfile[];
}

export interface IsolationTreeSerialized {
  subsetFeatures: number[];
  featureIndices: number[];
  thresholds: number[];
  leftChildren: number[];
  rightChildren: number[];
  nNodeSamples: number[];
}

export interface IsolationForestSerialized {
  algorithm: 'IsolationForest';
  nEstimators: number;
  maxSamples: number;
  cFactor: number;
  offset: number;
  scoreConvention: string;
  trees: IsolationTreeSerialized[];
}

export interface ScoreCalibration {
  contamination?: number;
  trainRawScoreQuantiles: Record<string, number>;
  trainDecisionQuantiles: Record<string, number>;
  trainAnomalyRateDefaultThreshold: number;
}

export interface ExportedModelVariantBundle {
  bundleVersion: string;
  schemaVersion: string;
  targetContract: string;
  exportedAt: string;
  variantName: string;
  description: string;
  featureNames: string[];
  units: Record<string, string>;
  featureDescriptions: Record<string, string>;
  physiologicalBounds: Record<string, { min: number; max: number }>;
  trainingData: {
    primaryDataset: string;
    trainRows: number;
    trainParticipants: number;
    holdoutTestRows: number;
    holdoutTestParticipants: number;
  };
  scaler: RobustScalerParams;
  kmeans: KMeansExportData;
  isolationForest: {
    calibration: ScoreCalibration;
    parityCheck: {
      verified: boolean;
      rowsChecked: number;
      maxAbsRawScoreDiff: number;
      maxAbsDecisionDiff: number;
      tolerance: number;
    };
    forest: IsolationForestSerialized;
  };
  isolationForestWithinPerson:
    | {
        trained: false;
        reason?: string;
      }
    | {
        trained: true;
        trainRows: number;
        trainParticipants: number;
        minDaysPerPerson: number;
        inputDefinition: string;
        calibration: ScoreCalibration;
        forest: IsolationForestSerialized;
      };
  evaluation?: Record<string, unknown>;
  limitations: string[];
}

export interface FeatureContribution {
  feature: string;
  label: string;
  value: number;
  unit: string;
  scaledValue: number;
  referenceMedian: number;
  direction: 'above' | 'below' | 'near_median';
}

export interface GlobalClusterResult {
  date: string;
  clusterId: number;
  label: string;
  distanceScaled: number;
  radiusP95Scaled: number;
  normalizedDistance: number;
  isWithinCohortCore: boolean;
  similarityScorePct: number;
  trainSharePct: number;
  topDrivers: ClusterProfile['topDrivers'];
  windowDistribution: Array<{
    clusterId: number;
    label: string;
    dayCount: number;
    sharePct: number;
  }>;
}

export interface IsolationForestEvaluationResult {
  date: string;
  scope: 'global_cohort' | 'within_person_deviation';
  rawScore: number;
  decisionFunction: number;
  avgPathLength: number;
  isAnomalous: boolean;
  percentileRankEstimate: number;
  severity: 'normal' | 'elevated' | 'unusual';
  topContributors: FeatureContribution[];
}

export interface VariantInferenceResult {
  variantName: string;
  primaryDataset: string;
  datasetLabel: string;
  description: string;
  features: string[];
  eligibleDaysCount: number;
  latestEligibleDate: string;
  trainRows: number;
  trainParticipants: number;
  globalCluster: GlobalClusterResult;
  globalAnomaly: IsolationForestEvaluationResult;
  withinPersonAnomaly: IsolationForestEvaluationResult | null;
  withinPersonStatus: {
    available: boolean;
    requiredDays: number;
    actualDays: number;
    reason: string;
  };
  anomalousDatesInHistory: Array<{
    date: string;
    scope: 'global_cohort' | 'within_person_deviation';
    rawScore: number;
    percentileRankEstimate: number;
    primaryDriver: string;
  }>;
  limitations: string[];
}

export interface SkippedVariantInfo {
  variantName: string;
  primaryDataset: string;
  requiredFeatures: string[];
  missingFeaturesOnLatest: string[];
  eligibleDaysCount: number;
  reason: string;
}

export interface PersonalRobustBaseline {
  metric: string;
  label: string;
  unit: string;
  sampleCount: number;
  minRequired: number;
  isSufficient: boolean;
  median: number | null;
  mad: number | null;
  robustStd: number | null;
  mean: number | null;
  q25: number | null;
  q75: number | null;
  latestValue: number | null;
  latestDate: string | null;
  latestModifiedZ: number | null;
  deviationStatus: 'insufficient' | 'typical' | 'notable_shift' | 'strong_shift';
  provenanceBreakdown: {
    verifiedWearable: number;
    userLogged: number;
    importedNonWearable: number;
    demonstration: number;
    mixed: number;
  };
}

export interface PersonalTrendChange {
  metric: string;
  label: string;
  unit: string;
  recentLabel: string;
  priorLabel: string;
  recentMedian: number;
  priorMedian: number;
  delta: number;
  deltaPct: number | null;
  direction: 'increasing' | 'decreasing' | 'stable';
  recentCount: number;
  priorCount: number;
}

export interface PersonalRelationship {
  id: string;
  sourceMetric: string;
  targetMetric: string;
  sourceLabel: string;
  targetLabel: string;
  lagDays: 0 | 1;
  pairedDays: number;
  spearmanRho: number;
  strength: 'weak' | 'moderate' | 'strong';
  direction: 'positive' | 'negative';
  confidence: 'exploratory' | 'moderate';
  summary: string;
}

export interface PersonalBehaviouralPattern {
  id: string;
  title: string;
  comparisonType: 'workout_vs_rest' | 'weekday_vs_weekend';
  sampleSummary: string;
  observation: string;
}

export interface PersonalIntelligenceSummary {
  totalDaysAnalyzed: number;
  verifiedWearableDays: number;
  personalModelReady: boolean;
  personalModelMinDays: number;
  personalModelNote: string;
  baselines: PersonalRobustBaseline[];
  deviations: Array<{
    date: string;
    metric: string;
    label: string;
    unit: string;
    value: number;
    personalMedian: number;
    modifiedZ: number;
    direction: 'higher' | 'lower';
    severity: 'notable' | 'strong';
  }>;
  trendChanges: PersonalTrendChange[];
  behaviouralPatterns: PersonalBehaviouralPattern[];
  relationships: PersonalRelationship[];
}

export interface HybridFinding {
  id: string;
  scope: 'global' | 'personal' | 'hybrid';
  title: string;
  patternType: 'archetype' | 'anomaly' | 'baseline_shift' | 'relationship' | 'insufficient_data';
  summary: string;
  contributingMetrics: string[];
  supportingDays: number;
  confidence: 'insufficient' | 'low' | 'moderate' | 'high';
  limitation: string;
}

export interface HybridMlInsightsResponse {
  bundleVersion: string;
  targetContract: string;
  computedAt: string;
  mode: 'personal' | 'demo';
  isSimulatedDemo: boolean;
  ownerScope: string;
  status: 'ok' | 'partial' | 'insufficient_data';
  statusMessage: string;
  historyDaysTotal: number;
  dateRange: {
    startDate: string | null;
    endDate: string | null;
  };
  weighting: {
    personalInfluencePct: number;
    globalInfluencePct: number;
    stage: 'cold_start' | 'early_adaptation' | 'growing_history' | 'personalized';
    rationale: string;
  };
  selectedPrimaryVariant: string | null;
  executedVariants: VariantInferenceResult[];
  skippedVariants: SkippedVariantInfo[];
  personal: PersonalIntelligenceSummary;
  hybridFindings: HybridFinding[];
  provenanceSummary: {
    verifiedWearableDays: number;
    userLoggedDays: number;
    importedNonWearableDays: number;
    demonstrationDays: number;
    mixedDays: number;
    excludedAuditCount: number;
  };
  existingPhase3Summary?: {
    anomaliesCount: number;
    sufficientBaselineMetrics: string[];
  };
  disclaimer: string;
}
