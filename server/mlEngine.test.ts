import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  applyRobustScale,
  applyWinsorizedZScale,
  assignKMeansClusterId,
  computeHybridMlInsights,
  computePersonalIntelligence,
  extractCanonicalFeatureMap,
  loadGlobalModelRegistry,
  scoreIsolationForestRow,
  VARIANT_PRIORITY_ORDER,
} from './mlEngine.ts';
import { buildCoachRagContext, createEmptySnapshotForDemo } from './ragEngine.ts';
import {
  buildAnalyticsTimelineFromUserRecords,
  type AnalyticsDayRecord,
} from '../src/utils/analyticsEngine.ts';
import { getDemoDashboardBundle } from '../src/utils/biometrics.ts';

function makeSyntheticDay(
  date: string,
  overrides: Partial<AnalyticsDayRecord> = {}
): AnalyticsDayRecord {
  const shortLabel = date.slice(5);
  return {
    date,
    label: shortLabel,
    hrvMs: 65,
    rhrBpm: 56,
    sleepActualMinutes: 440,
    sleepEfficiencyPct: 90,
    sleepPerformancePct: null,
    sleepStages: {
      deepMinutes: 80,
      remMinutes: 100,
      lightMinutes: 260,
      awakeMinutes: 35,
    },
    steps: 8500,
    activeCalories: 480,
    activeMinutes: 48,
    totalEnergyKcal: 2350,
    strainScore: 11.2,
    workoutCount: 0,
    workoutDurationMin: 0,
    workoutCalories: 0,
    workoutTitles: [],
    nutritionCalories: null,
    proteinGrams: null,
    carbsGrams: null,
    fatGrams: null,
    hydrationMl: null,
    weightKg: 76,
    bodyFatPct: null,
    waistCm: null,
    source: 'google_health',
    sourceDetail: 'Fitbit Charge 6',
    sourcesPresent: ['google_health'],
    provenanceOrigin: 'google_health_wearable',
    verificationStatus: 'verified_wearable',
    ...overrides,
  };
}

function makeDateRange(startIso: string, count: number): string[] {
  const out: string[] = [];
  const start = new Date(`${startIso}T12:00:00Z`).getTime();
  for (let i = 0; i < count; i++) {
    out.push(new Date(start + i * 86400000).toISOString().slice(0, 10));
  }
  return out;
}

test('loads all 5 trained Phase 1 model variants and preserves manifest metadata', () => {
  const { manifest, variants } = loadGlobalModelRegistry();
  assert.equal(variants.size, 5, 'Expected all 5 exported JSON variant bundles');
  for (const name of VARIANT_PRIORITY_ORDER) {
    const bundle = variants.get(name);
    assert.ok(bundle, `Missing bundle for ${name}`);
    const mEntry = manifest.variants[name];
    assert.ok(mEntry?.exported, `Manifest entry not marked exported for ${name}`);
    assert.equal(mEntry.parityVerified, true, `Parity not marked verified in manifest for ${name}`);
    assert.deepEqual(bundle.featureNames, mEntry.features);
    assert.equal(bundle.kmeans.centroidsScaled.length, mEntry.kmeansClusters);
    assert.ok(bundle.scaler.medians.length === bundle.featureNames.length);
    assert.ok(bundle.isolationForest.forest.trees.length > 0);
    assert.equal(bundle.isolationForestWithinPerson.trained, true);
  }
});

test('Python sklearn vs TypeScript pure-TS inference parity across all 5 variants', () => {
  const pythonBin = path.resolve(process.cwd(), 'ml', '.venv', 'bin', 'python3');
  if (!fs.existsSync(pythonBin)) {
    return;
  }

  const pyScript = `
import csv, json, os, sys, joblib
import numpy as np

root = os.getcwd()
manifest = json.load(open(os.path.join(root, 'server/models/manifest.json')))
results = {}

for vname, entry in manifest['variants'].items():
    if not entry.get('exported'):
        continue
    bundle = json.load(open(os.path.join(root, 'server/models', entry['file'])))
    features = bundle['featureNames']
    dataset = bundle['trainingData']['primaryDataset']
    csv_path = os.path.join(root, 'ml/data/processed', f'{dataset}_daily.csv')

    rows = []
    with open(csv_path, 'r', encoding='utf-8') as f:
        reader = csv.DictReader(f)
        for r in reader:
            vals = []
            ok = True
            for fname in features:
                raw = r.get(fname, '')
                if raw is None or raw == '':
                    ok = False
                    break
                v = float(raw)
                b = bundle['physiologicalBounds'].get(fname)
                if not np.isfinite(v) or (b and (v < b['min'] or v > b['max'])):
                    ok = False
                    break
                vals.append(v)
            if ok:
                rows.append(vals)
            if len(rows) >= 25:
                break

    X = np.array(rows, dtype=float)
    # Robust scale matching server/mlEngine.ts applyRobustScale
    scaler = bundle['scaler']
    X_rob = np.empty_like(X)
    for i in range(X.shape[1]):
        clipped = np.clip(X[:, i], scaler['clipLow'][i], scaler['clipHigh'][i])
        scale = scaler['iqrs'][i] if scaler['iqrs'][i] != 0 else 1.0
        X_rob[:, i] = (clipped - scaler['medians'][i]) / scale

    # Winsorized z-score matching server/mlEngine.ts applyWinsorizedZScale
    k_scaler = bundle['kmeans'].get('scaler')
    if k_scaler:
        z_clip = float(k_scaler.get('zClip', 3.0))
        X_km = np.empty_like(X)
        for i in range(X.shape[1]):
            clipped = np.clip(X[:, i], k_scaler['clipLow'][i], k_scaler['clipHigh'][i])
            std = k_scaler['stds'][i] if k_scaler['stds'][i] != 0 else 1.0
            X_km[:, i] = np.clip((clipped - k_scaler['means'][i]) / std, -z_clip, z_clip)
    else:
        X_km = X_rob

    model_dir = os.path.join(root, 'ml/exports/python_models', vname)
    iso = joblib.load(os.path.join(model_dir, 'isolation_forest.joblib'))
    km = joblib.load(os.path.join(model_dir, 'kmeans.joblib'))
    iso_wp = joblib.load(os.path.join(model_dir, 'isolation_forest_within_person.joblib'))

    dec = iso.decision_function(X_rob)
    raw_score = -iso.score_samples(X_rob)
    clusters = km.predict(X_km)

    # Synthetic centered within-person rows bounded in [-8, 8]
    med = np.median(X, axis=0)
    mad = np.median(np.abs(X - med), axis=0)
    robust_std = np.maximum(1.4826 * mad, 1e-3)
    X_wp = np.clip((X - med) / robust_std, -8.0, 8.0)
    wp_dec = iso_wp.decision_function(X_wp)
    wp_raw = -iso_wp.score_samples(X_wp)

    results[vname] = {
        'rawRows': X.tolist(),
        'robRows': X_rob.tolist(),
        'wpRows': X_wp.tolist(),
        'pyGlobalDecision': dec.tolist(),
        'pyGlobalRaw': raw_score.tolist(),
        'pyClusters': clusters.tolist(),
        'pyWpDecision': wp_dec.tolist(),
        'pyWpRaw': wp_raw.tolist(),
    }

print(json.dumps(results))
`;

  const stdout = execFileSync(pythonBin, ['-c', pyScript], {
    encoding: 'utf-8',
    maxBuffer: 20 * 1024 * 1024,
  });
  const pyData = JSON.parse(stdout) as Record<
    string,
    {
      rawRows: number[][];
      robRows: number[][];
      wpRows: number[][];
      pyGlobalDecision: number[];
      pyGlobalRaw: number[];
      pyClusters: number[];
      pyWpDecision: number[];
      pyWpRaw: number[];
    }
  >;

  const { variants } = loadGlobalModelRegistry();
  for (const vName of VARIANT_PRIORITY_ORDER) {
    const bundle = variants.get(vName)!;
    const sample = pyData[vName];
    assert.ok(sample && sample.rawRows.length >= 10, `Insufficient parity sample rows for ${vName}`);

    let maxGlobalDecDiff = 0;
    let maxGlobalRawDiff = 0;
    let maxWpDecDiff = 0;
    let clusterMatches = 0;

    for (let i = 0; i < sample.rawRows.length; i++) {
      const tsRob = applyRobustScale(sample.rawRows[i], bundle.scaler);
      const tsGlobal = scoreIsolationForestRow(bundle.isolationForest.forest, tsRob);
      maxGlobalDecDiff = Math.max(
        maxGlobalDecDiff,
        Math.abs(tsGlobal.decisionFunction - sample.pyGlobalDecision[i])
      );
      maxGlobalRawDiff = Math.max(maxGlobalRawDiff, Math.abs(tsGlobal.rawScore - sample.pyGlobalRaw[i]));

      const tsKm = assignKMeansClusterId(bundle.kmeans, sample.rawRows[i], bundle.scaler);
      if (tsKm.clusterId === sample.pyClusters[i]) {
        clusterMatches += 1;
      }

      if (bundle.isolationForestWithinPerson.trained) {
        const tsWp = scoreIsolationForestRow(
          bundle.isolationForestWithinPerson.forest,
          sample.wpRows[i]
        );
        maxWpDecDiff = Math.max(maxWpDecDiff, Math.abs(tsWp.decisionFunction - sample.pyWpDecision[i]));
      }

      // Also exercise applyWinsorizedZScale sanity when present
      if (bundle.kmeans.scaler) {
        const tsZ = applyWinsorizedZScale(sample.rawRows[i], bundle.kmeans.scaler);
        for (const z of tsZ) {
          assert.ok(Math.abs(z) <= bundle.kmeans.scaler.zClip + 1e-12);
        }
      }
    }

    assert.ok(
      maxGlobalDecDiff < 1e-5,
      `${vName} Global IF decision parity drift too high: ${maxGlobalDecDiff}`
    );
    assert.ok(
      maxGlobalRawDiff < 1e-5,
      `${vName} Global IF raw score parity drift too high: ${maxGlobalRawDiff}`
    );
    assert.ok(
      maxWpDecDiff < 1e-5,
      `${vName} Within-Person IF decision parity drift too high: ${maxWpDecDiff}`
    );
    assert.equal(
      clusterMatches,
      sample.rawRows.length,
      `${vName} K-Means cluster parity mismatch (${clusterMatches}/${sample.rawRows.length})`
    );
  }
});

test('strict Demo vs Live Personal isolation (never falls back to demo on empty personal)', () => {
  const demoBundle = getDemoDashboardBundle();
  const demoTimeline = buildAnalyticsTimelineFromUserRecords(demoBundle);
  const demoResult = computeHybridMlInsights({
    timeline: demoTimeline,
    mode: 'demo',
    ownerScope: 'should_be_overridden',
  });
  assert.equal(demoResult.mode, 'demo');
  assert.equal(demoResult.isSimulatedDemo, true);
  assert.equal(demoResult.ownerScope, 'demonstration_sandbox');
  assert.match(demoResult.disclaimer, /SIMULATED DEMONSTRATION DATA/i);

  const emptyPersonalResult = computeHybridMlInsights({
    timeline: [],
    mode: 'personal',
    ownerScope: 'firebase_uid_empty_user',
  });
  assert.equal(emptyPersonalResult.mode, 'personal');
  assert.equal(emptyPersonalResult.isSimulatedDemo, false);
  assert.equal(emptyPersonalResult.ownerScope, 'firebase_uid_empty_user');
  assert.equal(emptyPersonalResult.status, 'insufficient_data');
  assert.equal(emptyPersonalResult.executedVariants.length, 0);
  assert.equal(emptyPersonalResult.historyDaysTotal, 0);
  assert.equal(emptyPersonalResult.weighting.personalInfluencePct, 0);
  assert.equal(emptyPersonalResult.weighting.globalInfluencePct, 0);
});

test('multi-user data isolation produces strictly separated baselines and scopes', () => {
  const dates = makeDateRange('2026-11-15', 14);
  const userATimeline = dates.map((d, idx) =>
    makeSyntheticDay(d, {
      hrvMs: idx === 13 ? 42 : 78 + (idx % 3),
      rhrBpm: 50 + (idx % 2),
      steps: 11500 + (idx % 4) * 200,
      sleepActualMinutes: 460 + (idx % 3) * 10,
    })
  );
  const userBTimeline = dates.map((d, idx) =>
    makeSyntheticDay(d, {
      hrvMs: 40 + (idx % 3),
      rhrBpm: 68 + (idx % 2),
      steps: 4200 + (idx % 3) * 150,
      sleepActualMinutes: 350 + (idx % 3) * 10,
    })
  );

  const resA = computeHybridMlInsights({
    timeline: userATimeline,
    mode: 'personal',
    ownerScope: 'uid_alpha',
  });
  const resB = computeHybridMlInsights({
    timeline: userBTimeline,
    mode: 'personal',
    ownerScope: 'uid_beta',
  });

  assert.equal(resA.ownerScope, 'uid_alpha');
  assert.equal(resB.ownerScope, 'uid_beta');

  const hrvMedA = resA.personal.baselines.find((b) => b.metric === 'hrvMs')?.median ?? 0;
  const hrvMedB = resB.personal.baselines.find((b) => b.metric === 'hrvMs')?.median ?? 0;
  assert.ok(hrvMedA > 70, `Expected User A HRV median > 70, got ${hrvMedA}`);
  assert.ok(hrvMedB < 46, `Expected User B HRV median < 46, got ${hrvMedB}`);

  // User A has a sharp final-day HRV drop relative to their own median; User B does not
  assert.ok(resA.personal.deviations.some((d) => d.metric === 'hrvMs' && d.direction === 'lower'));
  assert.equal(
    resB.personal.deviations.some((d) => d.metric === 'hrvMs'),
    false
  );

  // Within-Person Isolation Forest activates at >= 10 complete days
  const primaryA = resA.executedVariants.find((v) => v.variantName === resA.selectedPrimaryVariant);
  assert.ok(primaryA?.withinPersonAnomaly, 'Expected Within-Person IF evaluation with 14 complete days');
});

test('missing features skip incompatible variants, never substitute TDEE for active energy, and exclude flagged records', () => {
  const noHrvNoStagesDay = makeSyntheticDay('2026-12-01', {
    hrvMs: null,
    rhrBpm: null,
    sleepStages: null,
    activeCalories: null,
    totalEnergyKcal: 2600,
    steps: 9100,
    activeMinutes: 42,
    sleepActualMinutes: 430,
    sleepEfficiencyPct: 89,
  });

  const featureMap = extractCanonicalFeatureMap(noHrvNoStagesDay);
  assert.equal(featureMap.active_energy_kcal, null, 'totalEnergyKcal must NEVER fill active_energy_kcal');
  assert.equal(featureMap.total_energy_kcal, 2600);
  assert.equal(featureMap.hrv_rmssd_ms, null);
  assert.equal(featureMap.sleep_deep_min, null);

  const partialResult = computeHybridMlInsights({
    timeline: [noHrvNoStagesDay],
    mode: 'personal',
    ownerScope: 'uid_partial',
  });
  const executedNames = partialResult.executedVariants.map((v) => v.variantName);
  const skippedNames = partialResult.skippedVariants.map((s) => s.variantName);

  assert.ok(executedNames.includes('core_activity_sleep'), 'core_activity_sleep should execute');
  assert.ok(executedNames.includes('energy_activity_sleep'), 'energy_activity_sleep should execute when total_energy_kcal is present');
  assert.ok(skippedNames.includes('full_biometric_hrv'), 'full_biometric_hrv must be skipped when HRV missing');
  assert.ok(
    skippedNames.includes('activity_sleep_stages'),
    'activity_sleep_stages must be skipped when sleep stages missing'
  );

  // Reverse direction: activeCalories alone must NEVER substitute for total_energy_kcal
  const activeOnlyDay = makeSyntheticDay('2026-12-02', {
    activeCalories: 520,
    totalEnergyKcal: null,
    hrvMs: null,
    rhrBpm: null,
    sleepStages: null,
  });
  const activeOnlyMap = extractCanonicalFeatureMap(activeOnlyDay);
  assert.equal(activeOnlyMap.active_energy_kcal, 520);
  assert.equal(activeOnlyMap.total_energy_kcal, null, 'activeCalories must NEVER fill total_energy_kcal');
  const activeOnlyResult = computeHybridMlInsights({
    timeline: [activeOnlyDay],
    mode: 'personal',
    ownerScope: 'uid_active_only',
  });
  assert.ok(
    activeOnlyResult.skippedVariants.some((s) => s.variantName === 'energy_activity_sleep'),
    'energy_activity_sleep must be skipped when total_energy_kcal is null even if activeCalories exists'
  );

  // Within-Person IF must be deferred with only 1 day (< 10)
  const coreVar = partialResult.executedVariants.find((v) => v.variantName === 'core_activity_sleep')!;
  assert.equal(coreVar.withinPersonAnomaly, null);
  assert.equal(coreVar.withinPersonStatus.available, false);

  // Provenance exclusion test: unverified_prefill record must never enter timeline or ML
  const emptySnap = createEmptySnapshotForDemo();
  const provTimeline = buildAnalyticsTimelineFromUserRecords({
    ...emptySnap,
    healthMetrics: [
      {
        uid: 'uid_prov_test',
        date: '2026-12-11',
        hrvMs: 70,
        rhrBpm: 52,
        recoveryScore: 80,
        readinessState: 'Optimal',
        notes: 'Prefill audit record',
        source: 'manual',
        verificationStatus: 'unverified_prefill',
        excludeFromAnalytics: true,
      },
    ],
  });
  assert.equal(provTimeline.length, 0, 'Excluded audit record must not enter ML timeline');
});

test('personal intelligence gates personal model readiness at 30 days', () => {
  const shortDates = makeDateRange('2026-12-01', 12);
  const shortPersonal = computePersonalIntelligence(shortDates.map((d) => makeSyntheticDay(d)));
  assert.equal(shortPersonal.personalModelReady, false);

  const longDates = makeDateRange('2026-11-01', 32);
  const longPersonal = computePersonalIntelligence(longDates.map((d) => makeSyntheticDay(d)));
  assert.equal(longPersonal.personalModelReady, true);
});

test('AI Coach RAG integrates section [6] Hybrid ML cleanly in both Demo and empty Personal modes', () => {
  const emptySnap = createEmptySnapshotForDemo();
  const demoRag = buildCoachRagContext(emptySnap, 'How am I recovering overall?', '2026-12-12', {
    mode: 'demo',
  });
  assert.match(demoRag.structuredContextText, /\[6\. HYBRID GLOBAL \+ PERSONAL ML INTELLIGENCE/);
  assert.match(demoRag.structuredContextText, /SIMULATED DEMONSTRATION ML OUTPUT/);
  assert.equal(demoRag.metadata.mlSummary?.isSimulatedDemo, true);

  const personalEmptyRag = buildCoachRagContext(
    emptySnap,
    'What patterns do my ML models detect?',
    '2026-12-12',
    { mode: 'personal', uid: 'uid_new_user' }
  );
  assert.match(personalEmptyRag.structuredContextText, /\[6\. HYBRID GLOBAL \+ PERSONAL ML INTELLIGENCE/);
  assert.match(personalEmptyRag.structuredContextText, /insufficient_data/);
  assert.equal(personalEmptyRag.metadata.mlSummary?.isSimulatedDemo, false);
  assert.equal(personalEmptyRag.metadata.mlSummary?.executedVariants.length, 0);
});
