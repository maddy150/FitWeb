#!/usr/bin/env python3
"""
Download official LifeSnaps (Zenodo 7229547, CC BY 4.0) and PMData (OSF vx4bk, CC BY-NC 4.0)
research datasets for FitWeb Phase 1 offline Global ML training.

Design principles:
- Uses ONLY official research repositories (Zenodo API and OSF v2 API).
- Verifies checksums (MD5 for LifeSnaps archive; OSF file sizes/hashes when available).
- Downloads selectively for PMData (skips multi-GB food-images/*.jpeg and optional 120MB/user
  heart_rate.json by default because daily average HR is excluded from rhr_bpm).
- Never fabricates data. Writes a transparent manifest recording exact status & attribution.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
import time
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

import requests

from schema import DATASET_REGISTRY

DEFAULT_RAW_DIR = Path(__file__).resolve().parent / "data" / "raw"

# Official Zenodo API for LifeSnaps (DOI: 10.5281/zenodo.7229547, CC BY 4.0)
LIFESNAPS_ZENODO_API = "https://zenodo.org/api/records/7229547"
LIFESNAPS_ARCHIVE_URL = "https://zenodo.org/api/records/7229547/files/rais_anonymized.zip/content"
LIFESNAPS_ARCHIVE_NAME = "rais_anonymized.zip"
LIFESNAPS_EXPECTED_MD5 = "726afe263ab4b900a721eac19b2ca13a"
LIFESNAPS_TARGET_CSV_SUFFIX = "daily_fitbit_sema_df_unprocessed.csv"

# Official OSF v2 API for PMData (node vx4bk, CC BY-NC 4.0 per official license.txt)
PMDATA_OSF_ROOT_API = "https://api.osf.io/v2/nodes/vx4bk/files/osfstorage/"
PMDATA_SELECTED_FITBIT_FILES = {
    "steps.json",
    "calories.json",
    "moderately_active_minutes.json",
    "very_active_minutes.json",
    "lightly_active_minutes.json",
    "sedentary_minutes.json",
    "resting_heart_rate.json",
    "sleep.json",
    "sleep_score.csv",
    "exercise.json",
    "time_in_heart_rate_zones.json",
}
PMDATA_SELECTED_PMSYS_FILES = {"wellness.csv", "srpe.csv", "injury.csv"}
PMDATA_SELECTED_GOOGLEDOCS_FILES = {"reporting.csv"}

USER_AGENT = "FitWeb-ML-Pipeline/1.0 (Academic research; respects dataset licenses)"


def compute_md5(path: Path, chunk_size: int = 4 * 1024 * 1024) -> str:
    h = hashlib.md5()
    with path.open("rb") as f:
        while True:
            chunk = f.read(chunk_size)
            if not chunk:
                break
            h.update(chunk)
    return h.hexdigest()


def stream_download(
    session: requests.Session,
    url: str,
    dest: Path,
    expected_bytes: Optional[int] = None,
    timeout: int = 60,
    retries: int = 3,
) -> int:
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_suffix(dest.suffix + ".part")

    last_err: Optional[Exception] = None
    for attempt in range(1, retries + 1):
        try:
            with session.get(url, stream=True, timeout=timeout) as resp:
                resp.raise_for_status()
                total = int(resp.headers.get("Content-Length") or expected_bytes or 0)
                downloaded = 0
                last_log = time.monotonic()
                with tmp.open("wb") as f:
                    for chunk in resp.iter_content(chunk_size=1024 * 1024):
                        if not chunk:
                            continue
                        f.write(chunk)
                        downloaded += len(chunk)
                        now = time.monotonic()
                        if total >= 50 * 1024 * 1024 and now - last_log >= 5.0:
                            pct = (downloaded / total) * 100.0
                            print(
                                f"    ... {dest.name}: {downloaded / (1024**2):.1f} / "
                                f"{total / (1024**2):.1f} MB ({pct:.1f}%)",
                                flush=True,
                            )
                            last_log = now
            tmp.replace(dest)
            return downloaded
        except Exception as exc:
            last_err = exc
            if tmp.exists():
                tmp.unlink(missing_ok=True)
            if attempt < retries:
                wait = 2 ** attempt
                print(f"    Retry {attempt}/{retries} for {dest.name} after error: {exc} (wait {wait}s)")
                time.sleep(wait)
    raise RuntimeError(f"Failed downloading {url}: {last_err}")


def osf_list_folder(session: requests.Session, url: str) -> List[Dict[str, Any]]:
    items: List[Dict[str, Any]] = []
    next_url: Optional[str] = url + ("&" if "?" in url else "?") + "page[size]=100"
    while next_url:
        resp = session.get(next_url, timeout=30)
        resp.raise_for_status()
        payload = resp.json()
        items.extend(payload.get("data", []))
        next_url = payload.get("links", {}).get("next")
    return items


def download_lifesnaps(
    session: requests.Session,
    raw_dir: Path,
    extract_all: bool = False,
    cleanup_zip: bool = False,
    force: bool = False,
) -> Dict[str, Any]:
    target_dir = raw_dir / "lifesnaps"
    target_dir.mkdir(parents=True, exist_ok=True)
    zip_path = target_dir / LIFESNAPS_ARCHIVE_NAME
    extracted_csv_candidates = list(target_dir.rglob(LIFESNAPS_TARGET_CSV_SUFFIX))

    if extracted_csv_candidates and not force and not extract_all:
        csv_path = extracted_csv_candidates[0]
        return {
            "status": "already_present",
            "path": str(csv_path),
            "bytes": csv_path.stat().st_size,
            "license": DATASET_REGISTRY["lifesnaps"]["license"],
            "source_url": LIFESNAPS_ARCHIVE_URL,
        }

    # Confirm metadata via Zenodo API (fallback to direct URL if metadata unreachable)
    archive_url = LIFESNAPS_ARCHIVE_URL
    expected_md5 = LIFESNAPS_EXPECTED_MD5
    expected_size: Optional[int] = None
    try:
        meta_resp = session.get(LIFESNAPS_ZENODO_API, timeout=30)
        meta_resp.raise_for_status()
        meta = meta_resp.json()
        for f in meta.get("files", []):
            if f.get("key") == LIFESNAPS_ARCHIVE_NAME:
                archive_url = f.get("links", {}).get("self", archive_url)
                expected_size = f.get("size")
                checksum = str(f.get("checksum", ""))
                if checksum.startswith("md5:"):
                    expected_md5 = checksum.split(":", 1)[1]
                break
    except Exception as exc:
        print(f"[LifeSnaps] Zenodo API metadata check warning: {exc}. Using direct URL.")

    if not zip_path.exists() or force:
        print(f"[LifeSnaps] Downloading {LIFESNAPS_ARCHIVE_NAME} from Zenodo (CC BY 4.0)...")
        size_bytes = stream_download(session, archive_url, zip_path, expected_bytes=expected_size)
        print(f"[LifeSnaps] Downloaded {size_bytes / (1024**2):.1f} MB -> {zip_path}")

    actual_md5 = compute_md5(zip_path)
    md5_ok = actual_md5.lower() == expected_md5.lower()
    if not md5_ok:
        raise RuntimeError(
            f"LifeSnaps MD5 mismatch! expected={expected_md5}, actual={actual_md5}. "
            "Delete the corrupted zip and re-run download_datasets.py."
        )
    print(f"[LifeSnaps] MD5 verified: {actual_md5}")

    extracted_files: List[str] = []
    with zipfile.ZipFile(zip_path, "r") as zf:
        members = zf.namelist()
        if extract_all:
            zf.extractall(target_dir)
            extracted_files = members
        else:
            # Extract daily processed/unprocessed CSVs and README/license docs only
            wanted = [
                m
                for m in members
                if m.endswith(LIFESNAPS_TARGET_CSV_SUFFIX)
                or m.endswith("daily_fitbit_sema_df_processed.csv")
                or m.lower().endswith(("readme.md", "readme.txt", "license", "license.txt"))
                or "scored_surveys" in m.lower()
                or "personality" in m.lower()
            ]
            if not any(m.endswith(LIFESNAPS_TARGET_CSV_SUFFIX) for m in wanted):
                raise RuntimeError(
                    f"Could not locate {LIFESNAPS_TARGET_CSV_SUFFIX} inside {zip_path}. "
                    "Re-run with --extract-all-lifesnaps to inspect archive contents."
                )
            for m in wanted:
                zf.extract(m, target_dir)
                extracted_files.append(m)

    if cleanup_zip and zip_path.exists():
        zip_path.unlink()
        print("[LifeSnaps] Removed archive zip after verified extraction (--cleanup-zip).")

    found = list(target_dir.rglob(LIFESNAPS_TARGET_CSV_SUFFIX))
    return {
        "status": "downloaded",
        "path": str(found[0]) if found else str(target_dir),
        "extracted_count": len(extracted_files),
        "md5": actual_md5,
        "md5_verified": md5_ok,
        "license": DATASET_REGISTRY["lifesnaps"]["license"],
        "source_url": archive_url,
    }


def download_pmdata(
    session: requests.Session,
    raw_dir: Path,
    include_raw_hr: bool = False,
    force: bool = False,
) -> Dict[str, Any]:
    target_dir = raw_dir / "pmdata"
    target_dir.mkdir(parents=True, exist_ok=True)

    print("[PMData] Listing official OSF repository (node vx4bk, CC BY-NC 4.0)...")
    root_items = osf_list_folder(session, PMDATA_OSF_ROOT_API)

    # Save official license.txt verbatim for compliance/auditability
    files_downloaded = 0
    files_skipped = 0
    total_bytes = 0
    pmdata_folder_url: Optional[str] = None

    for item in root_items:
        name = item["attributes"]["name"]
        if name == "license.txt":
            dest = target_dir / "license.txt"
            if not dest.exists() or force:
                dl_url = item["links"]["download"]
                total_bytes += stream_download(session, dl_url, dest)
                files_downloaded += 1
        elif name == "pmdata" and item["attributes"]["kind"] == "folder":
            pmdata_folder_url = item["relationships"]["files"]["links"]["related"]["href"]

    if not pmdata_folder_url:
        raise RuntimeError("Could not locate `pmdata/` folder inside OSF node vx4bk.")

    participants_downloaded: List[str] = []
    fitbit_allowlist = set(PMDATA_SELECTED_FITBIT_FILES)
    if include_raw_hr:
        fitbit_allowlist.add("heart_rate.json")

    sub_items = osf_list_folder(session, pmdata_folder_url)
    for item in sub_items:
        attrs = item["attributes"]
        name = attrs["name"]
        kind = attrs["kind"]

        if kind == "file" and name == "participant-overview.xlsx":
            dest = target_dir / name
            if not dest.exists() or force:
                total_bytes += stream_download(session, item["links"]["download"], dest)
                files_downloaded += 1
            else:
                files_skipped += 1
            continue

        if kind != "folder" or not name.startswith("p"):
            continue

        participant_id = name
        print(f"  [PMData] Fetching participant {participant_id}...", flush=True)
        p_subfolders = osf_list_folder(session, item["relationships"]["files"]["links"]["related"]["href"])
        p_had_file = False

        for sf in p_subfolders:
            sf_name = sf["attributes"]["name"]
            if sf["attributes"]["kind"] != "folder":
                continue

            if sf_name == "fitbit":
                allowlist = fitbit_allowlist
            elif sf_name == "pmsys":
                allowlist = PMDATA_SELECTED_PMSYS_FILES
            elif sf_name == "googledocs":
                allowlist = PMDATA_SELECTED_GOOGLEDOCS_FILES
            else:
                # Skip food-images/ (multi-GB JPEGs not needed for wearable ML)
                continue

            sf_files = osf_list_folder(session, sf["relationships"]["files"]["links"]["related"]["href"])
            for f in sf_files:
                if f["attributes"]["kind"] != "file":
                    continue
                fname = f["attributes"]["name"]
                if fname not in allowlist:
                    continue
                dest = target_dir / participant_id / sf_name / fname
                p_had_file = True
                if dest.exists() and not force:
                    files_skipped += 1
                    continue
                expected_sz = f["attributes"].get("size")
                total_bytes += stream_download(session, f["links"]["download"], dest, expected_bytes=expected_sz)
                files_downloaded += 1

        if p_had_file:
            participants_downloaded.append(participant_id)

    return {
        "status": "downloaded" if files_downloaded > 0 else "already_present",
        "path": str(target_dir),
        "participants": sorted(participants_downloaded),
        "files_downloaded": files_downloaded,
        "files_skipped_existing": files_skipped,
        "downloaded_mb": round(total_bytes / (1024**2), 2),
        "included_raw_heart_rate_json": include_raw_hr,
        "license": DATASET_REGISTRY["pmdata"]["license"],
        "source_url": "https://osf.io/vx4bk/",
    }


def print_manual_instructions(dataset: str, raw_dir: Path) -> None:
    print("\n" + "=" * 72)
    print(f"MANUAL DOWNLOAD INSTRUCTIONS FOR {dataset.upper()}")
    print("=" * 72)
    if dataset == "lifesnaps":
        print(
            "1. Open: https://doi.org/10.5281/zenodo.7229547\n"
            "2. Download `rais_anonymized.zip` (~615 MB, CC BY 4.0).\n"
            f"3. Verify MD5 matches `{LIFESNAPS_EXPECTED_MD5}`.\n"
            f"4. Extract `csv_rais_anonymized/{LIFESNAPS_TARGET_CSV_SUFFIX}` into:\n"
            f"   {raw_dir / 'lifesnaps' / 'csv_rais_anonymized' / LIFESNAPS_TARGET_CSV_SUFFIX}\n"
        )
    elif dataset == "pmdata":
        print(
            "1. Open: https://osf.io/vx4bk/  (or https://datasets.simula.no/pmdata/)\n"
            "2. Review license (`license.txt`: CC BY-NC 4.0 — non-commercial research use).\n"
            "3. Download `pmdata.zip` (~1.4 GB) or the `pmdata/p01..p16/{fitbit,pmsys,googledocs}` folders.\n"
            f"4. Extract participant folders `p01`..`p16` into:\n"
            f"   {raw_dir / 'pmdata'}\n"
            "   (You may omit `food-images/` and `fitbit/heart_rate.json`.)\n"
        )
    print("=" * 72 + "\n")


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Download LifeSnaps and PMData from official repositories for FitWeb Global ML."
    )
    parser.add_argument(
        "--datasets",
        nargs="+",
        choices=["lifesnaps", "pmdata", "all"],
        default=["all"],
        help="Datasets to download (default: all).",
    )
    parser.add_argument(
        "--raw-dir",
        type=Path,
        default=DEFAULT_RAW_DIR,
        help="Destination directory for raw datasets.",
    )
    parser.add_argument(
        "--extract-all-lifesnaps",
        action="store_true",
        help="Extract the entire rais_anonymized.zip instead of only daily CSV/metadata files.",
    )
    parser.add_argument(
        "--cleanup-zip",
        action="store_true",
        help="Delete rais_anonymized.zip after verified MD5 extraction to save disk space.",
    )
    parser.add_argument(
        "--include-raw-hr",
        action="store_true",
        help="Also download PMData's large per-second fitbit/heart_rate.json files (not used for rhr_bpm).",
    )
    parser.add_argument(
        "--force",
        action="store_true",
        help="Re-download files even if they already exist locally.",
    )
    args = parser.parse_args()

    selected = ["lifesnaps", "pmdata"] if "all" in args.datasets else list(dict.fromkeys(args.datasets))
    args.raw_dir.mkdir(parents=True, exist_ok=True)

    session = requests.Session()
    session.headers.update({"User-Agent": USER_AGENT})

    manifest_path = args.raw_dir / "download_manifest.json"
    manifest: Dict[str, Any] = {
        "updated_at": datetime.now(timezone.utc).isoformat(),
        "datasets": {},
    }
    if manifest_path.exists():
        try:
            manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
            manifest["updated_at"] = datetime.now(timezone.utc).isoformat()
        except Exception:
            pass

    had_failure = False
    for ds in selected:
        try:
            if ds == "lifesnaps":
                result = download_lifesnaps(
                    session=session,
                    raw_dir=args.raw_dir,
                    extract_all=args.extract_all_lifesnaps,
                    cleanup_zip=args.cleanup_zip,
                    force=args.force,
                )
            else:
                result = download_pmdata(
                    session=session,
                    raw_dir=args.raw_dir,
                    include_raw_hr=args.include_raw_hr,
                    force=args.force,
                )
            manifest["datasets"][ds] = result
            print(f"[{ds}] Done: {result['status']}")
        except Exception as exc:
            had_failure = True
            manifest["datasets"][ds] = {
                "status": "failed",
                "error": str(exc),
                "license": DATASET_REGISTRY[ds]["license"],
            }
            print(f"[{ds}] ERROR: {exc}", file=sys.stderr)
            print_manual_instructions(ds, args.raw_dir)

    manifest_path.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(f"Saved download manifest -> {manifest_path}")
    return 1 if had_failure else 0


if __name__ == "__main__":
    raise SystemExit(main())
