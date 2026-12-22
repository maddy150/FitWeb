#!/usr/bin/env python3
"""
FitWeb Phase 1 — Global ML Model Training Pipeline.

Trains genuine unsupervised ML models per compatible feature variant strictly on the
participant-isolated training split (zero leakage to test participants or PMData):

  Model A: K-Means Clustering
    - Evaluates k in [2..6] on the training split with GroupKFold cross-participant
      silhouette & Adjusted Rand Index (ARI) stability checks.
    - Selects k maximizing silhouette while enforcing >= 5% minimum cluster share.
    - Generates interpretable cluster profiles (medians, means, IQRs, z-score shifts,
      and descriptive labels derived strictly from learned centroid signs).

  Model B: Isolation Forest (Multivariate Anomaly Detection)
    - Fits global IsolationForest (200 trees) on robust-scaled training features.
    - Also fits a within-person deviation IsolationForest (on participant-centered
      robust z-scores for participants with >= 10 complete days) for personal baseline
      anomaly scoring in future hybrid inference.
    - Records empirical score calibration quantiles for percentile-based explanation.
"""

from __future__ import annotations

import argparse
import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Tuple

import joblib
import numpy as np
import pandas as pd
from sklearn.cluster import KMeans
from sklearn.ensemble import IsolationForest
from sklearn.metrics import adjusted_rand_score, silhouette_score
from sklearn.model_selection import GroupKFold

from model_math import (
    apply_robust_scale,
    compute_robust_scale_params,
    serialize_isolation_forest,
)
from preprocessing import compute_within_person_deviations
from schema import FEATURE_UNITS, FEATURE_VARIANTS, PIPELINE_SCHEMA_VERSION

DEFAULT_PROCESSED_DIR = Path(__file__).resolve().parent / "data" / "processed"
DEFAULT_ARTIFACTS_DIR = Path(__file__).resolve().parent / "artifacts"


def _describe_cluster_from_centroid(
    centroid_scaled: np.ndarray,
    feature_names: List[str],
    cluster_idx: int,
) -> Dict[str, Any]:
    """
    Build an objective, data-driven label & top-feature summary directly from a
    learned K-Means centroid (no hardcoded clinical claims).
    """
    ranked = sorted(
        [(feature_names[i], float(centroid_scaled[i])) for i in range(len(feature_names))],
        key=lambda x: abs(x[1]),
        reverse=True,
    )
    pretty_map = {
        "hrv_rmssd_ms": "HRV (RMSSD)",
        "rhr_bpm": "Resting HR",
        "sleep_actual_min": "Sleep Duration",
        "sleep_efficiency_pct": "Sleep Efficiency",
        "sleep_deep_min": "Deep Sleep",
        "sleep_rem_min": "REM Sleep",
        "sleep_light_min": "Light Sleep",
        "sleep_awake_min": "Awake Time",
        "steps": "Steps",
        "active_minutes": "Active Minutes",
        "light_active_minutes": "Light Activity",
        "active_energy_kcal": "Active Energy",
        "total_energy_kcal": "Total Energy (TDEE)",
        "workout_count": "Workouts",
        "workout_duration_min": "Workout Duration",
        "workout_calories_kcal": "Workout Calories",
        "weight_kg": "Weight",
        "body_fat_pct": "Body Fat",
    }
    notable = []
    for fname, val in ranked[:3]:
        if abs(val) < 0.30:
            continue
        direction = "High" if val > 0 else "Low"
        pretty = pretty_map.get(fname, fname.replace("_", " ").title())
        notable.append(f"{direction} {pretty}")

    auto_label = " / ".join(notable[:2]) if notable else f"Balanced Profile (Cluster {cluster_idx + 1})"
    return {
        "autoLabel": auto_label,
        "topDrivers": [
            {"feature": fname, "scaledCentroid": round(val, 4), "direction": "above_median" if val >= 0 else "below_median"}
            for fname, val in ranked[:4]
        ],
    }


def _select_optimal_k(
    X_train: np.ndarray,
    groups: np.ndarray,
    k_candidates: List[int],
    random_state: int,
) -> Tuple[int, List[Dict[str, Any]]]:
    """
    Select k using silhouette score + cross-participant GroupKFold ARI stability,
    rejecting degenerate tiny clusters (<5% of training rows).
    """
    unique_groups = np.unique(groups)
    n_splits = min(5, max(2, len(unique_groups) // 3))
    use_gkf = len(unique_groups) >= 6

    results: List[Dict[str, Any]] = []
    for k in k_candidates:
        if len(X_train) < k * 10:
            continue
        km = KMeans(n_clusters=k, n_init=20, random_state=random_state)
        labels = km.fit_predict(X_train)
        counts = np.bincount(labels, minlength=k)
        min_share = float(np.min(counts) / len(X_train))

        if len(X_train) > 4000:
            rng = np.random.default_rng(random_state)
            idx = rng.choice(len(X_train), size=4000, replace=False)
            sil = float(silhouette_score(X_train[idx], labels[idx]))
        else:
            sil = float(silhouette_score(X_train, labels))

        fold_aris: List[float] = []
        if use_gkf:
            gkf = GroupKFold(n_splits=n_splits)
            for tr_idx, _ in gkf.split(X_train, groups=groups):
                km_fold = KMeans(n_clusters=k, n_init=10, random_state=random_state)
                km_fold.fit(X_train[tr_idx])
                fold_labels_all = km_fold.predict(X_train)
                fold_aris.append(float(adjusted_rand_score(labels, fold_labels_all)))

        ari_mean = float(np.mean(fold_aris)) if fold_aris else float("nan")
        # Require balanced archetypes (>= 8% of training days per cluster) so single-tail
        # outliers are handled by Isolation Forest rather than collapsing K-Means.
        eligible = min_share >= 0.08
        results.append(
            {
                "k": k,
                "silhouette": round(sil, 4),
                "inertia": round(float(km.inertia_), 2),
                "minClusterShare": round(min_share, 4),
                "cvStabilityAri": round(ari_mean, 4) if np.isfinite(ari_mean) else None,
                "eligible": eligible,
            }
        )

    eligible_results = [r for r in results if r["eligible"]]
    pool = eligible_results if eligible_results else results
    if not pool:
        return 2, results

    # Prefer well-separated, cross-participant stable archetypes
    best = max(pool, key=lambda r: (r["silhouette"] + 0.25 * (r["cvStabilityAri"] or 0.0)))
    return int(best["k"]), results


def _quantile_summary(scores: np.ndarray) -> Dict[str, float]:
    qs = [1, 5, 10, 25, 50, 75, 90, 95, 99]
    return {f"p{q:02d}": round(float(np.percentile(scores, q)), 6) for q in qs}


def train_variant(
    spec: Any,
    primary_df: pd.DataFrame,
    primary_dataset_name: str,
    artifacts_dir: Path,
    n_estimators: int = 200,
    random_state: int = 42,
) -> Dict[str, Any]:
    feats = list(spec.features)
    train_df = primary_df[primary_df["split"] == "train"].dropna(subset=feats).copy()
    test_df = primary_df[primary_df["split"] == "test"].dropna(subset=feats).copy()

    n_train = len(train_df)
    n_train_pids = int(train_df["participant_id"].nunique()) if n_train else 0
    if n_train < spec.min_train_rows or n_train_pids < spec.min_participants:
        return {
            "trained": False,
            "reason": (
                f"Insufficient complete training rows ({n_train} < {spec.min_train_rows}) "
                f"or participants ({n_train_pids} < {spec.min_participants})."
            ),
            "features": feats,
        }

    # Fit robust scaler strictly on training split for Isolation Forest (zero leakage)
    X_train_raw = train_df[feats].to_numpy(dtype=float)
    scaler = compute_robust_scale_params(X_train_raw, feats)
    X_train_scaled = apply_robust_scale(X_train_raw, scaler)
    groups_train = train_df["participant_id"].to_numpy()

    # For K-Means behavioural clustering, winsorize to [p02, p98] and apply std z-score
    # clipped to [-3, 3] so tight-IQR features (e.g. sleep_efficiency_pct) do not collapse
    # K-Means into a tiny outlier cluster. Outliers are handled by Isolation Forest.
    km_clip_low = np.percentile(X_train_raw, 2, axis=0)
    km_clip_high = np.percentile(X_train_raw, 98, axis=0)
    X_km_clipped = np.clip(X_train_raw, km_clip_low, km_clip_high)
    km_means = np.mean(X_km_clipped, axis=0)
    km_stds = np.std(X_km_clipped, axis=0)
    km_safe_stds = np.where(km_stds > 1e-6, km_stds, 1.0)
    kmeans_scaler = {
        "method": "WinsorizedZScore([p02, p98] -> mean/std -> clip[-3, 3])",
        "featureNames": list(feats),
        "means": [round(float(v), 6) for v in km_means],
        "stds": [round(float(v), 6) for v in km_safe_stds],
        "clipLow": [round(float(v), 6) for v in km_clip_low],
        "clipHigh": [round(float(v), 6) for v in km_clip_high],
        "zClip": 3.0,
    }
    X_train_km = np.clip((X_km_clipped - km_means) / km_safe_stds, -3.0, 3.0)

    # -------- Model A: K-Means Clustering --------
    best_k, k_search = _select_optimal_k(
        X_train_km, groups_train, k_candidates=[2, 3, 4, 5], random_state=random_state
    )
    kmeans = KMeans(n_clusters=best_k, n_init=30, random_state=random_state)
    train_labels = kmeans.fit_predict(X_train_km)

    cluster_profiles: List[Dict[str, Any]] = []
    cluster_radius_p95: List[float] = []
    for c_idx in range(best_k):
        mask = train_labels == c_idx
        c_raw = X_train_raw[mask]
        c_km = X_train_km[mask]
        center_scaled = kmeans.cluster_centers_[c_idx]
        dists = np.linalg.norm(c_km - center_scaled, axis=1)
        p95_dist = float(np.percentile(dists, 95)) if len(dists) > 0 else 0.0
        cluster_radius_p95.append(round(p95_dist, 6))

        desc = _describe_cluster_from_centroid(center_scaled, feats, c_idx)
        feature_stats: Dict[str, Dict[str, float]] = {}
        for j, fname in enumerate(feats):
            col_vals = c_raw[:, j]
            feature_stats[fname] = {
                "unit": FEATURE_UNITS.get(fname, ""),
                "median": round(float(np.median(col_vals)), 3),
                "mean": round(float(np.mean(col_vals)), 3),
                "std": round(float(np.std(col_vals)), 3),
                "q25": round(float(np.percentile(col_vals, 25)), 3),
                "q75": round(float(np.percentile(col_vals, 75)), 3),
            }

        cluster_profiles.append(
            {
                "clusterId": c_idx,
                "label": desc["autoLabel"],
                "topDrivers": desc["topDrivers"],
                "trainCount": int(np.sum(mask)),
                "trainShare": round(float(np.mean(mask)), 4),
                "radiusP95Scaled": round(p95_dist, 4),
                "centroidScaled": [round(float(v), 6) for v in center_scaled],
                "centroidOriginalMedian": [round(float(np.median(c_raw[:, j])), 3) for j in range(len(feats))],
                "featureStats": feature_stats,
            }
        )

    # -------- Model B: Global Isolation Forest --------
    # Use contamination=0.05 (5% calibrated tail threshold) to avoid excessive false alarms
    # compared to sklearn's default 'auto' offset on skewed wearable features.
    iforest = IsolationForest(
        n_estimators=n_estimators,
        max_samples="auto",
        contamination=0.05,
        random_state=random_state,
        n_jobs=-1,
    )
    iforest.fit(X_train_scaled)
    # Match our pure-TS convention: rawScore = -score_samples(X) in (0, 1] (higher = more anomalous)
    train_raw_scores = -iforest.score_samples(X_train_scaled)
    train_decision = iforest.decision_function(X_train_scaled)
    global_calibration = {
        "contamination": 0.05,
        "trainRawScoreQuantiles": _quantile_summary(train_raw_scores),
        "trainDecisionQuantiles": _quantile_summary(train_decision),
        "trainAnomalyRateDefaultThreshold": round(float(np.mean(train_decision < 0)), 4),
    }

    # -------- Model B2: Within-Person Deviation Isolation Forest --------
    wp_train_df = compute_within_person_deviations(train_df, feats, min_days_per_person=10)
    wp_meta: Dict[str, Any] = {"trained": False}
    wp_model_path = None
    model_dir = artifacts_dir / "models" / spec.name
    model_dir.mkdir(parents=True, exist_ok=True)

    if len(wp_train_df) >= 80 and wp_train_df["participant_id"].nunique() >= 4:
        X_wp = wp_train_df[feats].to_numpy(dtype=float)
        wp_iforest = IsolationForest(
            n_estimators=n_estimators,
            max_samples="auto",
            contamination=0.05,
            random_state=random_state,
            n_jobs=-1,
        )
        wp_iforest.fit(X_wp)
        wp_scores = -wp_iforest.score_samples(X_wp)
        wp_decision = wp_iforest.decision_function(X_wp)
        wp_model_path = model_dir / "isolation_forest_within_person.joblib"
        joblib.dump(wp_iforest, wp_model_path)
        wp_meta = {
            "trained": True,
            "trainRows": int(len(wp_train_df)),
            "trainParticipants": int(wp_train_df["participant_id"].nunique()),
            "minDaysPerPerson": 10,
            "inputDefinition": "Within-person robust z-score: (x - median_p) / max(1.4826 * MAD_p, 1e-3), clipped [-8, 8].",
            "trainRawScoreQuantiles": _quantile_summary(wp_scores),
            "trainDecisionQuantiles": _quantile_summary(wp_decision),
            "trainAnomalyRateDefaultThreshold": round(float(np.mean(wp_decision < 0)), 4),
            "serializedForestPath": str(model_dir / "isolation_forest_within_person.json"),
        }
        # Save serialized JSON tree structure separately to keep summary compact
        (model_dir / "isolation_forest_within_person.json").write_text(
            json.dumps(serialize_isolation_forest(wp_iforest)),
            encoding="utf-8",
        )
    else:
        wp_meta = {
            "trained": False,
            "reason": f"Too few participants/rows with >=10 complete days ({len(wp_train_df)} rows).",
        }

    # Save native joblib artifacts + serialized global forest JSON
    joblib.dump(kmeans, model_dir / "kmeans.joblib")
    joblib.dump(iforest, model_dir / "isolation_forest.joblib")
    (model_dir / "isolation_forest.json").write_text(
        json.dumps(serialize_isolation_forest(iforest)),
        encoding="utf-8",
    )

    dataset_limitation = (
        "Trained on European adult cohort wearing Fitbit Sense (LifeSnaps, n<=71). May exhibit baseline shift on different populations or wearable vendors."
        if primary_dataset_name == "lifesnaps"
        else "Trained on PMData Fitbit Versa 2 cohort (n<=16 participants) because PMData provides exact sleep-stage minutes; validate cautiously before generalizing across large populations."
    )
    limitations = [
        dataset_limitation,
        "Unsupervised clustering and anomaly detection describe statistical patterns—never clinical diagnoses.",
        "Complete-case rows only for each feature variant; missing fields must route to a compatible lower-dimensional variant instead of fabricating inputs.",
    ]
    if "total_energy_kcal" in feats:
        limitations.append(
            "Uses total_energy_kcal (TDEE = BMR + active), which depends on body mass, height, age, and sex—not interchangeable with active_energy_kcal."
        )
    if "hrv_rmssd_ms" in feats:
        limitations.append(
            "Trained strictly on RMSSD (ms). Do not feed SDNN, LF/HF, or entropy HRV metrics into this variant."
        )

    return {
        "trained": True,
        "name": spec.name,
        "primaryDataset": primary_dataset_name,
        "description": spec.description,
        "features": feats,
        "units": {f: FEATURE_UNITS.get(f, "") for f in feats},
        "trainRows": n_train,
        "trainParticipants": n_train_pids,
        "holdoutTestRows": int(len(test_df)),
        "holdoutTestParticipants": int(test_df["participant_id"].nunique()) if len(test_df) else 0,
        "scaler": scaler,
        "kmeans": {
            "k": best_k,
            "scaler": kmeans_scaler,
            "kSearch": k_search,
            "centroidsScaled": [[round(float(v), 6) for v in row] for row in kmeans.cluster_centers_],
            "clusterRadiusP95Scaled": cluster_radius_p95,
            "clusterProfiles": cluster_profiles,
        },
        "isolationForest": {
            "nEstimators": n_estimators,
            "calibration": global_calibration,
            "serializedForestPath": str(model_dir / "isolation_forest.json"),
        },
        "isolationForestWithinPerson": wp_meta,
        "limitations": limitations,
    }


def train_all_variants(
    processed_dir: Path = DEFAULT_PROCESSED_DIR,
    artifacts_dir: Path = DEFAULT_ARTIFACTS_DIR,
    n_estimators: int = 200,
    random_state: int = 42,
) -> Dict[str, Any]:
    datasets: Dict[str, pd.DataFrame] = {}
    for name in ("lifesnaps", "pmdata"):
        path = processed_dir / f"{name}_daily.csv"
        if path.exists():
            df = pd.read_csv(path)
            if "split" not in df.columns:
                raise ValueError(f"Processed {name} CSV missing `split` column (run preprocessing.py).")
            datasets[name] = df

    if not datasets:
        raise FileNotFoundError(
            f"No processed CSVs found under {processed_dir}. Run `download_datasets.py` and `preprocessing.py` first."
        )

    artifacts_dir.mkdir(parents=True, exist_ok=True)
    summary: Dict[str, Any] = {
        "schemaVersion": PIPELINE_SCHEMA_VERSION,
        "trainedAt": datetime.now(timezone.utc).isoformat(),
        "primaryDataset": "lifesnaps",
        "secondaryDataset": "pmdata",
        "randomState": random_state,
        "variants": {},
    }

    for spec in FEATURE_VARIANTS:
        ds_name = spec.required_datasets[0]
        if ds_name not in datasets:
            summary["variants"][spec.name] = {
                "trained": False,
                "reason": f"Required dataset `{ds_name}` not processed.",
                "features": list(spec.features),
            }
            print(f"[train] Skipped `{spec.name}`: missing dataset `{ds_name}`.")
            continue

        print(f"[train] Training variant `{spec.name}` on `{ds_name}` ({len(spec.features)} features)...")
        res = train_variant(
            spec=spec,
            primary_df=datasets[ds_name],
            primary_dataset_name=ds_name,
            artifacts_dir=artifacts_dir,
            n_estimators=n_estimators,
            random_state=random_state,
        )
        summary["variants"][spec.name] = res
        if res.get("trained"):
            print(
                f"  -> Trained: dataset={ds_name}, rows={res['trainRows']} (p={res['trainParticipants']}), "
                f"KMeans k={res['kmeans']['k']}, "
                f"IF_within_person={res['isolationForestWithinPerson']['trained']}"
            )
        else:
            print(f"  -> Skipped: {res['reason']}")

    out_path = artifacts_dir / "training_summary.json"
    out_path.write_text(json.dumps(summary, indent=2), encoding="utf-8")
    print(f"[train] Saved training summary -> {out_path}")
    return summary


def main() -> int:
    parser = argparse.ArgumentParser(description="Train FitWeb Phase 1 Global ML models (K-Means + Isolation Forest).")
    parser.add_argument("--processed-dir", type=Path, default=DEFAULT_PROCESSED_DIR)
    parser.add_argument("--artifacts-dir", type=Path, default=DEFAULT_ARTIFACTS_DIR)
    parser.add_argument("--n-estimators", type=int, default=200)
    parser.add_argument("--seed", type=int, default=42)
    args = parser.parse_args()

    train_all_variants(
        processed_dir=args.processed_dir,
        artifacts_dir=args.artifacts_dir,
        n_estimators=args.n_estimators,
        random_state=args.seed,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
