#!/usr/bin/env python3
"""
FitWeb Phase 1 — Leak-Free Evaluation Suite for Global ML Models.

Evaluates trained K-Means and Isolation Forest models across:
1. Participant-level holdout splits (train vs unseen test participants).
2. Cross-dataset generalization (LifeSnaps-trained models scored on PMData without refitting).
3. Feature distribution drift (KS statistic & mean/SD shift) across datasets.
4. Weak-label wellness alignment (evaluating whether anomaly scores correlate with held-out
   subjective stress/fatigue/readiness/soreness/injury sidecars — NOT clinical diagnosis!).
5. Controlled synthetic perturbation benchmark (testing multivariate anomaly recall/FPR
   against a simple single-feature z-score baseline on held-out unseen test rows).
6. Feature contribution analysis (mean absolute standardized deviation on flagged days).
"""

from __future__ import annotations

import argparse
import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

import joblib
import numpy as np
import pandas as pd
from scipy.stats import ks_2samp, mannwhitneyu
from sklearn.metrics import (
    average_precision_score,
    calinski_harabasz_score,
    davies_bouldin_score,
    roc_auc_score,
    silhouette_score,
)

from model_math import apply_robust_scale
from schema import FEATURE_VARIANTS

DEFAULT_PROCESSED_DIR = Path(__file__).resolve().parent / "data" / "processed"
DEFAULT_ARTIFACTS_DIR = Path(__file__).resolve().parent / "artifacts"


def _apply_kmeans_scale(arr: np.ndarray, km_scaler: Dict[str, Any], fallback_scaler: Dict[str, Any]) -> np.ndarray:
    if km_scaler and "means" in km_scaler and "stds" in km_scaler:
        clip_low = np.asarray(km_scaler["clipLow"], dtype=float)
        clip_high = np.asarray(km_scaler["clipHigh"], dtype=float)
        means = np.asarray(km_scaler["means"], dtype=float)
        stds = np.asarray(km_scaler["stds"], dtype=float)
        z_clip = float(km_scaler.get("zClip", 3.0))
        return np.clip((np.clip(arr, clip_low, clip_high) - means) / stds, -z_clip, z_clip)
    return apply_robust_scale(arr, fallback_scaler)


def _safe_clustering_metrics(X: np.ndarray, labels: np.ndarray) -> Dict[str, Any]:
    unique_labels = np.unique(labels)
    if len(X) < 10 or len(unique_labels) < 2:
        return {"valid": False, "reason": "Insufficient rows or <2 populated clusters."}
    # Subsample deterministically if huge for fast silhouette computation
    if len(X) > 4000:
        rng = np.random.default_rng(42)
        idx = rng.choice(len(X), size=4000, replace=False)
        Xs, ls = X[idx], labels[idx]
    else:
        Xs, ls = X, labels
    counts = {str(int(k)): int(np.sum(labels == k)) for k in unique_labels}
    return {
        "valid": True,
        "sampleCount": int(len(X)),
        "silhouette": round(float(silhouette_score(Xs, ls)), 4),
        "daviesBouldin": round(float(davies_bouldin_score(X, labels)), 4),
        "calinskiHarabasz": round(float(calinski_harabasz_score(X, labels)), 2),
        "clusterCounts": counts,
        "clusterProportions": {k: round(v / len(X), 4) for k, v in counts.items()},
    }


def _evaluate_weak_label_alignment(
    raw_scores: np.ndarray,
    df_subset: pd.DataFrame,
    label_specs: List[Dict[str, Any]],
) -> List[Dict[str, Any]]:
    """
    Evaluate whether unsupervised anomaly scores rank high-stress / high-fatigue / low-readiness
    days higher than normal days. Framed strictly as observational wellness alignment.
    """
    results: List[Dict[str, Any]] = []
    for spec in label_specs:
        col = spec["column"]
        if col not in df_subset.columns:
            continue
        vals = pd.to_numeric(df_subset[col], errors="coerce").to_numpy()
        valid = np.isfinite(vals)
        if int(np.sum(valid)) < 30:
            continue
        v_valid = vals[valid]
        s_valid = raw_scores[valid]

        if spec["mode"] == "binary_positive":
            y = (v_valid > 0).astype(int)
        elif spec["mode"] == "high_quantile":
            thr = float(np.quantile(v_valid, spec["quantile"]))
            y = (v_valid >= thr).astype(int)
        else:
            thr = float(np.quantile(v_valid, spec["quantile"]))
            y = (v_valid <= thr).astype(int)

        pos = int(np.sum(y == 1))
        neg = int(np.sum(y == 0))
        if pos < 5 or neg < 5:
            continue

        auc = float(roc_auc_score(y, s_valid))
        ap = float(average_precision_score(y, s_valid))
        u_stat, p_val = mannwhitneyu(s_valid[y == 1], s_valid[y == 0], alternative="greater")
        results.append(
            {
                "label": spec["name"],
                "column": col,
                "nValid": int(len(y)),
                "nPositive": pos,
                "nNegative": neg,
                "rocAuc": round(auc, 4),
                "prAuc": round(ap, 4),
                "mannWhitneyU": round(float(u_stat), 2),
                "pValueOneSided": round(float(p_val), 5),
                "meanScorePositive": round(float(np.mean(s_valid[y == 1])), 4),
                "meanScoreNegative": round(float(np.mean(s_valid[y == 0])), 4),
            }
        )
    return results


def _run_perturbation_benchmark(
    X_test_scaled: np.ndarray,
    iforest: Any,
    feature_names: List[str],
    random_state: int = 42,
) -> Dict[str, Any]:
    """
    Controlled synthetic perturbation stress-test on held-out unseen participant days.
    Measures how effectively the multivariate Isolation Forest flags realistic multi-metric
    shifts compared against a simple univariate max-|z| >= 2.5 rule baseline.
    """
    if len(X_test_scaled) < 30:
        return {"valid": False, "reason": "Insufficient holdout test rows (<30)."}

    rng = np.random.default_rng(random_state)
    n_clean = len(X_test_scaled)
    n_pert = min(n_clean, max(30, int(n_clean * 0.25)))
    chosen = rng.choice(n_clean, size=n_pert, replace=False)
    X_pert = X_test_scaled[chosen].copy()

    # Apply realistic coordinated physiological/behavioural perturbations (in IQR-scaled units)
    shifts = {
        "sleep_actual_min": -2.2,
        "sleep_efficiency_pct": -1.8,
        "hrv_rmssd_ms": -2.0,
        "rhr_bpm": +2.0,
        "steps": -1.8,
        "active_minutes": -1.6,
        "sleep_deep_min": -1.5,
    }
    applied = {}
    for j, name in enumerate(feature_names):
        if name in shifts:
            jitter = rng.normal(loc=shifts[name], scale=0.3, size=n_pert)
            X_pert[:, j] += jitter
            applied[name] = shifts[name]

    if not applied:
        # Generic 2-feature coordinated shift fallback
        X_pert[:, 0] += rng.normal(-2.2, 0.3, size=n_pert)
        X_pert[:, 1] += rng.normal(+2.0, 0.3, size=n_pert)
        applied[feature_names[0]] = -2.2
        applied[feature_names[1]] = +2.0

    X_eval = np.vstack([X_test_scaled, X_pert])
    y_eval = np.concatenate([np.zeros(n_clean, dtype=int), np.ones(n_pert, dtype=int)])

    raw_if_scores = -iforest.score_samples(X_eval)
    preds_if = (iforest.predict(X_eval) == -1).astype(int)

    # Simple univariate baseline: max |scaled feature| >= 2.5
    max_abs_z = np.max(np.abs(X_eval), axis=1)
    preds_uni = (max_abs_z >= 2.5).astype(int)

    def _metrics(y_true: np.ndarray, y_pred: np.ndarray, cont_scores: np.ndarray) -> Dict[str, float]:
        tp = int(np.sum((y_true == 1) & (y_pred == 1)))
        fp = int(np.sum((y_true == 0) & (y_pred == 1)))
        fn = int(np.sum((y_true == 1) & (y_pred == 0)))
        tn = int(np.sum((y_true == 0) & (y_pred == 0)))
        return {
            "rocAuc": round(float(roc_auc_score(y_true, cont_scores)), 4),
            "prAuc": round(float(average_precision_score(y_true, cont_scores)), 4),
            "recall": round(tp / max(tp + fn, 1), 4),
            "precision": round(tp / max(tp + fp, 1), 4),
            "falsePositiveRate": round(fp / max(fp + tn, 1), 4),
        }

    return {
        "valid": True,
        "note": (
            "Synthetic perturbation benchmark ONLY (not real clinical labels). "
            "Compares multivariate Isolation Forest against a max-|robust_z|>=2.5 baseline."
        ),
        "nCleanHoldoutDays": n_clean,
        "nPerturbedDays": n_pert,
        "appliedScaledShifts": applied,
        "isolationForest": _metrics(y_eval, preds_if, raw_if_scores),
        "univariateBaseline": _metrics(y_eval, preds_uni, max_abs_z),
    }


def _compute_feature_contributions(
    X_scaled: np.ndarray,
    preds: np.ndarray,
    feature_names: List[str],
) -> Dict[str, Any]:
    anom_mask = preds == -1
    norm_mask = preds == 1
    if int(np.sum(anom_mask)) < 3 or int(np.sum(norm_mask)) < 3:
        return {"valid": False, "reason": "Too few anomalous or normal rows."}

    mean_abs_anom = np.mean(np.abs(X_scaled[anom_mask]), axis=0)
    mean_abs_norm = np.mean(np.abs(X_scaled[norm_mask]), axis=0)
    mean_signed_anom = np.mean(X_scaled[anom_mask], axis=0)

    ranked = sorted(
        [
            {
                "feature": name,
                "meanAbsScaledAnomalous": round(float(mean_abs_anom[i]), 4),
                "meanAbsScaledNormal": round(float(mean_abs_norm[i]), 4),
                "deviationRatio": round(float(mean_abs_anom[i] / max(mean_abs_norm[i], 1e-3)), 3),
                "meanSignedShiftAnomalous": round(float(mean_signed_anom[i]), 4),
            }
            for i, name in enumerate(feature_names)
        ],
        key=lambda d: d["meanAbsScaledAnomalous"],
        reverse=True,
    )
    return {
        "valid": True,
        "anomalousCount": int(np.sum(anom_mask)),
        "normalCount": int(np.sum(norm_mask)),
        "rankedFeatures": ranked,
    }


def _distribution_drift(
    train_df: pd.DataFrame,
    other_df: pd.DataFrame,
    feature_names: List[str],
) -> Dict[str, Any]:
    drift: Dict[str, Any] = {}
    for col in feature_names:
        a = pd.to_numeric(train_df[col], errors="coerce").dropna().to_numpy()
        b = pd.to_numeric(other_df[col], errors="coerce").dropna().to_numpy()
        if len(a) < 10 or len(b) < 10:
            continue
        stat, pval = ks_2samp(a, b)
        drift[col] = {
            "trainMean": round(float(np.mean(a)), 3),
            "trainStd": round(float(np.std(a)), 3),
            "evalMean": round(float(np.mean(b)), 3),
            "evalStd": round(float(np.std(b)), 3),
            "ksStatistic": round(float(stat), 4),
            "ksPValue": round(float(pval), 6),
        }
    return drift


def evaluate_all_variants(
    processed_dir: Path = DEFAULT_PROCESSED_DIR,
    artifacts_dir: Path = DEFAULT_ARTIFACTS_DIR,
) -> Dict[str, Any]:
    trained_summary_path = artifacts_dir / "training_summary.json"
    if not trained_summary_path.exists():
        raise FileNotFoundError(
            f"{trained_summary_path} not found. Run `python train_global_models.py` first."
        )
    trained_summary = json.loads(trained_summary_path.read_text(encoding="utf-8"))

    ls_path = processed_dir / "lifesnaps_daily.csv"
    pm_path = processed_dir / "pmdata_daily.csv"
    ls_df = pd.read_csv(ls_path) if ls_path.exists() else None
    pm_df = pd.read_csv(pm_path) if pm_path.exists() else None

    if ls_df is None:
        raise FileNotFoundError(f"Primary dataset {ls_path} not found.")

    eval_report: Dict[str, Any] = {
        "evaluatedAt": datetime.now(timezone.utc).isoformat(),
        "disclaimer": (
            "All evaluations measure statistical clustering quality, cross-dataset compatibility, "
            "and observational wellness alignment. These models are NOT medical diagnostic tools."
        ),
        "variants": {},
    }

    ls_label_specs = [
        {"name": "Low Fitbit Stress Mgmt Score (bottom quartile = higher stress)", "column": "eval_stress_score", "mode": "low_quantile", "quantile": 0.25},
        {"name": "Self-reported Tired Day (EMA)", "column": "eval_fatigue", "mode": "binary_positive"},
        {"name": "Not Happy Day (EMA)", "column": "eval_mood", "mode": "low_quantile", "quantile": 0.25},
    ]
    pm_label_specs = [
        {"name": "High Fatigue (top quartile)", "column": "eval_fatigue", "mode": "high_quantile", "quantile": 0.75},
        {"name": "Low Readiness (bottom quartile)", "column": "eval_readiness", "mode": "low_quantile", "quantile": 0.25},
        {"name": "High Stress (top quartile)", "column": "eval_stress_score", "mode": "high_quantile", "quantile": 0.75},
        {"name": "High Soreness (top quartile)", "column": "eval_soreness", "mode": "high_quantile", "quantile": 0.75},
        {"name": "Reported Injury Day", "column": "eval_has_injury", "mode": "binary_positive"},
    ]

    datasets_map: Dict[str, Optional[pd.DataFrame]] = {
        "lifesnaps": ls_df,
        "pmdata": pm_df,
    }

    for spec in FEATURE_VARIANTS:
        v_meta = trained_summary.get("variants", {}).get(spec.name)
        if not v_meta or not v_meta.get("trained"):
            eval_report["variants"][spec.name] = {
                "evaluated": False,
                "reason": v_meta.get("reason", "Variant not trained.") if v_meta else "Missing training entry.",
            }
            continue

        primary_name = v_meta.get("primaryDataset", spec.required_datasets[0])
        primary_df = datasets_map.get(primary_name)
        if primary_df is None:
            eval_report["variants"][spec.name] = {
                "evaluated": False,
                "reason": f"Primary dataset `{primary_name}` CSV missing.",
            }
            continue
        primary_label_specs = ls_label_specs if primary_name == "lifesnaps" else pm_label_specs

        feats = list(spec.features)
        model_dir = artifacts_dir / "models" / spec.name
        kmeans = joblib.load(model_dir / "kmeans.joblib")
        iforest = joblib.load(model_dir / "isolation_forest.joblib")
        scaler = v_meta["scaler"]

        train_df = primary_df[primary_df["split"] == "train"].dropna(subset=feats).copy()
        test_df = primary_df[primary_df["split"] == "test"].dropna(subset=feats).copy()

        train_raw = train_df[feats].to_numpy(dtype=float)
        test_raw = test_df[feats].to_numpy(dtype=float)
        km_scaler = v_meta.get("kmeans", {}).get("scaler")

        X_train = apply_robust_scale(train_raw, scaler)
        X_test = apply_robust_scale(test_raw, scaler)
        X_train_km = _apply_kmeans_scale(train_raw, km_scaler, scaler)
        X_test_km = _apply_kmeans_scale(test_raw, km_scaler, scaler)

        train_cluster_labels = kmeans.predict(X_train_km)
        test_cluster_labels = kmeans.predict(X_test_km)
        test_if_raw = -iforest.score_samples(X_test)
        test_if_preds = iforest.predict(X_test)

        variant_eval: Dict[str, Any] = {
            "evaluated": True,
            "primaryDataset": primary_name,
            "features": feats,
            "primaryTrain": {
                "dataset": primary_name,
                "participants": int(train_df["participant_id"].nunique()),
                "clustering": _safe_clustering_metrics(X_train_km, train_cluster_labels),
            },
            "primaryHoldoutTest": {
                "dataset": primary_name,
                "participants": int(test_df["participant_id"].nunique()),
                "clustering": _safe_clustering_metrics(X_test_km, test_cluster_labels),
                "isolationForestAnomalyRate": round(float(np.mean(test_if_preds == -1)), 4),
                "featureContributions": _compute_feature_contributions(X_test, test_if_preds, feats),
                "weakLabelAlignment": _evaluate_weak_label_alignment(test_if_raw, test_df, primary_label_specs),
                "perturbationBenchmark": _run_perturbation_benchmark(X_test, iforest, feats),
            },
            "crossDatasetPmdata": {"evaluated": False},
            "limitations": list(v_meta.get("limitations", [])),
        }

        if spec.cross_dataset_eval_dataset == "pmdata" and pm_df is not None:
            pm_valid = pm_df.dropna(subset=feats).copy()
            if len(pm_valid) >= 30:
                pm_raw = pm_valid[feats].to_numpy(dtype=float)
                X_pm = apply_robust_scale(pm_raw, scaler)
                X_pm_km = _apply_kmeans_scale(pm_raw, km_scaler, scaler)
                pm_labels = kmeans.predict(X_pm_km)
                pm_if_raw = -iforest.score_samples(X_pm)
                pm_if_preds = iforest.predict(X_pm)
                variant_eval["crossDatasetPmdata"] = {
                    "evaluated": True,
                    "sampleCount": int(len(pm_valid)),
                    "participants": int(pm_valid["participant_id"].nunique()),
                    "clustering": _safe_clustering_metrics(X_pm_km, pm_labels),
                    "isolationForestAnomalyRate": round(float(np.mean(pm_if_preds == -1)), 4),
                    "featureContributions": _compute_feature_contributions(X_pm, pm_if_preds, feats),
                    "weakLabelAlignment": _evaluate_weak_label_alignment(pm_if_raw, pm_valid, pm_label_specs),
                    "distributionDriftVsTrain": _distribution_drift(train_df, pm_valid, feats),
                }
            else:
                variant_eval["crossDatasetPmdata"] = {
                    "evaluated": False,
                    "reason": f"Only {len(pm_valid)} complete PMData rows for {feats} (<30 required).",
                }
        elif spec.cross_dataset_eval_dataset is None:
            variant_eval["crossDatasetPmdata"] = {
                "evaluated": False,
                "reason": spec.notes or "PMData lacks one or more required features (e.g., RMSSD HRV).",
            }

        eval_report["variants"][spec.name] = variant_eval
        print(
            f"[eval] {spec.name} (primary={primary_name}): "
            f"test_sil={variant_eval['primaryHoldoutTest']['clustering'].get('silhouette')} "
            f"pmdata_eval={variant_eval['crossDatasetPmdata'].get('evaluated')}"
        )

    out_path = artifacts_dir / "evaluation_report.json"
    out_path.write_text(json.dumps(eval_report, indent=2), encoding="utf-8")
    print(f"[eval] Saved evaluation report -> {out_path}")
    return eval_report


def main() -> int:
    parser = argparse.ArgumentParser(description="Evaluate FitWeb Phase 1 Global ML models.")
    parser.add_argument("--processed-dir", type=Path, default=DEFAULT_PROCESSED_DIR)
    parser.add_argument("--artifacts-dir", type=Path, default=DEFAULT_ARTIFACTS_DIR)
    args = parser.parse_args()
    evaluate_all_variants(args.processed_dir, args.artifacts_dir)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
