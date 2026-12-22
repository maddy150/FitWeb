#!/usr/bin/env python3
"""
FitWeb Phase 1 — Strict Dataset-to-FitWeb Preprocessing & Harmonization Pipeline.

Maps official LifeSnaps (Fitbit Sense daily CSV) and PMData (Fitbit Versa 2 JSON/CSV +
PMSys + GoogleDocs) into FitWeb's `AnalyticsDayRecord` canonical daily schema.

Enforces:
- Strict unit normalization (ms -> min, % vs ratios, kcal, bpm, kg).
- Zero silent substitution (never mixes avg HR into RHR, never mixes TDEE into active
  energy, never maps workout calories into daily active energy, never mixes non-RMSSD HRV
  into hrv_rmssd_ms).
- Physiological range clamping/rejection aligned with `firestore.rules`.
- Strict participant-level train/test splitting (zero participant overlap leakage).
- Subjective EMA/PMSys fields isolated as `eval_*` sidecar labels ONLY.
"""

from __future__ import annotations

import argparse
import json
import math
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import numpy as np
import pandas as pd
from sklearn.model_selection import GroupShuffleSplit

from schema import (
    CANONICAL_FEATURE_COLUMNS,
    EVAL_ONLY_COLUMNS,
    EXCLUDED_INCOMPATIBLE_FEATURES,
    FEATURE_UNITS,
    FEATURE_VARIANTS,
    PHYSIOLOGICAL_BOUNDS,
    PIPELINE_SCHEMA_VERSION,
    map_workout_category,
)

DEFAULT_RAW_DIR = Path(__file__).resolve().parent / "data" / "raw"
DEFAULT_PROCESSED_DIR = Path(__file__).resolve().parent / "data" / "processed"
DEFAULT_ARTIFACTS_DIR = Path(__file__).resolve().parent / "artifacts"

DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def _safe_float(val: Any) -> float:
    if val is None or isinstance(val, bool):
        return float("nan")
    try:
        num = float(val)
        return num if math.isfinite(num) else float("nan")
    except (TypeError, ValueError):
        return float("nan")


def _parse_iso_date(raw: Any, dayfirst: bool = False) -> Optional[str]:
    if raw is None or (isinstance(raw, float) and math.isnan(raw)):
        return None
    s = str(raw).strip()
    if not s:
        return None
    if DATE_RE.match(s[:10]):
        return s[:10]
    formats = (
        (
            "%d/%m/%Y %H:%M:%S",
            "%d/%m/%y %H:%M:%S",
            "%d/%m/%Y",
            "%d/%m/%y",
            "%d.%m.%Y %H:%M:%S",
            "%d.%m.%Y",
            "%m/%d/%y %H:%M:%S",
            "%m/%d/%Y %H:%M:%S",
        )
        if dayfirst
        else (
            "%m/%d/%y %H:%M:%S",
            "%m/%d/%Y %H:%M:%S",
            "%m/%d/%y %H:%M",
            "%m/%d/%Y %H:%M",
            "%m/%d/%y",
            "%m/%d/%Y",
            "%d.%m.%Y %H:%M:%S",
            "%d.%m.%Y",
        )
    )
    for fmt in formats:
        try:
            return datetime.strptime(s, fmt).strftime("%Y-%m-%d")
        except ValueError:
            continue
    try:
        parsed = pd.to_datetime(s, errors="coerce", dayfirst=dayfirst)
        if pd.notna(parsed):
            return parsed.strftime("%Y-%m-%d")
    except Exception:
        pass
    return None


def _find_first_col(df: pd.DataFrame, candidates: List[str]) -> Optional[str]:
    lower_map = {c.lower().strip(): c for c in df.columns}
    for cand in candidates:
        if cand.lower() in lower_map:
            return lower_map[cand.lower()]
    return None


def _apply_physiological_bounds(df: pd.DataFrame) -> Tuple[pd.DataFrame, Dict[str, int]]:
    out = df.copy()
    rejected: Dict[str, int] = {}
    for col, (low, high) in PHYSIOLOGICAL_BOUNDS.items():
        if col not in out.columns:
            out[col] = np.nan
            continue
        series = pd.to_numeric(out[col], errors="coerce")
        invalid_mask = series.notna() & ((series < low) | (series > high))
        count = int(invalid_mask.sum())
        if count > 0:
            rejected[col] = count
            series = series.mask(invalid_mask, np.nan)
        out[col] = series
    return out, rejected


def _ensure_canonical_columns(df: pd.DataFrame, dataset_name: str) -> pd.DataFrame:
    out = df.copy()
    out["dataset"] = dataset_name
    for col in CANONICAL_FEATURE_COLUMNS:
        if col not in out.columns:
            out[col] = np.nan
    for col in EVAL_ONLY_COLUMNS:
        if col not in out.columns:
            out[col] = np.nan
    if "workout_categories" not in out.columns:
        out["workout_categories"] = ""
    if "source_detail" not in out.columns:
        out["source_detail"] = dataset_name
    ordered = (
        ["dataset", "participant_id", "date", "source_detail"]
        + CANONICAL_FEATURE_COLUMNS
        + ["workout_categories"]
        + EVAL_ONLY_COLUMNS
    )
    return out[ordered]


# ---------------------------------------------------------------------------
# LifeSnaps Parser (Primary Dataset — Fitbit Sense)
# ---------------------------------------------------------------------------

def parse_lifesnaps_daily(csv_path: Path) -> Tuple[pd.DataFrame, Dict[str, Any]]:
    """
    Parse LifeSnaps `daily_fitbit_sema_df_unprocessed.csv` into FitWeb's canonical schema.

    Carefully handles LifeSnaps unit nuances:
    - `sleep_duration` is reported in milliseconds in raw Fitbit exports (detected when
      median > 1,440 and divided by 60,000 to yield minutes).
    - `sleep_deep_ratio`, `sleep_rem_ratio`, `sleep_light_ratio` are converted to minutes
      only when valid `sleep_actual_min` exists; if raw minute columns exist they are used directly.
    - `rmssd` is mapped strictly to `hrv_rmssd_ms` (never substituted with `bpm` or `entropy`).
    - `resting_hr` is mapped strictly to `rhr_bpm` (never substituted with `bpm`).
    - `calories` is Fitbit TDEE (BMR + active) and mapped strictly to `total_energy_kcal`,
      leaving `active_energy_kcal` as NaN.
    - `moderately_active_minutes + very_active_minutes` -> `active_minutes`;
      `lightly_active_minutes` is preserved separately as `light_active_minutes`.
    """
    raw = pd.read_csv(csv_path, low_memory=False)
    notes: List[str] = []

    pid_col = _find_first_col(raw, ["id", "user_id", "participant_id", "pid"])
    date_col = _find_first_col(raw, ["date", "day", "datetime"])
    if not pid_col or not date_col:
        raise ValueError(
            f"LifeSnaps CSV missing participant/date columns. Found columns: {list(raw.columns[:25])}"
        )

    out = pd.DataFrame()
    out["participant_id"] = "ls_" + raw[pid_col].astype(str).str.strip()
    out["date"] = raw[date_col].apply(_parse_iso_date)
    out = out[out["date"].notna()].copy()
    raw = raw.loc[out.index].copy()

    # HRV: strictly RMSSD (ms)
    rmssd_col = _find_first_col(raw, ["rmssd", "sleep_rmssd", "daily_rmssd"])
    if rmssd_col:
        out["hrv_rmssd_ms"] = pd.to_numeric(raw[rmssd_col], errors="coerce")
        notes.append(f"Mapped `{rmssd_col}` -> `hrv_rmssd_ms` (RMSSD ms).")
    else:
        out["hrv_rmssd_ms"] = np.nan
        notes.append("No RMSSD column found in LifeSnaps CSV; `hrv_rmssd_ms` left NaN.")

    # RHR: strictly resting heart rate (BPM), NEVER `bpm` (average HR)
    rhr_col = _find_first_col(raw, ["resting_hr", "resting_heart_rate", "rhr"])
    if rhr_col:
        out["rhr_bpm"] = pd.to_numeric(raw[rhr_col], errors="coerce")
        notes.append(f"Mapped `{rhr_col}` -> `rhr_bpm` (excluded average HR columns like `bpm`).")
    else:
        out["rhr_bpm"] = np.nan
        notes.append("No resting_hr column found; `rhr_bpm` left NaN.")

    # Sleep actual duration (detect ms vs min cleanly)
    sleep_dur_col = _find_first_col(raw, ["minutesAsleep", "sleep_minutes_asleep", "sleep_duration"])
    sleep_min = pd.Series(np.nan, index=raw.index, dtype=float)
    if sleep_dur_col:
        s_raw = pd.to_numeric(raw[sleep_dur_col], errors="coerce")
        med = float(s_raw.dropna().median()) if s_raw.notna().any() else 0.0
        if med > 1440.0:
            sleep_min = s_raw / 60_000.0
            notes.append(f"Converted `{sleep_dur_col}` from ms to min (median raw={med:.0f}).")
        else:
            sleep_min = s_raw
            notes.append(f"Mapped `{sleep_dur_col}` directly as minutes (median={med:.1f}).")
    out["sleep_actual_min"] = sleep_min

    # Sleep efficiency (0-100%)
    eff_col = _find_first_col(raw, ["sleep_efficiency", "efficiency"])
    if eff_col:
        eff_raw = pd.to_numeric(raw[eff_col], errors="coerce")
        # If stored as 0-1 fraction rather than 0-100%
        if eff_raw.notna().any() and float(eff_raw.dropna().quantile(0.95)) <= 1.2:
            eff_raw = eff_raw * 100.0
            notes.append(f"Converted `{eff_col}` from fraction (0-1) to pct (0-100).")
        out["sleep_efficiency_pct"] = eff_raw
    else:
        out["sleep_efficiency_pct"] = np.nan

    # Sleep stages: LifeSnaps daily CSV stores relative 30d-average ratios (`minutes/30d_avg`,
    # empirically median ~0.99, max 3.03-6.64) — NOT minute durations or 0-1 proportions.
    # Leave deep/rem/light strictly NaN unless explicit minute columns exist.
    for candidates, target in (
        (["sleep_deep_minutes", "deep_minutes", "minutes_deep"], "sleep_deep_min"),
        (["sleep_rem_minutes", "rem_minutes", "minutes_rem"], "sleep_rem_min"),
        (["sleep_light_minutes", "light_minutes", "minutes_light"], "sleep_light_min"),
    ):
        m_col = _find_first_col(raw, candidates)
        if m_col:
            out[target] = pd.to_numeric(raw[m_col], errors="coerce")
            notes.append(f"Mapped `{m_col}` -> `{target}` (minutes).")
        else:
            out[target] = np.nan
            notes.append(f"No minute-unit column for `{target}` in LifeSnaps daily CSV (ratios excluded); left NaN.")

    # Awake minutes: exact `minutesAwake` column in LifeSnaps daily CSV
    awake_col = _find_first_col(raw, ["minutesAwake", "sleep_awake_minutes", "awake_minutes", "minutes_awake"])
    if awake_col:
        out["sleep_awake_min"] = pd.to_numeric(raw[awake_col], errors="coerce")
        notes.append(f"Mapped `{awake_col}` -> `sleep_awake_min` (minutes).")
    else:
        out["sleep_awake_min"] = np.nan
        notes.append("No minute-unit `sleep_awake_min` column found; left NaN.")

    # Steps
    steps_col = _find_first_col(raw, ["steps", "step_count"])
    out["steps"] = pd.to_numeric(raw[steps_col], errors="coerce") if steps_col else np.nan

    # Activity minutes: keep MVPA (`moderately + very`) strictly separate from `lightly_active_minutes`
    mod_col = _find_first_col(raw, ["moderately_active_minutes", "fairly_active_minutes"])
    vig_col = _find_first_col(raw, ["very_active_minutes"])
    light_col = _find_first_col(raw, ["lightly_active_minutes"])
    if mod_col or vig_col:
        mod_s = pd.to_numeric(raw[mod_col], errors="coerce") if mod_col else pd.Series(np.nan, index=raw.index)
        vig_s = pd.to_numeric(raw[vig_col], errors="coerce") if vig_col else pd.Series(np.nan, index=raw.index)
        both_missing = mod_s.isna() & vig_s.isna()
        mvpa = mod_s.fillna(0.0) + vig_s.fillna(0.0)
        out["active_minutes"] = mvpa.mask(both_missing, np.nan)
        notes.append(
            f"Computed `active_minutes` = ({mod_col or '0'}) + ({vig_col or '0'}) (MVPA only)."
        )
    else:
        out["active_minutes"] = np.nan
    out["light_active_minutes"] = (
        pd.to_numeric(raw[light_col], errors="coerce") if light_col else np.nan
    )

    # Energy: Fitbit `calories` is BMR + active (TDEE), NEVER active-only!
    cal_col = _find_first_col(raw, ["calories", "total_calories"])
    out["active_energy_kcal"] = np.nan
    out["total_energy_kcal"] = pd.to_numeric(raw[cal_col], errors="coerce") if cal_col else np.nan
    if cal_col:
        notes.append(f"Mapped `{cal_col}` -> `total_energy_kcal` (TDEE); `active_energy_kcal` kept NaN.")

    # Workouts (LifeSnaps daily CSV does not include Fitbit session-level exercise totals reliably)
    out["workout_count"] = np.nan
    out["workout_duration_min"] = np.nan
    out["workout_calories_kcal"] = np.nan
    out["workout_categories"] = ""

    # Body measurements: strictly only if real weight/body_fat columns exist (NOT BMI!)
    weight_col = _find_first_col(raw, ["weight_kg", "weight"])
    bf_col = _find_first_col(raw, ["body_fat_pct", "body_fat", "fat"])
    out["weight_kg"] = pd.to_numeric(raw[weight_col], errors="coerce") if weight_col else np.nan
    out["body_fat_pct"] = pd.to_numeric(raw[bf_col], errors="coerce") if bf_col else np.nan
    out["source_detail"] = "lifesnaps_fitbit_sense"

    # Evaluation-only sidecar labels (NEVER fed into unsupervised ML models!)
    # Note: Fitbit `stress_score` is 1-100 where HIGHER = better stress management (0 = sentinel missing).
    stress_col = _find_first_col(raw, ["stress_score", "daily_stress"])
    if stress_col:
        st_raw = pd.to_numeric(raw[stress_col], errors="coerce")
        out["eval_stress_score"] = st_raw.where(st_raw > 0, np.nan)
    else:
        out["eval_stress_score"] = np.nan
    tired_col = _find_first_col(raw, ["TIRED"])
    out["eval_fatigue"] = pd.to_numeric(raw[tired_col], errors="coerce") if tired_col else np.nan
    happy_col = _find_first_col(raw, ["HAPPY", "mood", "valence"])
    out["eval_mood"] = pd.to_numeric(raw[happy_col], errors="coerce") if happy_col else np.nan
    for col in ("eval_readiness", "eval_soreness", "eval_sleep_quality", "eval_srpe_load", "eval_has_injury"):
        out[col] = np.nan

    # Deduplicate (participant_id, date) by averaging numeric columns / keeping last non-null
    rows_before = len(out)
    numeric_cols = [c for c in CANONICAL_FEATURE_COLUMNS + EVAL_ONLY_COLUMNS if c in out.columns]
    agg_spec: Dict[str, Any] = {c: "mean" for c in numeric_cols}
    agg_spec["source_detail"] = "first"
    agg_spec["workout_categories"] = "first"
    out = out.groupby(["participant_id", "date"], as_index=False).agg(agg_spec)
    dedup_removed = rows_before - len(out)

    # Physiological bounds enforcement
    out, rejected_counts = _apply_physiological_bounds(out)
    out = _ensure_canonical_columns(out, "lifesnaps")

    report = {
        "dataset": "lifesnaps",
        "source_csv": str(csv_path),
        "raw_columns": list(raw.columns),
        "rows_before_dedup": rows_before,
        "duplicates_aggregated": dedup_removed,
        "rows_final": len(out),
        "participants": int(out["participant_id"].nunique()),
        "date_min": str(out["date"].min()) if len(out) else None,
        "date_max": str(out["date"].max()) if len(out) else None,
        "mapping_notes": notes,
        "physiological_rejections": rejected_counts,
        "missingness_pct": {
            c: round(float(out[c].isna().mean() * 100.0), 2) for c in CANONICAL_FEATURE_COLUMNS
        },
    }
    return out, report


# ---------------------------------------------------------------------------
# PMData Parser (Secondary Dataset — Fitbit Versa 2 + PMSys)
# ---------------------------------------------------------------------------

def _sum_minute_json_by_date(path: Path) -> Dict[str, float]:
    if not path.exists():
        return {}
    try:
        items = json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return {}
    totals: Dict[str, float] = {}
    if not isinstance(items, list):
        return {}
    for entry in items:
        if not isinstance(entry, dict):
            continue
        d = _parse_iso_date(entry.get("dateTime"))
        val = _safe_float(entry.get("value"))
        if d and math.isfinite(val) and val >= 0:
            totals[d] = totals.get(d, 0.0) + val
    return totals


def _daily_rhr_json(path: Path) -> Dict[str, float]:
    if not path.exists():
        return {}
    try:
        items = json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return {}
    by_date: Dict[str, float] = {}
    if not isinstance(items, list):
        return {}
    for entry in items:
        if not isinstance(entry, dict):
            continue
        d = _parse_iso_date(entry.get("dateTime"))
        value_obj = entry.get("value")
        bpm = float("nan")
        if isinstance(value_obj, dict):
            bpm = _safe_float(value_obj.get("value"))
        else:
            bpm = _safe_float(value_obj)
        if d and math.isfinite(bpm) and 25.0 <= bpm <= 160.0:
            by_date[d] = bpm
    return by_date


def _parse_pmdata_sleep(path: Path) -> Dict[str, Dict[str, float]]:
    """
    Aggregate PMData `fitbit/sleep.json` keyed to wake date (`dateOfSleep` / `endTime`).
    Preserves sleep stages strictly on nights with Fitbit `levels.summary.{deep,rem,light,wake}`.
    Classic (non-stage) nights leave stage columns NaN rather than fabricating stage breakdowns.
    """
    if not path.exists():
        return {}
    try:
        items = json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return {}
    if not isinstance(items, list):
        return {}

    by_date: Dict[str, Dict[str, float]] = {}
    for entry in items:
        if not isinstance(entry, dict):
            continue
        d = _parse_iso_date(entry.get("dateOfSleep") or entry.get("endTime"))
        if not d:
            continue
        mins_asleep = _safe_float(entry.get("minutesAsleep"))
        time_in_bed = _safe_float(entry.get("timeInBed"))
        eff = _safe_float(entry.get("efficiency"))
        if not math.isfinite(mins_asleep) or mins_asleep <= 0:
            continue
        if not math.isfinite(eff) and math.isfinite(time_in_bed) and time_in_bed > 0:
            eff = min(100.0, max(0.0, (mins_asleep / time_in_bed) * 100.0))

        levels_summary = (entry.get("levels") or {}).get("summary") or {}
        has_stages = all(k in levels_summary for k in ("deep", "rem", "light", "wake"))
        deep_m = _safe_float((levels_summary.get("deep") or {}).get("minutes")) if has_stages else float("nan")
        rem_m = _safe_float((levels_summary.get("rem") or {}).get("minutes")) if has_stages else float("nan")
        light_m = _safe_float((levels_summary.get("light") or {}).get("minutes")) if has_stages else float("nan")
        awake_m = _safe_float((levels_summary.get("wake") or {}).get("minutes")) if has_stages else float("nan")

        prev = by_date.get(d)
        if prev is None:
            by_date[d] = {
                "sleep_actual_min": mins_asleep,
                "time_in_bed_min": time_in_bed if math.isfinite(time_in_bed) else mins_asleep,
                "sleep_efficiency_pct": eff,
                "sleep_deep_min": deep_m,
                "sleep_rem_min": rem_m,
                "sleep_light_min": light_m,
                "sleep_awake_min": awake_m,
            }
        else:
            combined_asleep = prev["sleep_actual_min"] + mins_asleep
            combined_bed = prev["time_in_bed_min"] + (time_in_bed if math.isfinite(time_in_bed) else mins_asleep)
            combined_eff = (combined_asleep / combined_bed * 100.0) if combined_bed > 0 else prev["sleep_efficiency_pct"]
            # Combine stages only when both sessions contain stage breakdowns
            both_staged = math.isfinite(prev["sleep_deep_min"]) and math.isfinite(deep_m)
            by_date[d] = {
                "sleep_actual_min": combined_asleep,
                "time_in_bed_min": combined_bed,
                "sleep_efficiency_pct": min(100.0, max(0.0, combined_eff)),
                "sleep_deep_min": (prev["sleep_deep_min"] + deep_m) if both_staged else (prev["sleep_deep_min"] if math.isfinite(prev["sleep_deep_min"]) else deep_m),
                "sleep_rem_min": (prev["sleep_rem_min"] + rem_m) if both_staged else (prev["sleep_rem_min"] if math.isfinite(prev["sleep_rem_min"]) else rem_m),
                "sleep_light_min": (prev["sleep_light_min"] + light_m) if both_staged else (prev["sleep_light_min"] if math.isfinite(prev["sleep_light_min"]) else light_m),
                "sleep_awake_min": (prev["sleep_awake_min"] + awake_m) if both_staged else (prev["sleep_awake_min"] if math.isfinite(prev["sleep_awake_min"]) else awake_m),
            }
    return by_date


def _parse_pmdata_exercises(path: Path) -> Dict[str, Dict[str, Any]]:
    """
    Parse PMData `fitbit/exercise.json`.
    Keeps workout calories strictly in `workout_calories_kcal` (never daily active_energy_kcal).
    """
    if not path.exists():
        return {}
    try:
        items = json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return {}
    if not isinstance(items, list):
        return {}
    by_date: Dict[str, Dict[str, Any]] = {}
    for entry in items:
        if not isinstance(entry, dict):
            continue
        d = _parse_iso_date(entry.get("startTime") or entry.get("originalStartTime"))
        if not d:
            continue
        dur_ms = _safe_float(entry.get("activeDuration") or entry.get("duration"))
        dur_min = (dur_ms / 60_000.0) if math.isfinite(dur_ms) and dur_ms > 0 else 0.0
        cal = _safe_float(entry.get("calories"))
        cat = map_workout_category(entry.get("activityName"))
        prev = by_date.setdefault(
            d,
            {"workout_count": 0.0, "workout_duration_min": 0.0, "workout_calories_kcal": 0.0, "categories": set()},
        )
        prev["workout_count"] += 1.0
        prev["workout_duration_min"] += dur_min
        if math.isfinite(cal) and cal >= 0:
            prev["workout_calories_kcal"] += cal
        prev["categories"].add(cat)
    return by_date


def _parse_pmdata_wellness_and_body(p_dir: Path) -> Dict[str, Dict[str, float]]:
    sidecar: Dict[str, Dict[str, float]] = {}

    wellness_path = p_dir / "pmsys" / "wellness.csv"
    if wellness_path.exists():
        try:
            wdf = pd.read_csv(wellness_path)
            dcol = _find_first_col(wdf, ["effective_time_frame", "date", "timestamp"])
            if dcol:
                for _, row in wdf.iterrows():
                    d = _parse_iso_date(row[dcol])
                    if not d:
                        continue
                    slot = sidecar.setdefault(d, {})
                    for src_c, dst_c in (
                        ("fatigue", "eval_fatigue"),
                        ("mood", "eval_mood"),
                        ("readiness", "eval_readiness"),
                        ("soreness", "eval_soreness"),
                        ("stress", "eval_stress_score"),
                        ("sleep_quality", "eval_sleep_quality"),
                    ):
                        actual_c = _find_first_col(wdf, [src_c])
                        if actual_c:
                            v = _safe_float(row[actual_c])
                            if math.isfinite(v):
                                slot[dst_c] = v
        except Exception:
            pass

    srpe_path = p_dir / "pmsys" / "srpe.csv"
    if srpe_path.exists():
        try:
            sdf = pd.read_csv(srpe_path)
            dcol = _find_first_col(sdf, ["end_date_time", "date", "timestamp"])
            dur_c = _find_first_col(sdf, ["duration"])
            rpe_c = _find_first_col(sdf, ["perceived_exertion", "rpe"])
            if dcol and dur_c and rpe_c:
                for _, row in sdf.iterrows():
                    d = _parse_iso_date(row[dcol])
                    dur = _safe_float(row[dur_c])
                    rpe = _safe_float(row[rpe_c])
                    if d and math.isfinite(dur) and math.isfinite(rpe):
                        slot = sidecar.setdefault(d, {})
                        slot["eval_srpe_load"] = slot.get("eval_srpe_load", 0.0) + (dur * rpe)
        except Exception:
            pass

    injury_path = p_dir / "pmsys" / "injury.csv"
    if injury_path.exists():
        try:
            idf = pd.read_csv(injury_path)
            dcol = _find_first_col(idf, ["effective_time_frame", "date", "timestamp"])
            if dcol:
                for _, row in idf.iterrows():
                    d = _parse_iso_date(row[dcol])
                    if d:
                        sidecar.setdefault(d, {})["eval_has_injury"] = 1.0
        except Exception:
            pass

    reporting_path = p_dir / "googledocs" / "reporting.csv"
    if reporting_path.exists():
        try:
            rdf = pd.read_csv(reporting_path)
            dcol = _find_first_col(rdf, ["date", "timestamp"])
            wcol = _find_first_col(rdf, ["weight", "weight_kg"])
            if dcol and wcol:
                for _, row in rdf.iterrows():
                    d = _parse_iso_date(row[dcol], dayfirst=True)
                    w = _safe_float(row[wcol])
                    if d and math.isfinite(w) and 20.0 <= w <= 350.0:
                        sidecar.setdefault(d, {})["weight_kg"] = w
        except Exception:
            pass

    return sidecar


def parse_pmdata(pmdata_root: Path) -> Tuple[pd.DataFrame, Dict[str, Any]]:
    """
    Parse PMData participant folders (`p01`..`p16`) into FitWeb's canonical schema.
    """
    participant_dirs = sorted(
        p for p in pmdata_root.iterdir() if p.is_dir() and re.match(r"^p\d{2}$", p.name)
    )
    if not participant_dirs:
        raise ValueError(f"No PMData participant folders (p01..p16) found in {pmdata_root}")

    rows: List[Dict[str, Any]] = []
    for p_dir in participant_dirs:
        pid = f"pm_{p_dir.name}"
        fb = p_dir / "fitbit"
        steps_d = _sum_minute_json_by_date(fb / "steps.json")
        # Fitbit calories.json is BMR + active (TDEE), NEVER active-only!
        tdee_d = _sum_minute_json_by_date(fb / "calories.json")
        mod_d = _sum_minute_json_by_date(fb / "moderately_active_minutes.json")
        vig_d = _sum_minute_json_by_date(fb / "very_active_minutes.json")
        light_d = _sum_minute_json_by_date(fb / "lightly_active_minutes.json")
        rhr_d = _daily_rhr_json(fb / "resting_heart_rate.json")
        sleep_d = _parse_pmdata_sleep(fb / "sleep.json")
        ex_d = _parse_pmdata_exercises(fb / "exercise.json")
        sidecar_d = _parse_pmdata_wellness_and_body(p_dir)

        all_dates = sorted(
            set(steps_d)
            | set(tdee_d)
            | set(mod_d)
            | set(vig_d)
            | set(light_d)
            | set(rhr_d)
            | set(sleep_d)
            | set(ex_d)
            | set(sidecar_d)
        )
        for d in all_dates:
            has_mvpa = (d in mod_d) or (d in vig_d)
            mvpa = (mod_d.get(d, 0.0) + vig_d.get(d, 0.0)) if has_mvpa else float("nan")
            sl = sleep_d.get(d, {})
            ex = ex_d.get(d, {})
            sc = sidecar_d.get(d, {})
            cats = sorted(ex.get("categories", set())) if ex else []
            rows.append(
                {
                    "participant_id": pid,
                    "date": d,
                    "source_detail": "pmdata_fitbit_versa2",
                    "hrv_rmssd_ms": np.nan,  # PMData Fitbit Versa 2 omits RMSSD HRV
                    "rhr_bpm": rhr_d.get(d, np.nan),
                    "sleep_actual_min": sl.get("sleep_actual_min", np.nan),
                    "sleep_efficiency_pct": sl.get("sleep_efficiency_pct", np.nan),
                    "sleep_deep_min": sl.get("sleep_deep_min", np.nan),
                    "sleep_rem_min": sl.get("sleep_rem_min", np.nan),
                    "sleep_light_min": sl.get("sleep_light_min", np.nan),
                    "sleep_awake_min": sl.get("sleep_awake_min", np.nan),
                    "steps": steps_d.get(d, np.nan),
                    "active_minutes": mvpa,
                    "light_active_minutes": light_d.get(d, np.nan),
                    "active_energy_kcal": np.nan,  # Not isolated in Fitbit export
                    "total_energy_kcal": tdee_d.get(d, np.nan),
                    "workout_count": ex.get("workout_count", np.nan) if ex else np.nan,
                    "workout_duration_min": ex.get("workout_duration_min", np.nan) if ex else np.nan,
                    "workout_calories_kcal": ex.get("workout_calories_kcal", np.nan) if ex else np.nan,
                    "workout_categories": ",".join(cats),
                    "weight_kg": sc.get("weight_kg", np.nan),
                    "body_fat_pct": np.nan,
                    "eval_stress_score": sc.get("eval_stress_score", np.nan),
                    "eval_mood": sc.get("eval_mood", np.nan),
                    "eval_fatigue": sc.get("eval_fatigue", np.nan),
                    "eval_readiness": sc.get("eval_readiness", np.nan),
                    "eval_soreness": sc.get("eval_soreness", np.nan),
                    "eval_sleep_quality": sc.get("eval_sleep_quality", np.nan),
                    "eval_srpe_load": sc.get("eval_srpe_load", np.nan),
                    "eval_has_injury": sc.get("eval_has_injury", np.nan),
                }
            )

    out = pd.DataFrame(rows)
    out, rejected_counts = _apply_physiological_bounds(out)
    out = _ensure_canonical_columns(out, "pmdata")

    report = {
        "dataset": "pmdata",
        "source_root": str(pmdata_root),
        "participants_found": [p.name for p in participant_dirs],
        "rows_final": len(out),
        "participants": int(out["participant_id"].nunique()) if len(out) else 0,
        "date_min": str(out["date"].min()) if len(out) else None,
        "date_max": str(out["date"].max()) if len(out) else None,
        "mapping_notes": [
            "Aggregated minute-level steps.json -> daily steps.",
            "Aggregated minute-level calories.json -> total_energy_kcal (TDEE); active_energy_kcal kept NaN.",
            "Computed active_minutes = moderately_active_minutes + very_active_minutes (light kept separate).",
            "Parsed resting_heart_rate.json -> rhr_bpm; heart_rate.json average HR intentionally excluded.",
            "Parsed sleep.json stages only on nights with levels.summary.{deep,rem,light,wake}; classic nights left NaN.",
            "Parsed exercise.json strictly into workout_* columns (never mixed into active_energy_kcal).",
            "hrv_rmssd_ms intentionally left NaN across PMData (Fitbit Versa 2 export omits RMSSD).",
            "Parsed pmsys/{wellness,srpe,injury}.csv strictly into eval_* sidecar columns.",
        ],
        "physiological_rejections": rejected_counts,
        "missingness_pct": {
            c: round(float(out[c].isna().mean() * 100.0), 2) for c in CANONICAL_FEATURE_COLUMNS
        } if len(out) else {},
    }
    return out, report


def split_participants_leak_free(
    df: pd.DataFrame,
    test_size: float = 0.25,
    random_state: int = 42,
) -> pd.Series:
    """
    Assign each participant strictly to either 'train' or 'test' using GroupShuffleSplit.
    Guarantees zero participant overlap between training and evaluation sets.
    """
    unique_pids = df["participant_id"].dropna().unique()
    if len(unique_pids) < 4:
        raise ValueError(
            f"Need at least 4 distinct participants for leak-free splitting; found {len(unique_pids)}."
        )
    splitter = GroupShuffleSplit(n_splits=1, test_size=test_size, random_state=random_state)
    train_idx, test_idx = next(splitter.split(df, groups=df["participant_id"]))
    split_col = pd.Series("train", index=df.index, dtype=str)
    split_col.iloc[test_idx] = "test"
    # Sanity invariant: zero overlap
    train_pids = set(df.iloc[train_idx]["participant_id"])
    test_pids = set(df.iloc[test_idx]["participant_id"])
    assert train_pids.isdisjoint(test_pids), "DATA LEAKAGE: participant overlap detected!"
    return split_col


def compute_within_person_deviations(
    df: pd.DataFrame,
    feature_cols: List[str],
    min_days_per_person: int = 10,
) -> pd.DataFrame:
    """
    Compute participant-centered robust z-scores (`(x - median_p) / max(1.4826 * MAD_p, eps)`).
    Used for within-person deviation Isolation Forest modeling without mixing between-person
    baseline differences (e.g., an athlete's RHR=48 vs a typical user's RHR=68).
    """
    subset = df[["participant_id", "date"] + feature_cols].copy()
    valid_counts = subset.groupby("participant_id")[feature_cols].transform("count")
    eligible_mask = (valid_counts >= min_days_per_person).all(axis=1)
    subset = subset[eligible_mask].copy()
    if len(subset) == 0:
        return subset

    eps = 1e-3
    for col in feature_cols:
        grp = subset.groupby("participant_id")[col]
        med = grp.transform("median")
        mad = (subset[col] - med).abs().groupby(subset["participant_id"]).transform("median")
        scale = (1.4826 * mad).clip(lower=eps)
        # Clip extreme single-day z-scores softly for stable tree partitioning
        subset[col] = ((subset[col] - med) / scale).clip(-8.0, 8.0)
    return subset


def run_preprocessing(
    raw_dir: Path = DEFAULT_RAW_DIR,
    processed_dir: Path = DEFAULT_PROCESSED_DIR,
    artifacts_dir: Path = DEFAULT_ARTIFACTS_DIR,
    test_size: float = 0.25,
    random_state: int = 42,
) -> Dict[str, Any]:
    processed_dir.mkdir(parents=True, exist_ok=True)
    artifacts_dir.mkdir(parents=True, exist_ok=True)

    summary: Dict[str, Any] = {
        "schema_version": PIPELINE_SCHEMA_VERSION,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "units": FEATURE_UNITS,
        "excluded_incompatible_features": EXCLUDED_INCOMPATIBLE_FEATURES,
        "datasets": {},
        "variant_coverage": {},
    }

    dfs: Dict[str, pd.DataFrame] = {}

    ls_candidates = list((raw_dir / "lifesnaps").rglob("daily_fitbit_sema_df_unprocessed.csv")) if (raw_dir / "lifesnaps").exists() else []
    if ls_candidates:
        ls_df, ls_report = parse_lifesnaps_daily(ls_candidates[0])
        ls_df["split"] = split_participants_leak_free(ls_df, test_size=test_size, random_state=random_state)
        ls_out = processed_dir / "lifesnaps_daily.csv"
        ls_df.to_csv(ls_out, index=False)
        dfs["lifesnaps"] = ls_df
        ls_report["train_rows"] = int((ls_df["split"] == "train").sum())
        ls_report["test_rows"] = int((ls_df["split"] == "test").sum())
        ls_report["train_participants"] = int(ls_df.loc[ls_df["split"] == "train", "participant_id"].nunique())
        ls_report["test_participants"] = int(ls_df.loc[ls_df["split"] == "test", "participant_id"].nunique())
        summary["datasets"]["lifesnaps"] = ls_report
        print(f"[preprocess] LifeSnaps -> {ls_out} ({len(ls_df)} rows, {ls_report['participants']} participants)")
    else:
        print(f"[preprocess] WARNING: LifeSnaps CSV not found under {raw_dir / 'lifesnaps'}. Skipping.")

    pm_dir = raw_dir / "pmdata"
    if pm_dir.exists() and any(p.is_dir() and re.match(r"^p\d{2}$", p.name) for p in pm_dir.iterdir()):
        pm_df, pm_report = parse_pmdata(pm_dir)
        # Leak-free participant split used ONLY when PMData is the primary training dataset
        # (e.g. `activity_sleep_stages`). Cross-dataset eval of LifeSnaps models uses ALL PMData rows.
        pm_df["split"] = split_participants_leak_free(pm_df, test_size=test_size, random_state=random_state)
        pm_out = processed_dir / "pmdata_daily.csv"
        pm_df.to_csv(pm_out, index=False)
        dfs["pmdata"] = pm_df
        pm_report["train_rows"] = int((pm_df["split"] == "train").sum())
        pm_report["test_rows"] = int((pm_df["split"] == "test").sum())
        pm_report["train_participants"] = int(pm_df.loc[pm_df["split"] == "train", "participant_id"].nunique())
        pm_report["test_participants"] = int(pm_df.loc[pm_df["split"] == "test", "participant_id"].nunique())
        summary["datasets"]["pmdata"] = pm_report
        print(f"[preprocess] PMData -> {pm_out} ({len(pm_df)} rows, {pm_report['participants']} participants)")
    else:
        print(f"[preprocess] WARNING: PMData folders not found under {pm_dir}. Skipping.")

    if not dfs:
        raise FileNotFoundError(
            f"No datasets found under {raw_dir}. Run `python download_datasets.py` first."
        )

    for variant in FEATURE_VARIANTS:
        feat_list = list(variant.features)
        cov: Dict[str, Any] = {}
        for ds_name, df in dfs.items():
            complete = df.dropna(subset=feat_list)
            cov[ds_name] = {
                "complete_rows": int(len(complete)),
                "participants_with_data": int(complete["participant_id"].nunique()) if len(complete) else 0,
            }
        summary["variant_coverage"][variant.name] = cov

    report_path = artifacts_dir / "preprocessing_report.json"
    report_path.write_text(json.dumps(summary, indent=2), encoding="utf-8")
    print(f"[preprocess] Saved report -> {report_path}")
    return summary


def main() -> int:
    parser = argparse.ArgumentParser(description="Preprocess LifeSnaps and PMData into FitWeb target schema.")
    parser.add_argument("--raw-dir", type=Path, default=DEFAULT_RAW_DIR)
    parser.add_argument("--processed-dir", type=Path, default=DEFAULT_PROCESSED_DIR)
    parser.add_argument("--artifacts-dir", type=Path, default=DEFAULT_ARTIFACTS_DIR)
    parser.add_argument("--test-size", type=float, default=0.25)
    parser.add_argument("--seed", type=int, default=42)
    args = parser.parse_args()

    run_preprocessing(
        raw_dir=args.raw_dir,
        processed_dir=args.processed_dir,
        artifacts_dir=args.artifacts_dir,
        test_size=args.test_size,
        random_state=args.seed,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
