#!/usr/bin/env python3
"""
Stdlib-only unit tests for FitWeb Phase 1 ML schema rules, feature variants,
and exported Isolation Forest scoring math.

Runnable even without numpy/pandas/scikit-learn installed:
    python3 -m unittest ml/test_pipeline_unit.py
"""

from __future__ import annotations

import math
import sys
import unittest
from pathlib import Path

ML_DIR = Path(__file__).resolve().parent
if str(ML_DIR) not in sys.path:
    sys.path.insert(0, str(ML_DIR))

import model_math  # noqa: E402
import schema  # noqa: E402


class TestFitWebMlSchema(unittest.TestCase):
    def test_feature_variants_reference_canonical_columns_and_units(self) -> None:
        canonical = set(schema.CANONICAL_FEATURE_COLUMNS)
        for variant in schema.FEATURE_VARIANTS:
            self.assertGreaterEqual(len(variant.features), 2)
            for feat in variant.features:
                self.assertIn(feat, canonical, f"{variant.name} references unknown feature {feat}")
                self.assertIn(feat, schema.FEATURE_UNITS)
                self.assertIn(feat, schema.PHYSIOLOGICAL_BOUNDS)
                # Ensure active_energy_kcal is never silently swapped with total_energy_kcal
                self.assertNotEqual(feat, "active_energy_kcal")

    def test_full_biometric_variant_disables_pmdata_cross_eval(self) -> None:
        v = schema.get_variant_by_name("full_biometric_hrv")
        self.assertIn("hrv_rmssd_ms", v.features)
        self.assertIsNone(v.cross_dataset_eval_dataset)

    def test_energy_variant_uses_tdee_not_active_calories(self) -> None:
        v = schema.get_variant_by_name("energy_activity_sleep")
        self.assertIn("total_energy_kcal", v.features)
        self.assertNotIn("active_energy_kcal", v.features)

    def test_eval_only_columns_excluded_from_variants(self) -> None:
        eval_cols = set(schema.EVAL_ONLY_COLUMNS)
        for variant in schema.FEATURE_VARIANTS:
            self.assertTrue(eval_cols.isdisjoint(set(variant.features)))

    def test_workout_category_mapping_matches_fitweb_enum(self) -> None:
        allowed = set(schema.FITWEB_WORKOUT_CATEGORIES)
        cases = {
            "Morning Run": "Running",
            "Indoor Cycling": "Cycling",
            "Weight Training": "Strength",
            "HIIT Bootcamp": "HIIT",
            "Yoga Flow": "Mobility",
            "Rowing Erg": "Rowing",
            "Tennis": "Other",
            None: "Other",
        }
        for raw, expected in cases.items():
            mapped = schema.map_workout_category(raw)
            self.assertEqual(mapped, expected)
            self.assertIn(mapped, allowed)

    def test_verified_dataset_licenses_recorded(self) -> None:
        self.assertIn("CC BY 4.0", schema.DATASET_REGISTRY["lifesnaps"]["license"])
        self.assertIn("CC BY-NC 4.0", schema.DATASET_REGISTRY["pmdata"]["license"])


class TestPurePythonIsolationForestMath(unittest.TestCase):
    def test_average_path_length_c_known_values(self) -> None:
        self.assertEqual(model_math.average_path_length_c(1), 0.0)
        self.assertEqual(model_math.average_path_length_c(2), 1.0)
        c256 = model_math.average_path_length_c(256)
        self.assertGreater(c256, 10.0)
        self.assertLess(c256, 11.0)

    def test_serialized_tree_walker_monotonic_anomaly_score(self) -> None:
        # Simple 2-level synthetic tree isolating feature 0 <= -2.0 immediately at depth 1
        synthetic_forest = {
            "algorithm": "IsolationForest",
            "nEstimators": 1,
            "maxSamples": 100,
            "cFactor": model_math.average_path_length_c(100),
            "offset": -0.5,
            "trees": [
                {
                    "subsetFeatures": [0, 1],
                    "featureIndices": [0, -2, 1, -2, -2],
                    "thresholds": [-2.0, -2.0, 0.5, -2.0, -2.0],
                    "leftChildren": [1, -1, 3, -1, -1],
                    "rightChildren": [2, -1, 4, -1, -1],
                    "nNodeSamples": [100, 1, 99, 50, 49],
                }
            ],
        }
        anomalous = model_math.score_single_row_from_serialized_forest(synthetic_forest, [-3.0, 0.0])
        normal = model_math.score_single_row_from_serialized_forest(synthetic_forest, [0.2, 0.1])

        self.assertGreater(anomalous["rawScore"], normal["rawScore"])
        self.assertLess(anomalous["decisionFunction"], normal["decisionFunction"])
        self.assertTrue(0.0 < anomalous["rawScore"] <= 1.0)
        self.assertTrue(0.0 < normal["rawScore"] <= 1.0)
        self.assertTrue(math.isclose(anomalous["decisionFunction"], -anomalous["rawScore"] - (-0.5), abs_tol=1e-12))


if __name__ == "__main__":
    unittest.main()
