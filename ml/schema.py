"""
FitWeb target schema, physiological bounds, and compatible ML feature variants.

Mirrors FitWeb's `AnalyticsDayRecord` (`src/utils/analyticsEngine.ts`) and
Google Health API v4 sync semantics (`server/googleHealthSync.ts`).

Strict semantic rules enforced here:
- `hrv_rmssd_ms` is strictly overnight/daily RMSSD in milliseconds (never SDNN, entropy, or LF/HF).
- `rhr_bpm` is strictly daily resting heart rate in BPM (never daily average heart rate).
- `active_energy_kcal` is active-only energy expenditure (never BMR + active total).
- `total_energy_kcal` is total daily energy expenditure (BMR + active), kept strictly separate.
- `workout_calories_kcal` is the sum of logged exercise session calories, kept separate from
  both `active_energy_kcal` and `total_energy_kcal`.
- `active_minutes` is moderate + vigorous activity minutes/day (MVPA); `light_active_minutes`
  is stored separately and never silently summed into `active_minutes`.
- Sleep metrics and stage durations are strictly in minutes (efficiency in 0-100%).
- Missing measurements remain NaN/None and are never substituted or fabricated.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Dict, List, Tuple

PIPELINE_SCHEMA_VERSION = "1.0.0"
FITWEB_TARGET_CONTRACT = "AnalyticsDayRecord@v1"

# Canonical daily column list aligned to FitWeb's AnalyticsDayRecord
CANONICAL_FEATURE_COLUMNS: List[str] = [
    "hrv_rmssd_ms",
    "rhr_bpm",
    "sleep_actual_min",
    "sleep_efficiency_pct",
    "sleep_deep_min",
    "sleep_rem_min",
    "sleep_light_min",
    "sleep_awake_min",
    "steps",
    "active_minutes",
    "light_active_minutes",
    "active_energy_kcal",
    "total_energy_kcal",
    "workout_count",
    "workout_duration_min",
    "workout_calories_kcal",
    "weight_kg",
    "body_fat_pct",
]

# Units exported in model metadata for future TypeScript inference
FEATURE_UNITS: Dict[str, str] = {
    "hrv_rmssd_ms": "ms",
    "rhr_bpm": "bpm",
    "sleep_actual_min": "min",
    "sleep_efficiency_pct": "pct",
    "sleep_deep_min": "min",
    "sleep_rem_min": "min",
    "sleep_light_min": "min",
    "sleep_awake_min": "min",
    "steps": "steps/day",
    "active_minutes": "min/day",
    "light_active_minutes": "min/day",
    "active_energy_kcal": "kcal/day",
    "total_energy_kcal": "kcal/day",
    "workout_count": "sessions/day",
    "workout_duration_min": "min/day",
    "workout_calories_kcal": "kcal/day",
    "weight_kg": "kg",
    "body_fat_pct": "pct",
}

FEATURE_DESCRIPTIONS: Dict[str, str] = {
    "hrv_rmssd_ms": "Daily/overnight HRV measured strictly as RMSSD (milliseconds).",
    "rhr_bpm": "Daily resting heart rate (BPM), distinct from 24h average heart rate.",
    "sleep_actual_min": "Total minutes asleep (excluding awake epochs).",
    "sleep_efficiency_pct": "Actual sleep duration divided by time in bed (0-100%).",
    "sleep_deep_min": "Deep (N3/slow-wave) sleep duration (minutes).",
    "sleep_rem_min": "REM sleep duration (minutes).",
    "sleep_light_min": "Light (N1/N2) sleep duration (minutes).",
    "sleep_awake_min": "Awake duration during sleep period (minutes).",
    "steps": "Total daily step count.",
    "active_minutes": "Moderate + vigorous active minutes per day (excluding light movement).",
    "light_active_minutes": "Light-intensity active minutes per day (tracked separately).",
    "active_energy_kcal": "Active-only daily energy expenditure (excluding BMR). Null if unavailable.",
    "total_energy_kcal": "Total daily energy expenditure (BMR + active kcal).",
    "workout_count": "Number of logged workout sessions on that date.",
    "workout_duration_min": "Sum of logged workout durations (minutes/day).",
    "workout_calories_kcal": "Sum of logged workout calories (kept separate from daily totals).",
    "weight_kg": "Body weight (kilograms).",
    "body_fat_pct": "Body fat percentage (2-70%).",
}

# Physiological validity bounds aligned with FitWeb firestore.rules & validation.ts
PHYSIOLOGICAL_BOUNDS: Dict[str, Tuple[float, float]] = {
    "hrv_rmssd_ms": (5.0, 300.0),
    "rhr_bpm": (25.0, 160.0),
    "sleep_actual_min": (30.0, 1440.0),
    "sleep_efficiency_pct": (10.0, 100.0),
    "sleep_deep_min": (0.0, 600.0),
    "sleep_rem_min": (0.0, 600.0),
    "sleep_light_min": (0.0, 900.0),
    "sleep_awake_min": (0.0, 480.0),
    "steps": (0.0, 150000.0),
    "active_minutes": (0.0, 1440.0),
    "light_active_minutes": (0.0, 1440.0),
    "active_energy_kcal": (0.0, 12000.0),
    "total_energy_kcal": (500.0, 15000.0),
    "workout_count": (0.0, 20.0),
    "workout_duration_min": (0.0, 1440.0),
    "workout_calories_kcal": (0.0, 10000.0),
    "weight_kg": (20.0, 350.0),
    "body_fat_pct": (2.0, 70.0),
}

# FitWeb workout categories (`firestore.rules` isValidWorkoutRecord)
FITWEB_WORKOUT_CATEGORIES: List[str] = [
    "Running",
    "Cycling",
    "Strength",
    "HIIT",
    "Mobility",
    "Rowing",
    "Other",
]

# Evaluation-only subjective/outcome sidecar columns (NEVER used as ML training inputs!)
EVAL_ONLY_COLUMNS: List[str] = [
    "eval_stress_score",
    "eval_mood",
    "eval_fatigue",
    "eval_readiness",
    "eval_soreness",
    "eval_sleep_quality",
    "eval_srpe_load",
    "eval_has_injury",
]


@dataclass(frozen=True)
class FeatureVariantSpec:
    name: str
    description: str
    features: Tuple[str, ...]
    required_datasets: Tuple[str, ...]
    cross_dataset_eval_dataset: str | None
    min_train_rows: int = 100
    min_participants: int = 5
    notes: str = ""


# Modular model variants allowing FitWeb inference to gracefully select the richest
# trained model matching the wearable measurements actually available for a user.
FEATURE_VARIANTS: List[FeatureVariantSpec] = [
    FeatureVariantSpec(
        name="core_activity_sleep",
        description="Core daily movement and sleep duration/efficiency (no HRV or stages required).",
        features=("steps", "active_minutes", "sleep_actual_min", "sleep_efficiency_pct"),
        required_datasets=("lifesnaps",),
        cross_dataset_eval_dataset="pmdata",
        notes="Maximizes compatibility across entry-level trackers and supports direct LifeSnaps -> PMData validation.",
    ),
    FeatureVariantSpec(
        name="activity_sleep_stages",
        description="Daily movement paired with sleep duration, efficiency, and exact Fitbit sleep stage minutes (deep, REM, light, awake).",
        features=(
            "steps",
            "active_minutes",
            "sleep_actual_min",
            "sleep_efficiency_pct",
            "sleep_deep_min",
            "sleep_rem_min",
            "sleep_light_min",
            "sleep_awake_min",
        ),
        required_datasets=("pmdata",),
        cross_dataset_eval_dataset=None,
        min_train_rows=80,
        min_participants=4,
        notes=(
            "Trained on PMData Fitbit Versa 2 exact `levels.summary.{deep,rem,light,wake}.minutes` "
            "(classic non-stage nights excluded). LifeSnaps daily CSV provides only 30d-average ratios "
            "for deep/rem/light rather than minutes, so LifeSnaps is intentionally excluded here."
        ),
    ),
    FeatureVariantSpec(
        name="cardio_activity_sleep",
        description="Resting heart rate paired with daily activity and sleep metrics (for devices without HRV).",
        features=(
            "rhr_bpm",
            "steps",
            "active_minutes",
            "sleep_actual_min",
            "sleep_efficiency_pct",
        ),
        required_datasets=("lifesnaps",),
        cross_dataset_eval_dataset="pmdata",
        notes="Uses strictly resting HR (BPM), never daily average heart rate.",
    ),
    FeatureVariantSpec(
        name="energy_activity_sleep",
        description="Total daily energy expenditure (TDEE = BMR + active) paired with steps, MVPA, and sleep.",
        features=(
            "steps",
            "active_minutes",
            "total_energy_kcal",
            "sleep_actual_min",
            "sleep_efficiency_pct",
        ),
        required_datasets=("lifesnaps",),
        cross_dataset_eval_dataset="pmdata",
        notes="Uses total_energy_kcal strictly as TDEE; never mapped to or mixed with active_energy_kcal.",
    ),
    FeatureVariantSpec(
        name="full_biometric_hrv",
        description="Full wearable autonomic profile from LifeSnaps: HRV (RMSSD), RHR, steps, active minutes, sleep duration, efficiency, and awake time.",
        features=(
            "hrv_rmssd_ms",
            "rhr_bpm",
            "steps",
            "active_minutes",
            "sleep_actual_min",
            "sleep_efficiency_pct",
            "sleep_awake_min",
        ),
        required_datasets=("lifesnaps",),
        cross_dataset_eval_dataset=None,
        notes=(
            "PMData (Fitbit Versa 2 export) lacks RMSSD HRV and is excluded from cross-dataset "
            "evaluation for this variant. Deep/REM/light stage minutes are omitted because LifeSnaps "
            "daily CSV stores only relative 30d-average ratios (median ~0.99, max ~6.64)."
        ),
    ),
]


# Dataset metadata & verified license attributions
DATASET_REGISTRY: Dict[str, Dict[str, str]] = {
    "lifesnaps": {
        "name": "LifeSnaps: a 4-month multi-modal dataset capturing unobtrusive snapshots of our lives in the wild",
        "authors": "Yfantidou, S., Constantinides, M., Spathis, D., Vakali, A., Quercia, D., & Kawsar, F. (2022)",
        "publication": "Scientific Data (Nature Portfolio), 2022",
        "repository": "Zenodo record 7229547 (https://doi.org/10.5281/zenodo.7229547)",
        "license": "CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/)",
        "role": "primary_training_and_holdout_eval",
        "device": "Fitbit Sense",
        "expected_archive": "rais_anonymized.zip",
        "expected_md5": "726afe263ab4b900a721eac19b2ca13a",
    },
    "pmdata": {
        "name": "PMData: A Sports Logging Dataset",
        "authors": "Thambawita, V., Hicks, S. A., Borgli, H., Stensland, H. K., Jha, D., Svensen, M. K., et al. (2020)",
        "publication": "ACM MMSys 2020 / SimulaMet",
        "repository": "OSF node vx4bk (https://osf.io/vx4bk/) & https://datasets.simula.no/pmdata/",
        "license": "CC BY-NC 4.0 (verified from official OSF license.txt: https://creativecommons.org/licenses/by-nc/4.0/legalcode)",
        "role": "secondary_independent_cross_dataset_validation",
        "device": "Fitbit Versa 2 + PMSys + Google Forms",
    },
}


# Explicit documentation of incompatible features intentionally excluded from training
EXCLUDED_INCOMPATIBLE_FEATURES: List[Dict[str, str]] = [
    {
        "source_dataset": "lifesnaps",
        "source_field": "bpm / mean_hr",
        "reason": "Daily/window average heart rate is NOT interchangeable with FitWeb rhr_bpm (resting HR).",
    },
    {
        "source_dataset": "lifesnaps",
        "source_field": "calories",
        "reason": "Fitbit daily `calories` represents BMR + active (TDEE). Mapped strictly to total_energy_kcal, never active_energy_kcal.",
    },
    {
        "source_dataset": "lifesnaps",
        "source_field": "lightly_active_minutes",
        "reason": "Stored separately as light_active_minutes; not merged into moderate+vigorous active_minutes.",
    },
    {
        "source_dataset": "lifesnaps",
        "source_field": "sleep_deep_ratio / sleep_rem_ratio / sleep_light_ratio / sleep_wake_ratio",
        "reason": "Verified empirically in daily_fitbit_sema_df_unprocessed.csv as relative ratios vs 30-day average (median ~0.99, max 3.03-6.64), NOT minute durations or 0-1 proportions. Excluded from stage-minute columns.",
    },
    {
        "source_dataset": "lifesnaps",
        "source_field": "sdrr / entropy / non_rmssd_hrv",
        "reason": "Non-RMSSD HRV metrics are mathematically incompatible with RMSSD (ms).",
    },
    {
        "source_dataset": "pmdata",
        "source_field": "heart_rate.json",
        "reason": "Continuous BPM stream average is NOT resting heart rate; excluded from rhr_bpm mapping.",
    },
    {
        "source_dataset": "pmdata",
        "source_field": "hrv (absent)",
        "reason": "PMData Fitbit Versa 2 export omits overnight RMSSD HRV. Left strictly null/excluded.",
    },
    {
        "source_dataset": "pmdata",
        "source_field": "calories.json",
        "reason": "Minute-level Fitbit calories include BMR + active expenditure. Aggregated strictly to total_energy_kcal, never active_energy_kcal.",
    },
    {
        "source_dataset": "pmdata",
        "source_field": "exercise.json calories",
        "reason": "Workout session calories are stored in workout_calories_kcal and never substituted for daily active_energy_kcal.",
    },
    {
        "source_dataset": "both",
        "source_field": "EMA / PMSys wellness / injury questionnaires",
        "reason": "Subjective self-report fields are retained strictly as evaluation-only sidecar labels, never as unsupervised sensor inputs.",
    },
]


def map_workout_category(raw_activity_name: str | None) -> str:
    """Map Fitbit/PMData exercise activity names into FitWeb's 7 workout categories."""
    if not raw_activity_name:
        return "Other"
    name = str(raw_activity_name).strip().lower()
    if any(k in name for k in ("run", "jog", "treadmill", "sprint")):
        return "Running"
    if any(k in name for k in ("cycl", "bike", "biking", "spin")):
        return "Cycling"
    if any(k in name for k in ("strength", "weight", "lift", "resistance", "bodyweight", "gym")):
        return "Strength"
    if any(k in name for k in ("hiit", "interval", "circuit", "tabata", "crossfit", "bootcamp")):
        return "HIIT"
    if any(k in name for k in ("yoga", "pilates", "stretch", "mobility", "flexibility")):
        return "Mobility"
    if any(k in name for k in ("row", "erg")):
        return "Rowing"
    return "Other"


def get_variant_by_name(name: str) -> FeatureVariantSpec:
    for v in FEATURE_VARIANTS:
        if v.name == name:
            return v
    available = ", ".join(v.name for v in FEATURE_VARIANTS)
    raise ValueError(f"Unknown feature variant '{name}'. Available: {available}")
