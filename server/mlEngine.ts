import fs from 'node:fs';
import path from 'node:path';
import type { AnalyticsDayRecord, HealthAnomalyInsight, PersonalBaselines } from '../src/utils/analyticsEngine.ts';
import type {
  ExportedModelManifest,
  ExportedModelVariantBundle,
  FeatureContribution,
  GlobalClusterResult,
  HybridFinding,
  HybridMlInsightsResponse,
  IsolationForestEvaluationResult,
  IsolationForestSerialized,
  PersonalBehaviouralPattern,
  PersonalIntelligenceSummary,
  PersonalRelationship,
  PersonalRobustBaseline,
  PersonalTrendChange,
  RobustScalerParams,
  ScoreCalibration,
  SkippedVariantInfo,
  VariantInferenceResult,
  WinsorizedZScoreScalerParams,
} from '../src/types/ml.ts';

const MODELS_DIR = path.resolve(process.cwd(), 'server', 'models');

// Preferred richness ranking when choosing the primary global model variant
export const VARIANT_PRIORITY_ORDER: readonly string[] = [
  'full_biometric_hrv',
  'activity_sleep_stages',
  'cardio_activity_sleep',
  'energy_activity_sleep',
  'core_activity_sleep',
];

const FEATURE_LABELS: Record<string, string> = {
  hrv_rmssd_ms: 'HRV (RMSSD)',
  rhr_bpm: 'Resting HR',
  sleep_actual_min: 'Sleep Duration',
  sleep_efficiency_pct: 'Sleep Efficiency',
  sleep_deep_min: 'Deep Sleep',
  sleep_rem_min: 'REM Sleep',
  sleep_light_min: 'Light Sleep',
  sleep_awake_min: 'Awake Time',
  steps: 'Steps',
  active_minutes: 'Active Minutes',
  light_active_minutes: 'Light Activity',
  active_energy_kcal: 'Active Energy',
  total_energy_kcal: 'Total Energy (TDEE)',
  weight_kg: 'Body Weight',
  body_fat_pct: 'Body Fat',
};

const DATASET_LABELS: Record<string, string> = {
  lifesnaps: 'LifeSnaps cohort (Fitbit Sense, CC BY 4.0)',
  pmdata: 'PMData cohort (Fitbit Versa 2, CC BY-NC 4.0)',
};

const MIN_BASELINE_DAYS = 5;
const MIN_RELATIONSHIP_DAYS = 6;
const MIN_TREND_SPLIT_DAYS = 6;
const PERSONAL_MODEL_READY_DAYS = 30;
const WITHIN_PERSON_MIN_DAYS = 10;

const cachedRegistry: {
  loaded: boolean;
  manifest: ExportedModelManifest | null;
  variants: Map<string, ExportedModelVariantBundle>;
} = {
  loaded: false,
  manifest: null,
  variants: new Map(),
};

export function loadGlobalModelRegistry(modelsDir: string = MODELS_DIR): {
  manifest: ExportedModelManifest;
  variants: Map<string, ExportedModelVariantBundle>;
} {
  if (modelsDir === MODELS_DIR && cachedRegistry.loaded && cachedRegistry.manifest) {
    return { manifest: cachedRegistry.manifest, variants: cachedRegistry.variants };
  }

  const manifestPath = path.join(modelsDir, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8')) as ExportedModelManifest;
  const variants = new Map<string, ExportedModelVariantBundle>();

  for (const [name, entry] of Object.entries(manifest.variants)) {
    if (!entry.exported || !entry.file) continue;
    const bundlePath = path.join(modelsDir, entry.file);
    if (!fs.existsSync(bundlePath)) continue;
    const bundle = JSON.parse(fs.readFileSync(bundlePath, 'utf-8')) as ExportedModelVariantBundle;
    variants.set(name, bundle);
  }

  if (modelsDir === MODELS_DIR) {
    cachedRegistry.loaded = true;
    cachedRegistry.manifest = manifest;
    cachedRegistry.variants = variants;
  }

  return { manifest, variants };
}

// ---------------------------------------------------------------------------
// Exact Pure-TypeScript Math (matches ml/model_math.py bit-for-bit)
// ---------------------------------------------------------------------------

export function averagePathLengthC(n: number): number {
  if (n <= 1) return 0;
  if (n === 2) return 1;
  const eulerGamma = 0.5772156649015329;
  return 2 * (Math.log(n - 1) + eulerGamma) - (2 * (n - 1)) / n;
}

export function applyRobustScale(row: number[], scaler: RobustScalerParams): number[] {
  return row.map((v, i) => {
    const low = scaler.clipLow[i];
    const high = scaler.clipHigh[i];
    const clipped = Math.min(high, Math.max(low, v));
    const scale = scaler.iqrs[i] !== 0 ? scaler.iqrs[i] : 1;
    return (clipped - scaler.medians[i]) / scale;
  });
}

export function applyWinsorizedZScale(
  row: number[],
  scaler: WinsorizedZScoreScalerParams
): number[] {
  const zClip = Number.isFinite(scaler.zClip) ? scaler.zClip : 3.0;
  return row.map((v, i) => {
    const clipped = Math.min(scaler.clipHigh[i], Math.max(scaler.clipLow[i], v));
    const std = scaler.stds[i] !== 0 ? scaler.stds[i] : 1;
    const z = (clipped - scaler.means[i]) / std;
    return Math.min(zClip, Math.max(-zClip, z));
  });
}

export function scoreIsolationForestRow(
  forest: IsolationForestSerialized,
  scaledRow: number[]
): { rawScore: number; decisionFunction: number; avgPathLength: number } {
  const trees = forest.trees;
  const cMax = forest.cFactor;
  const offset = forest.offset;

  if (!trees.length || cMax <= 0) {
    return { rawScore: 0.5, decisionFunction: 0, avgPathLength: 0 };
  }

  let totalDepth = 0;
  for (let t = 0; t < trees.length; t++) {
    const tree = trees[t];
    const subset = tree.subsetFeatures;
    const featIndices = tree.featureIndices;
    const thresholds = tree.thresholds;
    const leftChildren = tree.leftChildren;
    const rightChildren = tree.rightChildren;
    const nSamples = tree.nNodeSamples;

    let node = 0;
    let depth = 0;
    while (leftChildren[node] !== rightChildren[node]) {
      const localFeat = featIndices[node];
      const globalFeat = subset[localFeat];
      if (scaledRow[globalFeat] <= thresholds[node]) {
        node = leftChildren[node];
      } else {
        node = rightChildren[node];
      }
      depth += 1;
    }

    totalDepth += depth + averagePathLengthC(nSamples[node]);
  }

  const avgPathLength = totalDepth / trees.length;
  const rawScore = Math.pow(2, -avgPathLength / cMax);
  const decisionFunction = -rawScore - offset;
  return { rawScore, decisionFunction, avgPathLength };
}

export function estimatePercentileFromQuantiles(
  value: number,
  quantiles: Record<string, number>
): number {
  const points: Array<[number, number]> = [
    [1, quantiles['p01']],
    [5, quantiles['p05']],
    [10, quantiles['p10']],
    [25, quantiles['p25']],
    [50, quantiles['p50']],
    [75, quantiles['p75']],
    [90, quantiles['p90']],
    [95, quantiles['p95']],
    [99, quantiles['p99']],
  ].filter((p): p is [number, number] => typeof p[1] === 'number' && Number.isFinite(p[1]));

  if (points.length === 0) return 50;
  if (value <= points[0][1]) return points[0][0];
  if (value >= points[points.length - 1][1]) return 99;

  for (let i = 0; i < points.length - 1; i++) {
    const [pA, vA] = points[i];
    const [pB, vB] = points[i + 1];
    if (value >= vA && value <= vB) {
      if (vB - vA < 1e-12) return pB;
      return Math.round(pA + ((value - vA) / (vB - vA)) * (pB - pA));
    }
  }
  return 50;
}

function euclideanDistance(a: number[], b: number[]): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    const d = a[i] - b[i];
    sum += d * d;
  }
  return Math.sqrt(sum);
}

export function assignKMeansClusterId(
  kmeans: ExportedModelVariantBundle['kmeans'],
  rawRow: number[],
  fallbackScaler: RobustScalerParams
): { clusterId: number; distanceScaled: number; radiusP95Scaled: number } {
  const scaled = kmeans.scaler
    ? applyWinsorizedZScale(rawRow, kmeans.scaler)
    : applyRobustScale(rawRow, fallbackScaler);

  let bestId = 0;
  let bestDist = Infinity;
  for (let c = 0; c < kmeans.centroidsScaled.length; c++) {
    const dist = euclideanDistance(scaled, kmeans.centroidsScaled[c]);
    if (dist < bestDist) {
      bestDist = dist;
      bestId = c;
    }
  }
  const radius = kmeans.clusterRadiusP95Scaled[bestId] ?? 1;
  return {
    clusterId: bestId,
    distanceScaled: bestDist,
    radiusP95Scaled: radius > 0 ? radius : 1,
  };
}

// ---------------------------------------------------------------------------
// Strict FitWeb Feature Extraction (zero imputation, zero unit substitution)
// ---------------------------------------------------------------------------

export function extractCanonicalFeatureMap(record: AnalyticsDayRecord): Record<string, number | null> {
  return {
    hrv_rmssd_ms: record.hrvMs,
    rhr_bpm: record.rhrBpm,
    sleep_actual_min: record.sleepActualMinutes,
    sleep_efficiency_pct: record.sleepEfficiencyPct,
    sleep_deep_min: record.sleepStages ? record.sleepStages.deepMinutes : null,
    sleep_rem_min: record.sleepStages ? record.sleepStages.remMinutes : null,
    sleep_light_min: record.sleepStages ? record.sleepStages.lightMinutes : null,
    sleep_awake_min: record.sleepStages ? record.sleepStages.awakeMinutes : null,
    steps: record.steps,
    active_minutes: typeof record.activeMinutes === 'number' ? record.activeMinutes : null,
    // Strictly keep active_energy_kcal and total_energy_kcal separate!
    active_energy_kcal: record.activeCalories,
    total_energy_kcal: record.totalEnergyKcal,
    weight_kg: record.weightKg,
    body_fat_pct: record.bodyFatPct,
  };
}

function extractValidVectorForVariant(
  record: AnalyticsDayRecord,
  bundle: ExportedModelVariantBundle
): number[] | null {
  const map = extractCanonicalFeatureMap(record);
  const vec: number[] = [];
  for (const fname of bundle.featureNames) {
    const val = map[fname];
    if (typeof val !== 'number' || !Number.isFinite(val)) {
      return null;
    }
    const bounds = bundle.physiologicalBounds[fname];
    if (bounds && (val < bounds.min || val > bounds.max)) {
      return null;
    }
    vec.push(val);
  }
  return vec;
}

// ---------------------------------------------------------------------------
// Robust Statistical Helpers (Personal Intelligence)
// ---------------------------------------------------------------------------

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function quantile(values: number[], q: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length === 1) return sorted[0];
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

function mad(values: number[], med?: number): number {
  const m = med ?? median(values);
  const absDevs = values.map((v) => Math.abs(v - m));
  return median(absDevs);
}

function mean(values: number[]): number {
  return values.reduce((a, b) => a + b, 0) / values.length;
}

function roundTo(val: number, decimals = 2): number {
  const f = Math.pow(10, decimals);
  return Math.round(val * f) / f;
}

function assignAverageRanks(values: number[]): number[] {
  const indexed = values.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);
  const ranks = new Array<number>(values.length);
  let i = 0;
  while (i < indexed.length) {
    let j = i;
    while (j + 1 < indexed.length && indexed[j + 1].v === indexed[i].v) {
      j += 1;
    }
    const avgRank = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) {
      ranks[indexed[k].i] = avgRank;
    }
    i = j + 1;
  }
  return ranks;
}

export function computeSpearmanRho(xs: number[], ys: number[]): number | null {
  if (xs.length !== ys.length || xs.length < 4) return null;
  const rx = assignAverageRanks(xs);
  const ry = assignAverageRanks(ys);
  const mx = mean(rx);
  const my = mean(ry);
  let num = 0;
  let dx = 0;
  let dy = 0;
  for (let i = 0; i < rx.length; i++) {
    const a = rx[i] - mx;
    const b = ry[i] - my;
    num += a * b;
    dx += a * a;
    dy += b * b;
  }
  const denom = Math.sqrt(dx * dy);
  if (denom < 1e-12) return null;
  return num / denom;
}

function rankFeatureContributions(
  bundle: ExportedModelVariantBundle,
  rawRow: number[],
  scaledRow: number[],
  referenceMedians: number[]
): FeatureContribution[] {
  return bundle.featureNames
    .map((fname, idx) => {
      const scaledVal = scaledRow[idx];
      const absScaled = Math.abs(scaledVal);
      const direction: FeatureContribution['direction'] =
        absScaled < 0.35 ? 'near_median' : scaledVal > 0 ? 'above' : 'below';
      return {
        feature: fname,
        label: FEATURE_LABELS[fname] ?? fname,
        value: roundTo(rawRow[idx], 1),
        unit: bundle.units[fname] ?? '',
        scaledValue: roundTo(scaledVal, 2),
        referenceMedian: roundTo(referenceMedians[idx], 1),
        direction,
      };
    })
    .sort((a, b) => Math.abs(b.scaledValue) - Math.abs(a.scaledValue));
}

function buildAnomalyResult(params: {
  date: string;
  scope: 'global_cohort' | 'within_person_deviation';
  forest: IsolationForestSerialized;
  calibration: ScoreCalibration;
  rawRow: number[];
  scaledRow: number[];
  bundle: ExportedModelVariantBundle;
  referenceMedians: number[];
}): IsolationForestEvaluationResult {
  const scored = scoreIsolationForestRow(params.forest, params.scaledRow);
  const pct = estimatePercentileFromQuantiles(
    scored.rawScore,
    params.calibration.trainRawScoreQuantiles
  );
  const isAnomalous = scored.decisionFunction < 0;
  const severity: IsolationForestEvaluationResult['severity'] =
    isAnomalous || pct >= 95 ? 'unusual' : pct >= 85 ? 'elevated' : 'normal';

  return {
    date: params.date,
    scope: params.scope,
    rawScore: roundTo(scored.rawScore, 4),
    decisionFunction: roundTo(scored.decisionFunction, 4),
    avgPathLength: roundTo(scored.avgPathLength, 3),
    isAnomalous,
    percentileRankEstimate: pct,
    severity,
    topContributors: rankFeatureContributions(
      params.bundle,
      params.rawRow,
      params.scaledRow,
      params.referenceMedians
    ).slice(0, 4),
  };
}

function computeProvenanceCounts(records: AnalyticsDayRecord[]) {
  const counts = {
    verifiedWearable: 0,
    userLogged: 0,
    importedNonWearable: 0,
    demonstration: 0,
    mixed: 0,
  };
  for (const r of records) {
    const v = r.verificationStatus;
    if (v === 'verified_wearable') counts.verifiedWearable += 1;
    else if (v === 'user_logged') counts.userLogged += 1;
    else if (v === 'imported_non_wearable') counts.importedNonWearable += 1;
    else if (v === 'demonstration') counts.demonstration += 1;
    else if (v === 'mixed') counts.mixed += 1;
    else if (r.source === 'demonstration') counts.demonstration += 1;
    else if (r.source === 'manual') counts.userLogged += 1;
    else counts.importedNonWearable += 1;
  }
  return counts;
}

function parseIsoDayNumber(dateStr: string): number {
  const [y, m, d] = dateStr.split('-').map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / 86_400_000);
}

// ---------------------------------------------------------------------------
// Personal Intelligence Engine (robust statistics, strictly user-isolated)
// ---------------------------------------------------------------------------

export function computePersonalIntelligence(
  timeline: AnalyticsDayRecord[]
): PersonalIntelligenceSummary {
  const sorted = [...timeline].sort((a, b) => a.date.localeCompare(b.date));
  const metricDefs: Array<{
    key: string;
    label: string;
    unit: string;
    getter: (r: AnalyticsDayRecord) => number | null;
  }> = [
    { key: 'hrvMs', label: 'HRV (RMSSD)', unit: 'ms', getter: (r) => r.hrvMs },
    { key: 'rhrBpm', label: 'Resting HR', unit: 'bpm', getter: (r) => r.rhrBpm },
    { key: 'sleepActualMinutes', label: 'Sleep Duration', unit: 'min', getter: (r) => r.sleepActualMinutes },
    { key: 'sleepEfficiencyPct', label: 'Sleep Efficiency', unit: '%', getter: (r) => r.sleepEfficiencyPct },
    { key: 'steps', label: 'Daily Steps', unit: 'steps', getter: (r) => r.steps },
    {
      key: 'activeMinutes',
      label: 'Active Minutes',
      unit: 'min',
      getter: (r) => (typeof r.activeMinutes === 'number' ? r.activeMinutes : null),
    },
    { key: 'activeCalories', label: 'Active Energy', unit: 'kcal', getter: (r) => r.activeCalories },
    { key: 'totalEnergyKcal', label: 'Total Energy (TDEE)', unit: 'kcal', getter: (r) => r.totalEnergyKcal },
    { key: 'weightKg', label: 'Body Weight', unit: 'kg', getter: (r) => r.weightKg },
  ];

  const baselines: PersonalRobustBaseline[] = [];
  const deviations: PersonalIntelligenceSummary['deviations'] = [];
  const trendChanges: PersonalTrendChange[] = [];

  for (const def of metricDefs) {
    const samples = sorted
      .map((r) => ({ record: r, value: def.getter(r) }))
      .filter((s): s is { record: AnalyticsDayRecord; value: number } =>
        typeof s.value === 'number' && Number.isFinite(s.value)
      );
    const values = samples.map((s) => s.value);
    const latest = samples.length > 0 ? samples[samples.length - 1] : null;
    const isSufficient = samples.length >= MIN_BASELINE_DAYS;
    const prov = computeProvenanceCounts(samples.map((s) => s.record));

    let medVal: number | null = null;
    let madVal: number | null = null;
    let robustStd: number | null = null;
    let meanVal: number | null = null;
    let q25Val: number | null = null;
    let q75Val: number | null = null;
    let modZ: number | null = null;
    let devStatus: PersonalRobustBaseline['deviationStatus'] = 'insufficient';

    if (values.length > 0) {
      medVal = roundTo(median(values), 1);
      meanVal = roundTo(mean(values), 1);
      q25Val = roundTo(quantile(values, 0.25), 1);
      q75Val = roundTo(quantile(values, 0.75), 1);
      const rawMad = mad(values, median(values));
      madVal = roundTo(rawMad, 2);
      const rStd = 1.4826 * rawMad;
      robustStd = roundTo(rStd, 2);

      if (isSufficient && latest) {
        const denom = Math.max(rStd, Math.max(Math.abs(median(values)) * 0.03, 0.5));
        modZ = roundTo((latest.value - median(values)) / denom, 2);
        const absZ = Math.abs(modZ);
        devStatus = absZ >= 2.2 ? 'strong_shift' : absZ >= 1.4 ? 'notable_shift' : 'typical';
        if (absZ >= 1.4) {
          deviations.push({
            date: latest.record.date,
            metric: def.key,
            label: def.label,
            unit: def.unit,
            value: roundTo(latest.value, 1),
            personalMedian: medVal,
            modifiedZ: modZ,
            direction: modZ >= 0 ? 'higher' : 'lower',
            severity: absZ >= 2.2 ? 'strong' : 'notable',
          });
        }
      }
    }

    baselines.push({
      metric: def.key,
      label: def.label,
      unit: def.unit,
      sampleCount: samples.length,
      minRequired: MIN_BASELINE_DAYS,
      isSufficient,
      median: medVal,
      mad: madVal,
      robustStd,
      mean: meanVal,
      q25: q25Val,
      q75: q75Val,
      latestValue: latest ? roundTo(latest.value, 1) : null,
      latestDate: latest ? latest.record.date : null,
      latestModifiedZ: modZ,
      deviationStatus: devStatus,
      provenanceBreakdown: prov,
    });

    // Trend changes (recent half vs prior half once >= 6 logged days exist)
    if (samples.length >= MIN_TREND_SPLIT_DAYS) {
      const splitIdx = Math.floor(samples.length / 2);
      const priorSlice = samples.slice(0, splitIdx);
      const recentSlice = samples.slice(splitIdx);
      const priorMed = median(priorSlice.map((s) => s.value));
      const recentMed = median(recentSlice.map((s) => s.value));
      const delta = recentMed - priorMed;
      const deltaPct = priorMed > 0 ? roundTo((delta / priorMed) * 100, 1) : null;
      const pctMag = deltaPct !== null ? Math.abs(deltaPct) : 0;
      const direction: PersonalTrendChange['direction'] =
        pctMag < 3 && Math.abs(delta) < 1 ? 'stable' : delta > 0 ? 'increasing' : 'decreasing';

      trendChanges.push({
        metric: def.key,
        label: def.label,
        unit: def.unit,
        recentLabel: `${recentSlice[0].record.date}..${recentSlice[recentSlice.length - 1].record.date}`,
        priorLabel: `${priorSlice[0].record.date}..${priorSlice[priorSlice.length - 1].record.date}`,
        recentMedian: roundTo(recentMed, 1),
        priorMedian: roundTo(priorMed, 1),
        delta: roundTo(delta, 1),
        deltaPct,
        direction,
        recentCount: recentSlice.length,
        priorCount: priorSlice.length,
      });
    }
  }

  // Behavioural patterns: workout vs rest days, weekday vs weekend
  const behaviouralPatterns: PersonalBehaviouralPattern[] = [];
  const workoutDays = sorted.filter((r) => r.workoutCount > 0);
  const restDays = sorted.filter((r) => r.workoutCount === 0);

  if (workoutDays.length >= 2 && restDays.length >= 2) {
    const wSleep = workoutDays.map((r) => r.sleepActualMinutes).filter((v): v is number => v !== null);
    const rSleep = restDays.map((r) => r.sleepActualMinutes).filter((v): v is number => v !== null);
    if (wSleep.length >= 2 && rSleep.length >= 2) {
      const wm = roundTo(median(wSleep), 0);
      const rm = roundTo(median(rSleep), 0);
      behaviouralPatterns.push({
        id: 'pattern_workout_vs_rest_sleep',
        title: 'Sleep on Workout vs. Rest Days',
        comparisonType: 'workout_vs_rest',
        sampleSummary: `${wSleep.length} workout day(s) vs ${rSleep.length} rest day(s)`,
        observation: `Median sleep was ${wm} min on workout days compared to ${rm} min on rest days (delta ${wm - rm >= 0 ? '+' : ''}${wm - rm} min). Observed association only.`,
      });
    }
    const wSteps = workoutDays.map((r) => r.steps).filter((v): v is number => v !== null);
    const rSteps = restDays.map((r) => r.steps).filter((v): v is number => v !== null);
    if (wSteps.length >= 2 && rSteps.length >= 2) {
      const wm = Math.round(median(wSteps));
      const rm = Math.round(median(rSteps));
      behaviouralPatterns.push({
        id: 'pattern_workout_vs_rest_steps',
        title: 'Step Volume on Workout vs. Rest Days',
        comparisonType: 'workout_vs_rest',
        sampleSummary: `${wSteps.length} workout day(s) vs ${rSteps.length} rest day(s)`,
        observation: `Median steps were ${wm.toLocaleString()} on workout days vs ${rm.toLocaleString()} on rest days.`,
      });
    }
  }

  const weekdayDays = sorted.filter((r) => {
    const dow = new Date(`${r.date}T12:00:00Z`).getUTCDay();
    return dow >= 1 && dow <= 5;
  });
  const weekendDays = sorted.filter((r) => {
    const dow = new Date(`${r.date}T12:00:00Z`).getUTCDay();
    return dow === 0 || dow === 6;
  });
  if (weekdayDays.length >= 2 && weekendDays.length >= 2) {
    const wdSleep = weekdayDays.map((r) => r.sleepActualMinutes).filter((v): v is number => v !== null);
    const weSleep = weekendDays.map((r) => r.sleepActualMinutes).filter((v): v is number => v !== null);
    if (wdSleep.length >= 2 && weSleep.length >= 2) {
      const wdm = roundTo(median(wdSleep), 0);
      const wem = roundTo(median(weSleep), 0);
      behaviouralPatterns.push({
        id: 'pattern_weekday_vs_weekend_sleep',
        title: 'Weekday vs. Weekend Sleep Pattern',
        comparisonType: 'weekday_vs_weekend',
        sampleSummary: `${wdSleep.length} weekday(s) vs ${weSleep.length} weekend day(s)`,
        observation: `Median sleep was ${wdm} min on weekdays vs ${wem} min on weekends (${wem - wdm >= 0 ? '+' : ''}${wem - wdm} min difference).`,
      });
    }
  }

  // Metric Relationships (Spearman rank correlation, lag 0 & consecutive lag 1)
  const relationships: PersonalRelationship[] = [];
  const pairSpecs: Array<{
    id: string;
    srcKey: string;
    dstKey: string;
    srcLabel: string;
    dstLabel: string;
    lagDays: 0 | 1;
    getSrc: (r: AnalyticsDayRecord) => number | null;
    getDst: (r: AnalyticsDayRecord) => number | null;
  }> = [
    {
      id: 'rel_sleep_hrv_same_day',
      srcKey: 'sleepActualMinutes',
      dstKey: 'hrvMs',
      srcLabel: 'Sleep Duration',
      dstLabel: 'HRV (RMSSD)',
      lagDays: 0,
      getSrc: (r) => r.sleepActualMinutes,
      getDst: (r) => r.hrvMs,
    },
    {
      id: 'rel_sleep_rhr_same_day',
      srcKey: 'sleepActualMinutes',
      dstKey: 'rhrBpm',
      srcLabel: 'Sleep Duration',
      dstLabel: 'Resting HR',
      lagDays: 0,
      getSrc: (r) => r.sleepActualMinutes,
      getDst: (r) => r.rhrBpm,
    },
    {
      id: 'rel_steps_sleep_same_day',
      srcKey: 'steps',
      dstKey: 'sleepActualMinutes',
      srcLabel: 'Daily Steps',
      dstLabel: 'Sleep Duration',
      lagDays: 0,
      getSrc: (r) => r.steps,
      getDst: (r) => r.sleepActualMinutes,
    },
    {
      id: 'rel_hrv_rhr_same_day',
      srcKey: 'hrvMs',
      dstKey: 'rhrBpm',
      srcLabel: 'HRV (RMSSD)',
      dstLabel: 'Resting HR',
      lagDays: 0,
      getSrc: (r) => r.hrvMs,
      getDst: (r) => r.rhrBpm,
    },
    {
      id: 'rel_steps_next_hrv',
      srcKey: 'steps',
      dstKey: 'hrvMs',
      srcLabel: 'Daily Steps',
      dstLabel: 'Next-Day HRV (RMSSD)',
      lagDays: 1,
      getSrc: (r) => r.steps,
      getDst: (r) => r.hrvMs,
    },
    {
      id: 'rel_workout_next_rhr',
      srcKey: 'workoutDurationMin',
      dstKey: 'rhrBpm',
      srcLabel: 'Workout Duration',
      dstLabel: 'Next-Day Resting HR',
      lagDays: 1,
      getSrc: (r) => (r.workoutCount > 0 ? r.workoutDurationMin : null),
      getDst: (r) => r.rhrBpm,
    },
  ];

  const byDayNum = new Map<number, AnalyticsDayRecord>();
  for (const r of sorted) {
    byDayNum.set(parseIsoDayNumber(r.date), r);
  }

  for (const spec of pairSpecs) {
    const xs: number[] = [];
    const ys: number[] = [];
    for (const r of sorted) {
      const targetRec =
        spec.lagDays === 0 ? r : byDayNum.get(parseIsoDayNumber(r.date) + 1) ?? null;
      if (!targetRec) continue;
      const x = spec.getSrc(r);
      const y = spec.getDst(targetRec);
      if (typeof x === 'number' && Number.isFinite(x) && typeof y === 'number' && Number.isFinite(y)) {
        xs.push(x);
        ys.push(y);
      }
    }
    if (xs.length < MIN_RELATIONSHIP_DAYS) continue;
    const rho = computeSpearmanRho(xs, ys);
    if (rho === null) continue;
    const absRho = Math.abs(rho);
    if (absRho < 0.35) continue;

    const strength: PersonalRelationship['strength'] =
      absRho >= 0.7 ? 'strong' : absRho >= 0.5 ? 'moderate' : 'weak';
    const direction: PersonalRelationship['direction'] = rho >= 0 ? 'positive' : 'negative';
    const confidence: PersonalRelationship['confidence'] =
      xs.length >= 14 ? 'moderate' : 'exploratory';

    relationships.push({
      id: spec.id,
      sourceMetric: spec.srcKey,
      targetMetric: spec.dstKey,
      sourceLabel: spec.srcLabel,
      targetLabel: spec.dstLabel,
      lagDays: spec.lagDays,
      pairedDays: xs.length,
      spearmanRho: roundTo(rho, 2),
      strength,
      direction,
      confidence,
      summary: `${spec.srcLabel} and ${spec.dstLabel} showed a ${strength} ${direction} rank association (Spearman ρ = ${roundTo(rho, 2)}, n = ${xs.length} paired days; ${confidence}, correlation not causation).`,
    });
  }

  const provAll = computeProvenanceCounts(sorted);
  const personalModelReady = sorted.length >= PERSONAL_MODEL_READY_DAYS;

  return {
    totalDaysAnalyzed: sorted.length,
    verifiedWearableDays: provAll.verifiedWearable,
    personalModelReady,
    personalModelMinDays: PERSONAL_MODEL_READY_DAYS,
    personalModelNote: personalModelReady
      ? `Sufficient personal history (${sorted.length} days >= ${PERSONAL_MODEL_READY_DAYS}) to prioritize individual patterns over cohort priors.`
      : `Separate personal ML model deferred until >= ${PERSONAL_MODEL_READY_DAYS} genuine days exist (currently ${sorted.length} days). Robust statistical baselines and global-model comparisons are used safely in the meantime.`,
    baselines,
    deviations: deviations.sort((a, b) => Math.abs(b.modifiedZ) - Math.abs(a.modifiedZ)),
    trendChanges,
    behaviouralPatterns,
    relationships: relationships.sort((a, b) => Math.abs(b.spearmanRho) - Math.abs(a.spearmanRho)),
  };
}

// ---------------------------------------------------------------------------
// Hybrid Weighting & Synthesis
// ---------------------------------------------------------------------------

function computeHybridWeighting(
  timelineDays: number,
  verifiedWearableDays: number,
  hasGlobalModel: boolean
): HybridMlInsightsResponse['weighting'] {
  if (timelineDays === 0) {
    return {
      personalInfluencePct: 0,
      globalInfluencePct: 0,
      stage: 'cold_start',
      rationale: 'No eligible health records available yet for either personal statistics or global model inference.',
    };
  }
  const effectiveDays = timelineDays + Math.min(verifiedWearableDays, timelineDays) * 0.1;
  if (!hasGlobalModel) {
    return {
      personalInfluencePct: timelineDays >= MIN_BASELINE_DAYS ? 100 : 0,
      globalInfluencePct: 0,
      stage: timelineDays >= PERSONAL_MODEL_READY_DAYS ? 'personalized' : timelineDays >= MIN_BASELINE_DAYS ? 'early_adaptation' : 'cold_start',
      rationale: 'No compatible global ML variant matched the available non-null features; using personal history only.',
    };
  }
  if (timelineDays < MIN_BASELINE_DAYS) {
    return {
      personalInfluencePct: 15,
      globalInfluencePct: 85,
      stage: 'cold_start',
      rationale: `Fewer than ${MIN_BASELINE_DAYS} recorded days (${timelineDays}); global research-cohort patterns provide primary context while personal baselines accumulate.`,
    };
  }
  if (effectiveDays < 14) {
    return {
      personalInfluencePct: 45,
      globalInfluencePct: 55,
      stage: 'early_adaptation',
      rationale: `${timelineDays} recorded day(s) available; balancing global cohort context (55%) with early personal baselines (45%).`,
    };
  }
  if (effectiveDays < PERSONAL_MODEL_READY_DAYS) {
    return {
      personalInfluencePct: 70,
      globalInfluencePct: 30,
      stage: 'growing_history',
      rationale: `${timelineDays} recorded day(s) available; personal baselines now dominate (70%) with global models supplying multivariate context (30%).`,
    };
  }
  return {
    personalInfluencePct: 85,
    globalInfluencePct: 15,
    stage: 'personalized',
    rationale: `${timelineDays} recorded day(s) available; personal history leads (85%) while global research-cohort models provide secondary cross-check context (15%).`,
  };
}

// ---------------------------------------------------------------------------
// Main Entrypoint: Global + Personal Hybrid ML Insights
// ---------------------------------------------------------------------------

export function computeHybridMlInsights(params: {
  timeline: AnalyticsDayRecord[];
  mode: 'personal' | 'demo';
  ownerScope: string;
  excludedAuditCount?: number;
  phase3Baselines?: PersonalBaselines;
  phase3Anomalies?: HealthAnomalyInsight[];
  modelsDir?: string;
}): HybridMlInsightsResponse {
  const { manifest, variants } = loadGlobalModelRegistry(params.modelsDir);
  const sorted = [...params.timeline].sort((a, b) => a.date.localeCompare(b.date));
  const isDemo = params.mode === 'demo';
  const latestRecord = sorted.length > 0 ? sorted[sorted.length - 1] : null;
  const provAll = computeProvenanceCounts(sorted);

  const personal = computePersonalIntelligence(sorted);

  const executedVariants: VariantInferenceResult[] = [];
  const skippedVariants: SkippedVariantInfo[] = [];

  for (const vName of VARIANT_PRIORITY_ORDER) {
    const bundle = variants.get(vName);
    if (!bundle) continue;

    const eligibleRows: Array<{ record: AnalyticsDayRecord; raw: number[] }> = [];
    for (const rec of sorted) {
      const vec = extractValidVectorForVariant(rec, bundle);
      if (vec) {
        eligibleRows.push({ record: rec, raw: vec });
      }
    }

    const latestMissing: string[] = [];
    if (latestRecord) {
      const latestMap = extractCanonicalFeatureMap(latestRecord);
      for (const fname of bundle.featureNames) {
        const val = latestMap[fname];
        const bounds = bundle.physiologicalBounds[fname];
        if (
          typeof val !== 'number' ||
          !Number.isFinite(val) ||
          (bounds && (val < bounds.min || val > bounds.max))
        ) {
          latestMissing.push(fname);
        }
      }
    }

    if (eligibleRows.length === 0) {
      skippedVariants.push({
        variantName: vName,
        primaryDataset: bundle.trainingData.primaryDataset,
        requiredFeatures: bundle.featureNames,
        missingFeaturesOnLatest: latestMissing.length > 0 ? latestMissing : bundle.featureNames,
        eligibleDaysCount: 0,
        reason: latestRecord
          ? `No days contain all required compatible measurements (missing: ${(latestMissing.length > 0 ? latestMissing : bundle.featureNames).join(', ')}).`
          : 'No eligible health records available.',
      });
      continue;
    }

    // K-Means clustering across all eligible days + latest eligible day
    const clusterCounts = new Map<number, number>();
    const anomalousDates: VariantInferenceResult['anomalousDatesInHistory'] = [];
    let latestClusterAssign: { clusterId: number; distanceScaled: number; radiusP95Scaled: number } | null = null;
    let latestGlobalAnomaly: IsolationForestEvaluationResult | null = null;

    for (let i = 0; i < eligibleRows.length; i++) {
      const row = eligibleRows[i];
      const assigned = assignKMeansClusterId(bundle.kmeans, row.raw, bundle.scaler);
      clusterCounts.set(assigned.clusterId, (clusterCounts.get(assigned.clusterId) ?? 0) + 1);

      const scaled = applyRobustScale(row.raw, bundle.scaler);
      const anom = buildAnomalyResult({
        date: row.record.date,
        scope: 'global_cohort',
        forest: bundle.isolationForest.forest,
        calibration: bundle.isolationForest.calibration,
        rawRow: row.raw,
        scaledRow: scaled,
        bundle,
        referenceMedians: bundle.scaler.medians,
      });

      if (anom.isAnomalous) {
        const top = anom.topContributors[0];
        anomalousDates.push({
          date: row.record.date,
          scope: 'global_cohort',
          rawScore: anom.rawScore,
          percentileRankEstimate: anom.percentileRankEstimate,
          primaryDriver: top ? `${top.label} (${top.value} ${top.unit})` : 'Multivariate shift',
        });
      }

      if (i === eligibleRows.length - 1) {
        latestClusterAssign = assigned;
        latestGlobalAnomaly = anom;
      }
    }

    const latestEligible = eligibleRows[eligibleRows.length - 1];
    const profile =
      bundle.kmeans.clusterProfiles.find((p) => p.clusterId === latestClusterAssign!.clusterId) ??
      bundle.kmeans.clusterProfiles[0];
    const normDist = latestClusterAssign!.distanceScaled / latestClusterAssign!.radiusP95Scaled;
    const similarityPct = Math.round(Math.max(5, Math.min(99, 100 * Math.exp(-0.5 * normDist * normDist))));

    const windowDistribution = bundle.kmeans.clusterProfiles.map((p) => {
      const count = clusterCounts.get(p.clusterId) ?? 0;
      return {
        clusterId: p.clusterId,
        label: p.label,
        dayCount: count,
        sharePct: Math.round((count / eligibleRows.length) * 100),
      };
    });

    const globalCluster: GlobalClusterResult = {
      date: latestEligible.record.date,
      clusterId: profile.clusterId,
      label: profile.label,
      distanceScaled: roundTo(latestClusterAssign!.distanceScaled, 3),
      radiusP95Scaled: roundTo(latestClusterAssign!.radiusP95Scaled, 3),
      normalizedDistance: roundTo(normDist, 2),
      isWithinCohortCore: normDist <= 1.0,
      similarityScorePct: similarityPct,
      trainSharePct: Math.round(profile.trainShare * 100),
      topDrivers: profile.topDrivers,
      windowDistribution,
    };

    // Within-person Isolation Forest (strictly requires >= 10 complete days for this variant)
    let withinPersonAnomaly: IsolationForestEvaluationResult | null = null;
    const wpBundle = bundle.isolationForestWithinPerson;
    let wpStatus: VariantInferenceResult['withinPersonStatus'] = {
      available: false,
      requiredDays: WITHIN_PERSON_MIN_DAYS,
      actualDays: eligibleRows.length,
      reason: 'Within-person model unavailable for this variant.',
    };

    if (wpBundle.trained) {
      if (eligibleRows.length >= wpBundle.minDaysPerPerson) {
        const eps = 1e-3;
        const personMedians: number[] = [];
        const personScales: number[] = [];
        for (let j = 0; j < bundle.featureNames.length; j++) {
          const colVals = eligibleRows.map((r) => r.raw[j]);
          const m = median(colVals);
          const md = mad(colVals, m);
          personMedians.push(m);
          personScales.push(Math.max(1.4826 * md, eps));
        }

        const latestWpZ = latestEligible.raw.map((v, j) =>
          Math.max(-8, Math.min(8, (v - personMedians[j]) / personScales[j]))
        );
        withinPersonAnomaly = buildAnomalyResult({
          date: latestEligible.record.date,
          scope: 'within_person_deviation',
          forest: wpBundle.forest,
          calibration: wpBundle.calibration,
          rawRow: latestEligible.raw,
          scaledRow: latestWpZ,
          bundle,
          referenceMedians: personMedians,
        });
        wpStatus = {
          available: true,
          requiredDays: wpBundle.minDaysPerPerson,
          actualDays: eligibleRows.length,
          reason: `Computed personal-deviation score using ${eligibleRows.length} complete days.`,
        };

        // Record within-person anomalous historical days as well
        for (let i = 0; i < eligibleRows.length; i++) {
          const row = eligibleRows[i];
          const zRow = row.raw.map((v, j) =>
            Math.max(-8, Math.min(8, (v - personMedians[j]) / personScales[j]))
          );
          const wpScore = scoreIsolationForestRow(wpBundle.forest, zRow);
          if (wpScore.decisionFunction < 0) {
            const pct = estimatePercentileFromQuantiles(
              wpScore.rawScore,
              wpBundle.calibration.trainRawScoreQuantiles
            );
            const ranked = rankFeatureContributions(bundle, row.raw, zRow, personMedians);
            anomalousDates.push({
              date: row.record.date,
              scope: 'within_person_deviation',
              rawScore: roundTo(wpScore.rawScore, 4),
              percentileRankEstimate: pct,
              primaryDriver: ranked[0]
                ? `${ranked[0].label} (${ranked[0].value} vs ${ranked[0].referenceMedian} ${ranked[0].unit})`
                : 'Personal deviation',
            });
          }
        }
      } else {
        wpStatus = {
          available: false,
          requiredDays: wpBundle.minDaysPerPerson,
          actualDays: eligibleRows.length,
          reason: `Requires at least ${wpBundle.minDaysPerPerson} complete days for personal deviation scoring (currently ${eligibleRows.length}).`,
        };
      }
    }

    executedVariants.push({
      variantName: vName,
      primaryDataset: bundle.trainingData.primaryDataset,
      datasetLabel: DATASET_LABELS[bundle.trainingData.primaryDataset] ?? bundle.trainingData.primaryDataset,
      description: bundle.description,
      features: bundle.featureNames,
      eligibleDaysCount: eligibleRows.length,
      latestEligibleDate: latestEligible.record.date,
      trainRows: bundle.trainingData.trainRows,
      trainParticipants: bundle.trainingData.trainParticipants,
      globalCluster,
      globalAnomaly: latestGlobalAnomaly!,
      withinPersonAnomaly,
      withinPersonStatus: wpStatus,
      anomalousDatesInHistory: anomalousDates.slice(-12),
      limitations: bundle.limitations,
    });
  }

  // Pick richest executed variant as primary
  const primaryVariant = executedVariants.length > 0 ? executedVariants[0] : null;
  const weighting = computeHybridWeighting(
    sorted.length,
    provAll.verifiedWearable,
    Boolean(primaryVariant)
  );

  // Build explainable hybrid findings (never fabricated!)
  const hybridFindings: HybridFinding[] = [];
  if (sorted.length === 0) {
    hybridFindings.push({
      id: 'insufficient_no_records',
      scope: 'personal',
      title: 'Insufficient Personal Health History',
      patternType: 'insufficient_data',
      summary: isDemo
        ? 'No demonstration records are currently available to score.'
        : 'No verified personal health records are logged yet. Connect a wearable or log daily metrics to activate Global + Personal ML insights.',
      contributingMetrics: [],
      supportingDays: 0,
      confidence: 'insufficient',
      limitation: 'FitWeb never substitutes demo or profile-default values for missing personal sensor readings.',
    });
  } else {
    if (primaryVariant) {
      const gc = primaryVariant.globalCluster;
      hybridFindings.push({
        id: `global_archetype_${primaryVariant.variantName}`,
        scope: 'global',
        title: `Cohort Pattern: ${gc.label}`,
        patternType: 'archetype',
        summary: `On ${gc.date}, your logged ${primaryVariant.features.length}-metric profile most closely matched the "${gc.label}" archetype from the ${primaryVariant.datasetLabel} (${gc.similarityScorePct}% similarity, ${gc.isWithinCohortCore ? 'within typical cohort core' : 'outside p95 cohort radius'}).`,
        contributingMetrics: gc.topDrivers.map((d) => FEATURE_LABELS[d.feature] ?? d.feature),
        supportingDays: primaryVariant.eligibleDaysCount,
        confidence: primaryVariant.eligibleDaysCount >= 14 ? 'moderate' : 'low',
        limitation: `Research-cohort comparison (${primaryVariant.trainRows} days, ${primaryVariant.trainParticipants} participants), not a universal medical norm.`,
      });

      const ga = primaryVariant.globalAnomaly;
      if (ga.isAnomalous || ga.severity === 'elevated') {
        hybridFindings.push({
          id: `global_anomaly_${primaryVariant.variantName}_${ga.date}`,
          scope: 'global',
          title: ga.isAnomalous
            ? 'Unusual Multivariate Profile vs. Research Cohort'
            : 'Mildly Elevated Multivariate Deviation vs. Cohort',
          patternType: 'anomaly',
          summary: `Global Isolation Forest (${primaryVariant.variantName}) scored ${ga.date} at the ~${ga.percentileRankEstimate}th percentile (raw=${ga.rawScore}, decision=${ga.decisionFunction}). Top drivers: ${ga.topContributors.slice(0, 2).map((c) => `${c.label} ${c.value}${c.unit} (${c.direction} cohort median ${c.referenceMedian}${c.unit})`).join(', ')}.`,
          contributingMetrics: ga.topContributors.slice(0, 3).map((c) => c.label),
          supportingDays: primaryVariant.eligibleDaysCount,
          confidence: primaryVariant.eligibleDaysCount >= 10 ? 'moderate' : 'low',
          limitation: 'Reflects statistical rarity relative to the research cohort, not clinical pathology.',
        });
      }

      const wpa = primaryVariant.withinPersonAnomaly;
      if (wpa && (wpa.isAnomalous || wpa.severity === 'elevated')) {
        hybridFindings.push({
          id: `personal_if_anomaly_${primaryVariant.variantName}_${wpa.date}`,
          scope: 'hybrid',
          title: 'Personal Multivariate Shift (Within-Person Isolation Forest)',
          patternType: 'anomaly',
          summary: `Comparing ${wpa.date} against your own ${primaryVariant.eligibleDaysCount}-day baseline using the globally trained within-person Isolation Forest produced ~${wpa.percentileRankEstimate}th percentile surprise (raw=${wpa.rawScore}). Largest shifts: ${wpa.topContributors.slice(0, 2).map((c) => `${c.label} ${c.value}${c.unit} vs personal median ${c.referenceMedian}${c.unit}`).join(', ')}.`,
          contributingMetrics: wpa.topContributors.slice(0, 3).map((c) => c.label),
          supportingDays: primaryVariant.eligibleDaysCount,
          confidence: primaryVariant.eligibleDaysCount >= 20 ? 'moderate' : 'low',
          limitation: 'Combines personal baseline medians/MAD with global within-person tree thresholds.',
        });
      }
    } else {
      hybridFindings.push({
        id: 'insufficient_compatible_features',
        scope: 'global',
        title: 'No Compatible Global ML Variant Ready',
        patternType: 'insufficient_data',
        summary: `Available records (${sorted.length} day(s)) do not yet contain a complete compatible feature set for any of the 5 trained global models (e.g. steps + active minutes + sleep duration + efficiency).`,
        contributingMetrics: skippedVariants[0]?.missingFeaturesOnLatest.map((f) => FEATURE_LABELS[f] ?? f) ?? [],
        supportingDays: sorted.length,
        confidence: 'insufficient',
        limitation: 'FitWeb refuses to fabricate missing wearable features to force global ML scoring.',
      });
    }

    for (const dev of personal.deviations.slice(0, 3)) {
      hybridFindings.push({
        id: `personal_dev_${dev.metric}_${dev.date}`,
        scope: 'personal',
        title: `Personal Baseline Shift: ${dev.label}`,
        patternType: 'baseline_shift',
        summary: `On ${dev.date}, ${dev.label} was ${dev.value} ${dev.unit}, ${dev.direction} than your personal median of ${dev.personalMedian} ${dev.unit} (modified z = ${dev.modifiedZ}).`,
        contributingMetrics: [dev.label],
        supportingDays: personal.baselines.find((b) => b.metric === dev.metric)?.sampleCount ?? 0,
        confidence: (personal.baselines.find((b) => b.metric === dev.metric)?.sampleCount ?? 0) >= 14 ? 'moderate' : 'low',
        limitation: 'Calculated strictly from your own recorded history using robust median/MAD scaling.',
      });
    }

    for (const rel of personal.relationships.slice(0, 2)) {
      hybridFindings.push({
        id: rel.id,
        scope: 'personal',
        title: `Observed Association: ${rel.sourceLabel} ↔ ${rel.targetLabel}`,
        patternType: 'relationship',
        summary: rel.summary,
        contributingMetrics: [rel.sourceLabel, rel.targetLabel],
        supportingDays: rel.pairedDays,
        confidence: rel.confidence === 'moderate' ? 'moderate' : 'low',
        limitation: 'Statistical rank correlation in logged data; does not establish causation.',
      });
    }
  }

  const status: HybridMlInsightsResponse['status'] =
    sorted.length === 0
      ? 'insufficient_data'
      : primaryVariant && sorted.length >= MIN_BASELINE_DAYS
      ? 'ok'
      : 'partial';

  const statusMessage =
    status === 'insufficient_data'
      ? 'Insufficient genuine health data for ML analysis.'
      : status === 'ok'
      ? `Executed ${executedVariants.length} compatible global ML variant(s) alongside ${personal.baselines.filter((b) => b.isSufficient).length} personal robust baseline(s).`
      : primaryVariant
      ? `Global ML ran on ${executedVariants.length} compatible variant(s); personal baseline history is still accumulating (${sorted.length}/${MIN_BASELINE_DAYS} days).`
      : `Personal statistics available (${sorted.length} day(s)); waiting for complete compatible wearable metrics to activate global ML variants.`;

  const sufficientPhase3 = params.phase3Baselines
    ? Object.values(params.phase3Baselines)
        .filter((b) => b.isSufficient)
        .map((b) => b.label)
    : undefined;

  return {
    bundleVersion: manifest.bundleVersion,
    targetContract: manifest.targetContract,
    computedAt: new Date().toISOString(),
    mode: params.mode,
    isSimulatedDemo: isDemo,
    ownerScope: isDemo ? 'demonstration_sandbox' : params.ownerScope,
    status,
    statusMessage,
    historyDaysTotal: sorted.length,
    dateRange: {
      startDate: sorted.length > 0 ? sorted[0].date : null,
      endDate: sorted.length > 0 ? sorted[sorted.length - 1].date : null,
    },
    weighting,
    selectedPrimaryVariant: primaryVariant?.variantName ?? null,
    executedVariants,
    skippedVariants,
    personal,
    hybridFindings,
    provenanceSummary: {
      verifiedWearableDays: provAll.verifiedWearable,
      userLoggedDays: provAll.userLogged,
      importedNonWearableDays: provAll.importedNonWearable,
      demonstrationDays: provAll.demonstration,
      mixedDays: provAll.mixed,
      excludedAuditCount: params.excludedAuditCount ?? 0,
    },
    existingPhase3Summary:
      params.phase3Anomalies || sufficientPhase3
        ? {
            anomaliesCount: params.phase3Anomalies?.length ?? 0,
            sufficientBaselineMetrics: sufficientPhase3 ?? [],
          }
        : undefined,
    disclaimer: isDemo
      ? 'SIMULATED DEMONSTRATION DATA: Findings below run real global ML models on FitWeb’s demonstration dataset for testing only—never real personal health insights or medical advice.'
      : manifest.disclaimer,
  };
}
