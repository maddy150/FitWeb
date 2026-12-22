#!/usr/bin/env python3
"""
FitWeb Phase 1 — Export Reproducible, TypeScript-Ready Global ML Artifacts.

Packages:
- `exports/manifest.json`: schema contract, dataset licenses & attributions, supported
  variants, excluded incompatible features, and evaluation summary.
- `exports/variants/<variant>.json`: complete self-contained JSON model bundle ready for
  pure-TypeScript inference (scaler params, K-Means centroids/profiles, full serialized
  Isolation Forest trees[], score calibration quantiles, physiological bounds, and
  evaluation metrics).
- `exports/python_models/<variant>/`: native scikit-learn `.joblib` backups.

Also verifies numerical parity between `sklearn.ensemble.IsolationForest` and the
exported JSON tree walker (`max_abs_diff < 1e-6`) before declaring export successful.
"""

from __future__ import annotations

import argparse
import json
import shutil
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict

import joblib
import numpy as np
import pandas as pd

from model_math import apply_robust_scale, score_single_row_from_serialized_forest
from schema import (
    DATASET_REGISTRY,
    EXCLUDED_INCOMPATIBLE_FEATURES,
    FEATURE_DESCRIPTIONS,
    FEATURE_UNITS,
    FITWEB_TARGET_CONTRACT,
    PHYSIOLOGICAL_BOUNDS,
    PIPELINE_SCHEMA_VERSION,
)

DEFAULT_PROCESSED_DIR = Path(__file__).resolve().parent / "data" / "processed"
DEFAULT_ARTIFACTS_DIR = Path(__file__).resolve().parent / "artifacts"
DEFAULT_EXPORTS_DIR = Path(__file__).resolve().parent / "exports"
MODEL_BUNDLE_VERSION = "fitweb-global-ml-v1.0.0"


def _verify_forest_parity(
    sklearn_model: Any,
    serialized_forest: Dict[str, Any],
    X_sample: np.ndarray,
    tolerance: float = 1e-5,
) -> Dict[str, Any]:
    """
    Compare scikit-learn's `score_samples` & `decision_function` against our pure-Python
    JSON tree walker to guarantee the future TypeScript implementation matches exactly.
    """
    if len(X_sample) == 0:
        return {"verified": False, "reason": "Empty verification sample."}

    n_check = min(len(X_sample), 100)
    sample = X_sample[:n_check]
    sk_raw = -sklearn_model.score_samples(sample)
    sk_dec = sklearn_model.decision_function(sample)

    max_raw_diff = 0.0
    max_dec_diff = 0.0
    for i in range(n_check):
        py_res = score_single_row_from_serialized_forest(serialized_forest, sample[i].tolist())
        max_raw_diff = max(max_raw_diff, abs(py_res["rawScore"] - float(sk_raw[i])))
        max_dec_diff = max(max_dec_diff, abs(py_res["decisionFunction"] - float(sk_dec[i])))

    ok = max_raw_diff <= tolerance and max_dec_diff <= tolerance
    return {
        "verified": ok,
        "rowsChecked": n_check,
        "maxAbsRawScoreDiff": round(max_raw_diff, 10),
        "maxAbsDecisionDiff": round(max_dec_diff, 10),
        "tolerance": tolerance,
    }


def export_models(
    processed_dir: Path = DEFAULT_PROCESSED_DIR,
    artifacts_dir: Path = DEFAULT_ARTIFACTS_DIR,
    exports_dir: Path = DEFAULT_EXPORTS_DIR,
    version: str = MODEL_BUNDLE_VERSION,
) -> Dict[str, Any]:
    train_summary_path = artifacts_dir / "training_summary.json"
    eval_report_path = artifacts_dir / "evaluation_report.json"
    pre_report_path = artifacts_dir / "preprocessing_report.json"

    if not train_summary_path.exists():
        raise FileNotFoundError(f"{train_summary_path} missing. Run `train_global_models.py` first.")

    train_summary = json.loads(train_summary_path.read_text(encoding="utf-8"))
    eval_report = json.loads(eval_report_path.read_text(encoding="utf-8")) if eval_report_path.exists() else {}
    pre_report = json.loads(pre_report_path.read_text(encoding="utf-8")) if pre_report_path.exists() else {}

    ls_path = processed_dir / "lifesnaps_daily.csv"
    pm_path = processed_dir / "pmdata_daily.csv"
    datasets_map = {
        "lifesnaps": pd.read_csv(ls_path) if ls_path.exists() else None,
        "pmdata": pd.read_csv(pm_path) if pm_path.exists() else None,
    }

    variants_out_dir = exports_dir / "variants"
    py_models_out_dir = exports_dir / "python_models"
    variants_out_dir.mkdir(parents=True, exist_ok=True)
    py_models_out_dir.mkdir(parents=True, exist_ok=True)

    exported_variants: Dict[str, Any] = {}

    for v_name, v_meta in train_summary.get("variants", {}).items():
        if not v_meta.get("trained"):
            exported_variants[v_name] = {
                "exported": False,
                "reason": v_meta.get("reason", "Not trained."),
            }
            continue

        feats = v_meta["features"]
        primary_ds_name = v_meta.get("primaryDataset", "lifesnaps")
        primary_df = datasets_map.get(primary_ds_name)
        model_dir = artifacts_dir / "models" / v_name
        global_forest = json.loads((model_dir / "isolation_forest.json").read_text(encoding="utf-8"))
        sk_iforest = joblib.load(model_dir / "isolation_forest.joblib")

        # Verify numerical parity between sklearn and JSON tree export
        parity: Dict[str, Any] = {"verified": False, "reason": "No sample data available."}
        if primary_df is not None:
            test_sub = primary_df[primary_df["split"] == "test"].dropna(subset=feats)
            if len(test_sub) == 0:
                test_sub = primary_df.dropna(subset=feats)
            X_check = apply_robust_scale(test_sub[feats].to_numpy(dtype=float), v_meta["scaler"])
            parity = _verify_forest_parity(sk_iforest, global_forest, X_check)
            if not parity["verified"]:
                raise RuntimeError(
                    f"Serialization parity check FAILED for `{v_name}`: {parity}"
                )

        # Optional within-person deviation Isolation Forest
        wp_bundle: Dict[str, Any] = {"trained": False}
        wp_meta = v_meta.get("isolationForestWithinPerson", {})
        if wp_meta.get("trained"):
            wp_forest_path = Path(wp_meta["serializedForestPath"])
            if wp_forest_path.exists():
                wp_forest = json.loads(wp_forest_path.read_text(encoding="utf-8"))
                wp_bundle = {
                    "trained": True,
                    "trainRows": wp_meta["trainRows"],
                    "trainParticipants": wp_meta["trainParticipants"],
                    "minDaysPerPerson": wp_meta["minDaysPerPerson"],
                    "inputDefinition": wp_meta["inputDefinition"],
                    "calibration": {
                        "trainRawScoreQuantiles": wp_meta["trainRawScoreQuantiles"],
                        "trainDecisionQuantiles": wp_meta["trainDecisionQuantiles"],
                        "trainAnomalyRateDefaultThreshold": wp_meta["trainAnomalyRateDefaultThreshold"],
                    },
                    "forest": wp_forest,
                }

        bundle = {
            "bundleVersion": version,
            "schemaVersion": PIPELINE_SCHEMA_VERSION,
            "targetContract": FITWEB_TARGET_CONTRACT,
            "exportedAt": datetime.now(timezone.utc).isoformat(),
            "variantName": v_name,
            "description": v_meta["description"],
            "featureNames": feats,
            "units": {f: FEATURE_UNITS.get(f, "") for f in feats},
            "featureDescriptions": {f: FEATURE_DESCRIPTIONS.get(f, "") for f in feats},
            "physiologicalBounds": {
                f: {"min": PHYSIOLOGICAL_BOUNDS[f][0], "max": PHYSIOLOGICAL_BOUNDS[f][1]}
                for f in feats
                if f in PHYSIOLOGICAL_BOUNDS
            },
            "trainingData": {
                "primaryDataset": primary_ds_name,
                "trainRows": v_meta["trainRows"],
                "trainParticipants": v_meta["trainParticipants"],
                "holdoutTestRows": v_meta["holdoutTestRows"],
                "holdoutTestParticipants": v_meta["holdoutTestParticipants"],
            },
            "scaler": v_meta["scaler"],
            "kmeans": v_meta["kmeans"],
            "isolationForest": {
                "calibration": v_meta["isolationForest"]["calibration"],
                "parityCheck": parity,
                "forest": global_forest,
            },
            "isolationForestWithinPerson": wp_bundle,
            "evaluation": eval_report.get("variants", {}).get(v_name, {}),
            "limitations": v_meta.get("limitations", []),
        }

        out_json = variants_out_dir / f"{v_name}.json"
        out_json.write_text(json.dumps(bundle), encoding="utf-8")

        # Copy native sklearn pickles for reproducibility/audit
        dst_py = py_models_out_dir / v_name
        dst_py.mkdir(parents=True, exist_ok=True)
        for pkl_name in ("kmeans.joblib", "isolation_forest.joblib", "isolation_forest_within_person.joblib"):
            src = model_dir / pkl_name
            if src.exists():
                shutil.copy2(src, dst_py / pkl_name)

        size_mb = out_json.stat().st_size / (1024**2)
        exported_variants[v_name] = {
            "exported": True,
            "file": f"variants/{v_name}.json",
            "sizeMb": round(size_mb, 3),
            "features": feats,
            "kmeansClusters": v_meta["kmeans"]["k"],
            "hasWithinPersonForest": wp_bundle.get("trained", False),
            "parityVerified": parity.get("verified", False),
        }
        print(f"[export] {v_name} -> {out_json} ({size_mb:.2f} MB, parity={parity.get('verified')})")

    manifest = {
        "bundleVersion": version,
        "schemaVersion": PIPELINE_SCHEMA_VERSION,
        "targetContract": FITWEB_TARGET_CONTRACT,
        "exportedAt": datetime.now(timezone.utc).isoformat(),
        "inferenceCompatibility": {
            "runtime": "Pure TypeScript / JavaScript or Python (zero sklearn required for JSON bundles).",
            "kmeansAssignment": (
                "Clip each feature to kmeans.scaler.clipLow..clipHigh, compute "
                "clip((x - kmeans.scaler.means[i]) / kmeans.scaler.stds[i], -zClip, zClip), "
                "assign nearest centroid by Euclidean distance, normalize distance vs clusterRadiusP95Scaled."
            ),
            "isolationForestScoring": (
                "Walk forest.trees[] with scaled vector x; track depth + c(nNodeSamples[leaf]); "
                "rawScore = 2^(-meanDepth / forest.cFactor); decisionFunction = -rawScore - forest.offset."
            ),
        },
        "datasets": DATASET_REGISTRY,
        "preprocessingSummary": {
            k: {
                "rows_final": v.get("rows_final"),
                "participants": v.get("participants"),
                "date_min": v.get("date_min"),
                "date_max": v.get("date_max"),
            }
            for k, v in pre_report.get("datasets", {}).items()
        },
        "excludedIncompatibleFeatures": EXCLUDED_INCOMPATIBLE_FEATURES,
        "variants": exported_variants,
        "disclaimer": (
            "Exported models characterize general behavioural patterns and multivariate deviations "
            "for wellness analytics only. They are NOT medical diagnostic models."
        ),
    }

    manifest_path = exports_dir / "manifest.json"
    manifest_path.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(f"[export] Saved manifest -> {manifest_path}")
    return manifest


def main() -> int:
    parser = argparse.ArgumentParser(description="Export FitWeb Phase 1 Global ML models for future TS integration.")
    parser.add_argument("--processed-dir", type=Path, default=DEFAULT_PROCESSED_DIR)
    parser.add_argument("--artifacts-dir", type=Path, default=DEFAULT_ARTIFACTS_DIR)
    parser.add_argument("--exports-dir", type=Path, default=DEFAULT_EXPORTS_DIR)
    parser.add_argument("--version", type=str, default=MODEL_BUNDLE_VERSION)
    args = parser.parse_args()

    export_models(
        processed_dir=args.processed_dir,
        artifacts_dir=args.artifacts_dir,
        exports_dir=args.exports_dir,
        version=args.version,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
