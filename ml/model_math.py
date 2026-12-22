"""
Pure-Python Isolation Forest tree serialization and exact scoring helpers.

Allows exported JSON model files to be evaluated identically in both Python and
a future pure-TypeScript Node.js inference engine (zero sklearn/Python runtime needed).

Reference: Liu, Ting & Zhou (2008), "Isolation Forest", matching scikit-learn's
`IsolationForest._compute_chunked_score_samples` math:
    E(h(x)) = mean over trees of (depth(x) + c(leaf_size))
    anomaly_score_raw = 2^(-E(h(x)) / c(max_samples))          # in (0, 1], higher = more anomalous
    decision_function = -anomaly_score_raw - offset_           # matches sklearn (lower = more anomalous)
"""

from __future__ import annotations

import math
from typing import Any, Dict, List, Sequence


def average_path_length_c(n: int | float) -> float:
    """Exact expected path length of unsuccessful search in a BST of size n."""
    if n <= 1.0:
        return 0.0
    if n == 2.0:
        return 1.0
    euler_gamma = 0.5772156649015329
    return 2.0 * (math.log(n - 1.0) + euler_gamma) - (2.0 * (n - 1.0) / n)


def serialize_isolation_forest(model: Any) -> Dict[str, Any]:
    """
    Serialize a fitted `sklearn.ensemble.IsolationForest` into compact JSON-safe arrays.

    Each exported tree stores:
    - `featureIndices`: int[] (-2 for leaves)
    - `thresholds`: float[]
    - `leftChildren`: int[] (-1 for leaves)
    - `rightChildren`: int[] (-1 for leaves)
    - `nNodeSamples`: int[]
    - `subsetFeatures`: int[] mapping local tree feature index -> global scaled feature index
    """
    max_samples = int(model.max_samples_)
    trees: List[Dict[str, Any]] = []

    for est, feat_idx in zip(model.estimators_, model.estimators_features_):
        t = est.tree_
        trees.append(
            {
                "subsetFeatures": [int(i) for i in feat_idx],
                "featureIndices": [int(f) for f in t.feature.tolist()],
                "thresholds": [round(float(v), 8) for v in t.threshold.tolist()],
                "leftChildren": [int(i) for i in t.children_left.tolist()],
                "rightChildren": [int(i) for i in t.children_right.tolist()],
                "nNodeSamples": [int(n) for n in t.n_node_samples.tolist()],
            }
        )

    return {
        "algorithm": "IsolationForest",
        "nEstimators": len(trees),
        "maxSamples": max_samples,
        "cFactor": average_path_length_c(max_samples),
        "offset": float(model.offset_),
        "scoreConvention": (
            "rawScore in (0, 1] where higher = more anomalous; "
            "decisionFunction = -rawScore - offset (matches sklearn, < 0 = anomalous)."
        ),
        "trees": trees,
    }


def score_single_row_from_serialized_forest(
    forest: Dict[str, Any],
    scaled_row: Sequence[float],
) -> Dict[str, float]:
    """
    Evaluate a single scaled feature vector against a serialized JSON IsolationForest.
    Exact mirror of the future TypeScript inference function.
    """
    trees = forest["trees"]
    c_max = float(forest["cFactor"])
    offset = float(forest["offset"])

    if not trees or c_max <= 0.0:
        return {"rawScore": 0.5, "decisionFunction": 0.0, "avgPathLength": 0.0}

    total_depth = 0.0
    for tree in trees:
        subset = tree["subsetFeatures"]
        feat_indices = tree["featureIndices"]
        thresholds = tree["thresholds"]
        left_children = tree["leftChildren"]
        right_children = tree["rightChildren"]
        n_samples = tree["nNodeSamples"]

        node = 0
        depth = 0
        while left_children[node] != right_children[node]:
            local_feat = feat_indices[node]
            global_feat = subset[local_feat]
            if scaled_row[global_feat] <= thresholds[node]:
                node = left_children[node]
            else:
                node = right_children[node]
            depth += 1

        total_depth += depth + average_path_length_c(n_samples[node])

    avg_path = total_depth / len(trees)
    raw_score = math.pow(2.0, -avg_path / c_max)
    decision_fn = -raw_score - offset
    return {
        "rawScore": raw_score,
        "decisionFunction": decision_fn,
        "avgPathLength": avg_path,
    }


def compute_robust_scale_params(matrix: Sequence[Sequence[float]], feature_names: List[str]) -> Dict[str, Any]:
    """Compute leak-free scaler parameters on a training matrix (list of rows)."""
    import numpy as np

    arr = np.asarray(matrix, dtype=float)
    medians = np.median(arr, axis=0)
    q25 = np.percentile(arr, 25, axis=0)
    q75 = np.percentile(arr, 75, axis=0)
    iqr = q75 - q25
    stds = np.std(arr, axis=0)
    means = np.mean(arr, axis=0)
    # Guard constant features from division-by-zero
    safe_scale = np.where(iqr > 1e-6, iqr, np.where(stds > 1e-6, stds, 1.0))
    clip_low = np.percentile(arr, 1, axis=0)
    clip_high = np.percentile(arr, 99, axis=0)

    return {
        "method": "RobustScaler(median, IQR) with std fallback and [p01, p99] clip",
        "featureNames": list(feature_names),
        "medians": [round(float(v), 6) for v in medians],
        "iqrs": [round(float(v), 6) for v in safe_scale],
        "means": [round(float(v), 6) for v in means],
        "stds": [round(float(v), 6) for v in np.where(stds > 1e-6, stds, 1.0)],
        "clipLow": [round(float(v), 6) for v in clip_low],
        "clipHigh": [round(float(v), 6) for v in clip_high],
    }


def apply_robust_scale(arr: Any, scaler: Dict[str, Any]) -> Any:
    """Apply saved JSON scaler parameters identically in Python and TypeScript."""
    import numpy as np

    x = np.asarray(arr, dtype=float)
    clip_low = np.asarray(scaler["clipLow"], dtype=float)
    clip_high = np.asarray(scaler["clipHigh"], dtype=float)
    medians = np.asarray(scaler["medians"], dtype=float)
    scales = np.asarray(scaler["iqrs"], dtype=float)
    clipped = np.clip(x, clip_low, clip_high)
    return (clipped - medians) / scales
