# FitWeb — Phase 1: Global ML Intelligence Engine (Isolated Offline Pipeline)

Self-contained Python training pipeline producing **TypeScript-ready Global ML models** compatible with FitWeb's `AnalyticsDayRecord` schema and Google Health API v4 sync semantics. Zero FitWeb web app, Firebase, or UI files are touched in this phase.

## Files

| File | Purpose |
| :--- | :--- |
| `requirements.txt` | Isolated Python ML dependencies (Colab / Python 3.10+) |
| `schema.py` | Target FitWeb schema, units, physiological bounds, feature variants & excluded incompatible fields |
| `download_datasets.py` | Official downloader for LifeSnaps (Zenodo `7229547`) & PMData (OSF `vx4bk`) with MD5 verification |
| `preprocessing.py` | Strict unit normalization, bounds checks, dataset-to-FitWeb mapping & leak-free participant splits |
| `model_math.py` | Pure-Python `IsolationForest` JSON tree serializer, exact scorer & robust scaler |
| `train_global_models.py` | Genuine **K-Means clustering** (`GroupKFold` ARI selection) + **Global & Within-Person Isolation Forests** |
| `evaluation.py` | Participant holdout, cross-dataset PMData drift/silhouette, weak-label alignment & perturbation tests |
| `export_models.py` | Exports JSON bundles (`exports/manifest.json`, `exports/variants/*.json`) + sklearn parity check |
| `run_pipeline.py` | End-to-end CLI orchestrator |
| `fitweb_global_ml_colab.ipynb` | Ready-to-run Google Colab notebook |
| `test_pipeline_unit.py` | Stdlib unit tests for schema rules and exported Isolation Forest scoring math |

## Research Datasets & Verified Licenses

1. **LifeSnaps** (Primary training & participant-holdout evaluation)
   - Source: Zenodo `7229547` (`https://doi.org/10.5281/zenodo.7229547`)
   - Archive: `rais_anonymized.zip` (`615,037,493` bytes, MD5 `726afe263ab4b900a721eac19b2ca13a`)
   - License: **CC BY 4.0**
   - Device: Fitbit Sense (includes RMSSD HRV, resting HR, sleep stages, steps, active minutes, calories)
2. **PMData** (Secondary independent cross-dataset validation)
   - Source: OSF node `vx4bk` (`https://osf.io/vx4bk/` / `https://datasets.simula.no/pmdata/`)
   - License: **CC BY-NC 4.0** *(verified directly from official OSF `license.txt` — non-commercial research/academic use only)*
   - Device: Fitbit Versa 2 + PMSys wellness/sRPE/injury logs + Google Forms (`food-images/` and per-second `heart_rate.json` are skipped by default)

### Manual Download Fallback
- **LifeSnaps:** Download `rais_anonymized.zip` from Zenodo `7229547`, verify MD5, and extract `csv_rais_anonymized/daily_fitbit_sema_df_unprocessed.csv` into `ml/data/raw/lifesnaps/csv_rais_anonymized/`.
- **PMData:** Download `p01`–`p16` (`fitbit/`, `pmsys/`, `googledocs/`) from OSF `vx4bk` into `ml/data/raw/pmdata/`.

## Strict FitWeb Schema Compatibility Rules

- `hrv_rmssd_ms` accepts **strictly RMSSD (ms)** (never SDNN, LF/HF, or entropy). Omitted in PMData.
- `rhr_bpm` accepts **strictly resting HR (BPM)** (never daily average HR or raw `heart_rate.json`).
- `active_minutes` is **moderate + vigorous minutes/day**; `lightly_active_minutes` is stored separately.
- `total_energy_kcal` holds Fitbit `calories` (**BMR + active TDEE**); `active_energy_kcal` remains `NaN` when not isolated.
- `workout_calories_kcal` is stored separately and never mixed into `active_energy_kcal` or `total_energy_kcal`.
- Sleep stages (`deep`, `rem`, `light`, `awake`) are kept `NaN` on classic (non-stage) nights.
- Subjective EMA / PMSys questionnaires are isolated in `eval_*` columns for evaluation only.

## Supported Feature Variants

1. `core_activity_sleep` — `steps`, `active_minutes`, `sleep_actual_min`, `sleep_efficiency_pct` *(LifeSnaps + PMData)*
2. `activity_sleep_stages` — core + `sleep_deep_min`, `sleep_rem_min`, `sleep_light_min`, `sleep_awake_min` *(LifeSnaps + PMData)*
3. `cardio_activity_sleep` — `rhr_bpm` + core *(LifeSnaps + PMData)*
4. `energy_activity_sleep` — `total_energy_kcal` (TDEE) + core *(LifeSnaps + PMData)*
5. `full_biometric_hrv` — `hrv_rmssd_ms`, `rhr_bpm`, sleep stages, `steps`, `active_minutes` *(LifeSnaps only; PMData omits RMSSD)*

## Running in Google Colab

1. Upload the `ml/` folder to `/content/ml/` (or Google Drive).
2. Open `fitweb_global_ml_colab.ipynb` in Colab and **Run All**.
3. Download the generated `fitweb_global_ml_exports_v1.zip`.

Or via CLI:
```bash
cd ml
pip install -r requirements.txt
python run_pipeline.py --download --cleanup-zip
```

## Future TypeScript Inference Contract

Each `exports/variants/<variant>.json` bundle is self-contained (zero Python/sklearn needed at runtime):
- **Scaling:** clip each feature to `[clipLow[i], clipHigh[i]]`, then `(clipped - medians[i]) / iqrs[i]`.
- **K-Means:** assign nearest centroid in `kmeans.centroidsScaled` via Euclidean distance; compare to `kmeans.clusterRadiusP95Scaled`.
- **Isolation Forest:** traverse `forest.trees[]` using `subsetFeatures[featureIndices[node]]`; accumulate `depth + c(nNodeSamples[leaf])`; compute:
  - `rawScore = Math.pow(2, -(totalDepth / nEstimators) / forest.cFactor)` *(higher = more anomalous)*
  - `decisionFunction = -rawScore - forest.offset` *(`< 0` = anomalous, matches scikit-learn)*

> Models describe statistical behavioural patterns and deviations for wellness analytics only—never medical diagnosis.
