#!/usr/bin/env python3
"""
Convenience end-to-end runner for FitWeb Phase 1 Global ML pipeline.

Usage (Google Colab or local Python):
  python run_pipeline.py --download --cleanup-zip
  python run_pipeline.py --skip-download
"""

from __future__ import annotations

import argparse
import subprocess
import sys
from pathlib import Path

ML_DIR = Path(__file__).resolve().parent


def _run(script: str, extra_args: list[str] | None = None) -> None:
    cmd = [sys.executable, str(ML_DIR / script)] + (extra_args or [])
    print(f"\n>>> Running: {' '.join(cmd)}", flush=True)
    result = subprocess.run(cmd, cwd=str(ML_DIR))
    if result.returncode != 0:
        raise RuntimeError(f"Step `{script}` failed with exit code {result.returncode}.")


def main() -> int:
    parser = argparse.ArgumentParser(description="Run full FitWeb Phase 1 Global ML training pipeline.")
    parser.add_argument("--download", action="store_true", help="Run download_datasets.py first.")
    parser.add_argument("--skip-download", action="store_true", help="Skip download step and use existing data/raw.")
    parser.add_argument("--cleanup-zip", action="store_true", help="Delete LifeSnaps zip after verified extraction.")
    parser.add_argument("--n-estimators", type=int, default=200)
    parser.add_argument("--seed", type=int, default=42)
    args = parser.parse_args()

    if args.download and not args.skip_download:
        dl_args = ["--datasets", "all"]
        if args.cleanup_zip:
            dl_args.append("--cleanup-zip")
        _run("download_datasets.py", dl_args)

    _run("preprocessing.py", ["--seed", str(args.seed)])
    _run("train_global_models.py", ["--n-estimators", str(args.n_estimators), "--seed", str(args.seed)])
    _run("evaluation.py")
    _run("export_models.py")
    print("\nPipeline complete. Exported artifacts are in `ml/exports/`.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
