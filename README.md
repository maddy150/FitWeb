# FitWeb

FitWeb is a personal health, fitness, and biometric analytics web application built as a B.Tech Artificial Intelligence major project. It brings daily wearable-style metrics—heart rate variability (HRV), resting heart rate, sleep, activity, workouts, nutrition, and body measurements—into one workspace and explains them using transparent statistics, trained machine learning models, and a grounded Gemini AI Coach.

## Problem It Addresses

Most fitness apps either dump raw numbers without explaining what changed, or show a single "readiness" score with no clear breakdown of how it was calculated or where the data came from. When data is missing or manually entered, many apps also mix sources silently or fill gaps with guesses.

FitWeb addresses this by:
- Keeping track of where each record came from (`manual`, `google_health`, or `demonstration`) and excluding questionable/unverified records from analytics.
- Leaving missing measurements as missing instead of fabricating defaults.
- Showing exact formulas and sample counts alongside outputs.
- Separating statistical baselines, unsupervised ML models, and natural-language AI explanations.

---

## Project Overview

- **Biometric & health tracking:** Recovery, sleep, steps, active/total energy, workouts with heart-rate zones, nutrition/hydration, and body measurements.
- **Google Health API v4 integration:** Server-side OAuth 2.0 flow with read-only scopes for importing wearable-derived data.
- **Global, Personal, and Hybrid ML:** Offline-trained K-Means and Isolation Forest models (trained on public research cohorts, never on FitWeb users' personal data) combined with per-user robust statistical baselines and a within-person Isolation Forest.
- **Gemini AI Coach with RAG:** Server-side Gemini API integration that retrieves the active user's records, calculated analytics, and validated ML outputs before generating an explanation.
- **Strict mode & user isolation:** Separate Demo Mode (in-memory sample data, zero Firestore reads/writes) and Live Personal Mode (per-UID Firebase Authentication and Firestore records).

---

## Key Features

- **Dashboard:** Daily summary of recovery readiness, strain, sleep, activity, nutrition, and recent trend cards.
- **Recovery & Readiness:** Breakdown of the weighted recovery estimate showing exact point contributions from HRV, resting heart rate, and sleep.
- **Sleep Analytics:** Sleep duration, efficiency, sleep stages (deep, REM, light, awake when available), sleep performance, regularity, and cumulative sleep debt.
- **Activity Tracking:** Daily steps, active minutes, active energy, total energy expenditure (TDEE kept separate from active calories), and activity trends.
- **Workout Tracking:** Workout logs with category, duration, calories burned, heart-rate zone minutes (Z1–Z5), and logarithmic strain score.
- **Nutrition Tracking:** Daily calories, protein, carbohydrates, fat, and hydration logs compared against profile targets.
- **Health Analytics:** Multi-window filtering (`Daily`, `7-Day`, `14-Day`, `30-Day`, `Custom`), personal historical baselines, deterministic anomaly detection, trend charts, and the **Hybrid Global + Personal ML Intelligence** panel.
- **AI Coach:** Chat interface backed by server-side RAG + Gemini streaming, with collapsible retrieval metadata showing which date window, domains, excluded audit records, and ML summary were used.
- **Connected Devices:** Google Health API v4 OAuth connection status, manual sync trigger, scope inspection, and disconnect flow.
- **Profile & Settings:** Display name, unit preferences, baseline HRV/RHR targets, nightly sleep target, and daily calorie target.
- **Demo Mode and Live Personal Mode:** Switch between an interactive 7-day demonstration dataset (with add/edit/delete in memory) and authenticated personal Firestore records.

---

## System Architecture

```text
User Authentication (Firebase Auth + ID token verification on /api/*)
        │
        ▼
Health-Data Acquisition
  ├── Google Health API v4 OAuth (read-only wearable sync)
  ├── Manual FitWeb logging (Firestore under users/{uid}/...)
  └── Demo Mode in-memory bundle (isolated; zero Firestore access)
        │
        ▼
Data Processing & Validation
  ├── Unit & range validation, missing values preserved as null
  ├── Structured provenance & verification metadata
  └── Flagged / unverified records excluded from baselines & ML
        │
        ├──► Statistical Analytics (TypeScript)
        │       Recovery (45/30/25), Strain (0–21), Sleep Debt,
        │       Regularity, Rolling Baselines, Anomaly Rules
        │
        ├──► Global ML Intelligence (server/models/*.json)
        │       Offline-trained K-Means + Global Isolation Forest
        │       (pure-TS inference, feature-matched variant selection)
        │
        └──► Personal Intelligence (per authenticated UID)
                Median/MAD robust baselines, modified z-scores,
                trend changes, Spearman associations, Within-Person IF
                        │
                        ▼
        Hybrid Intelligence (server/mlEngine.ts)
          Combines global cohort context with personal history;
          shifts weight toward personal data as valid days grow
                        │
                        ▼
        AI Interpretation (server/ragEngine.ts + server/geminiCoach.ts)
          Gemini + RAG explains validated records, statistics, and ML
          outputs in natural language (never invents metrics)
                        │
                        ▼
        Dashboard, Health Analytics, Historical Views & AI Coach UI
```

All `/api/*` endpoints run in Express (`server.ts`). In development, Vite runs as Express middleware on port `3000`.

### Backend API Routes

- `GET /api/coach/status` — Safe Gemini configuration/runtime status check (never exposes keys).
- `POST /api/coach/stream` — Streaming SSE AI Coach endpoint (RAG + Gemini).
- `POST /api/coach/chat` — Non-streaming AI Coach endpoint.
- `POST /api/ml/insights` — Computes Global + Personal Hybrid ML insights (requires Firebase bearer token in `personal` mode; zero Firestore access in `demo` mode).
- `GET /api/google-health/config` — Public readiness metadata for Google Health OAuth.
- `GET /api/google-health/status` — Authenticated user's Google Health link status.
- `POST /api/google-health/oauth/url` — Starts OAuth 2.0 flow with PKCE and CSRF state cookie.
- `GET /auth/google-health/callback` — OAuth callback handler.
- `POST /api/google-health/verify` — Verifies connected Google Health identity.
- `POST /api/google-health/sync` — Fetches read-only wearable records and writes validated documents to Firestore.
- `POST /api/google-health/disconnect` — Revokes/disconnects the linked Google Health account.

---

## Technology Stack

Verified directly from `package.json`, `ml/requirements.txt`, and source files:

| Layer | Technologies Used |
| --- | --- |
| Frontend | React 19, TypeScript 7, Vite 8, Tailwind CSS 4 (`@tailwindcss/vite`), Recharts 3, Lucide React, Motion |
| Backend | Node.js, Express 4, `tsx`, `dotenv`, Server-Sent Events (SSE) |
| Database & Auth | Firebase Authentication, Cloud Firestore (`firebase` client SDK, `firebase-admin` server SDK), Firestore Security Rules |
| Wearable Integration | Google Health API v4 (OAuth 2.0 with PKCE, encrypted server-side token storage via Node `crypto`) |
| AI / LLM | `@google/genai` SDK using `gemini-4-hydrogen` (primary) and `gemini-3.5-flash-lite` (transient fallback) |
| Offline ML Pipeline | Python 3.11+, NumPy, Pandas, Scikit-learn, SciPy, Joblib, OpenPyXL, Requests (isolated under `ml/`) |
| Online ML Inference | Pure TypeScript (`server/mlEngine.ts`) loading exported JSON model bundles from `server/models/` (no Python needed at runtime) |
| Testing & Checks | Node test runner (`node:test` via `tsx --test`), Python unit tests (`ml/test_pipeline_unit.py`), `tsc --noEmit`, ESLint |

---

## Machine Learning Implementation

FitWeb separates **offline training** (Python in `ml/`) from **online inference** (pure TypeScript in `server/mlEngine.ts`). Only the lightweight JSON inference bundles (`server/models/`, ~5.8 MB total) are wired into the web app—raw datasets, Python virtual environments, and `.joblib` backups are kept out of the app runtime.

### Algorithms Used

1. **K-Means Clustering (Global):**
   - Uses winsorized z-score scaling (`[p02, p98]` clipping, standardized, clipped to `[-3, 3]`) to group daily records into behavioural archetypes (`k = 2` clusters per variant).
   - Reports nearest cluster label, distance relative to the 95th-percentile cohort radius, similarity percentage, and top driving features.
2. **Global Isolation Forest:**
   - Uses robust scaling (median/IQR) and serialized decision trees to score how unusual a day is compared to the research cohort (`contamination = 0.05` calibration).
   - Reports decision score, raw score, estimated cohort percentile, and top contributing features.
3. **Within-Person Isolation Forest:**
   - Trained on participant-centered robust z-scores: `(x - median_p) / max(1.4826 * MAD_p, 1e-3)` clipped to `[-8, 8]`.
   - Compares a user's day against their own multi-day pattern rather than the research cohort. Deferred until at least **10 complete days** are available.
4. **Personal Robust Baselines & Statistics:**
   - Computes median, MAD (median absolute deviation), IQR, and modified z-score deviations for each metric (**≥ 5 days** required).
   - Computes recent-vs-prior trend shifts, workout-vs-rest / weekday-vs-weekend patterns, and lag-0 / lag-1 Spearman rank correlations (**≥ 6 paired days** required; marked exploratory, not causation).
   - Separate personal ML model readiness is gated at **≥ 30 genuine days**.

### Global + Personal Hybrid Intelligence

When both global model inference and personal history are available, FitWeb smoothly adjusts influence weighting as valid personal history grows:

| Valid History | Stage | Personal Weight | Global Cohort Weight |
| --- | --- | --- | --- |
| 0 days | `cold_start` | 0% | 0% |
| 1–4 days | `cold_start` | 15% | 85% |
| 5–13 effective days | `early_adaptation` | 45% | 55% |
| 14–29 effective days | `growing_history` | 70% | 30% |
| ≥ 30 effective days | `personalized` | 85% | 15% |

Incompatible model variants are **skipped** automatically when required features are missing or out of physiological bounds. Values are never guessed or substituted (for example, `total_energy_kcal` is never used in place of `active_energy_kcal`, and vice versa).

### Five Trained Model Variants

| Variant | Primary Dataset | Features | Train Rows (Users) | Holdout Rows (Users) | Holdout Silhouette | IF Anomaly Rate |
| --- | --- | --- | --- | --- | --- | --- |
| `full_biometric_hrv` | LifeSnaps | `hrv_rmssd_ms`, `rhr_bpm`, `steps`, `active_minutes`, `sleep_actual_min`, `sleep_efficiency_pct`, `sleep_awake_min` | 1,551 (31) | 870 (12) | 0.3107 | 3.91% |
| `activity_sleep_stages` | PMData | `steps`, `active_minutes`, `sleep_actual_min`, `sleep_efficiency_pct`, `sleep_deep_min`, `sleep_rem_min`, `sleep_light_min`, `sleep_awake_min` | 1,260 (12) | 579 (4) | 0.4117 | 3.45% |
| `cardio_activity_sleep` | LifeSnaps | `rhr_bpm`, `steps`, `active_minutes`, `sleep_actual_min`, `sleep_efficiency_pct` | 2,269 (51) | 1,239 (18) | 0.3344 | 3.71% |
| `energy_activity_sleep` | LifeSnaps | `steps`, `active_minutes`, `total_energy_kcal`, `sleep_actual_min`, `sleep_efficiency_pct` | 2,297 (51) | 1,243 (18) | 0.3841 | 3.62% |
| `core_activity_sleep` | LifeSnaps | `steps`, `active_minutes`, `sleep_actual_min`, `sleep_efficiency_pct` | 2,297 (51) | 1,243 (18) | 0.3931 | 3.54% |

Cross-dataset validation on PMData was also run for the three compatible LifeSnaps-trained variants (`core_activity_sleep`: 1,876 rows, silhouette `0.3660`; `cardio_activity_sleep`: 1,553 rows, silhouette `0.3378`; `energy_activity_sleep`: 1,837 rows, silhouette `0.3720`).

Python `sklearn` vs. pure-TypeScript inference parity is verified in `server/mlEngine.test.ts` across all 5 variants (`maxAbsDiff < 1e-5` on Global and Within-Person Isolation Forest scores, and exact cluster ID matches on real sample rows).

*Important limitation:* Global models were trained strictly on public research cohorts—**not** on FitWeb users' personal data. They describe general statistical patterns and are not medical diagnostic models.

---

## Research Datasets

| Dataset | Source | License | Participants | Processed Rows (Date Span) | Local Raw Size | Device / Notes |
| --- | --- | --- | --- | --- | --- | --- |
| **LifeSnaps** | Zenodo record `7229547` (`https://doi.org/10.5281/zenodo.7229547`) | **CC BY 4.0** | 71 | 7,410 daily rows (`2021-04-08` to `2022-01-22`) | ~2.1 MB CSV | Fitbit Sense. Primary training and holdout set for 4 variants (`core`, `cardio`, `energy`, `full_biometric_hrv`). |
| **PMData** | OSF node `vx4bk` (`https://osf.io/vx4bk/`) | **CC BY-NC 4.0** (non-commercial) | 16 | 2,398 daily rows (`2019-11-01` to `2020-04-01`) | ~261 MB (`food-images/` & raw `heart_rate.json` skipped) | Fitbit Versa 2 + PMSys + Google Forms. Used for independent cross-dataset validation and for training `activity_sleep_stages` (since PMData contains exact sleep-stage minutes). |

### Notable Preprocessing Decisions

- LifeSnaps `sleep_deep_ratio`, `sleep_rem_ratio`, `sleep_light_ratio`, and `sleep_wake_ratio` were excluded from minute-based stage features because they are relative ratios against a 30-day average rather than durations or 0–1 proportions.
- Fitbit daily `calories` (BMR + active) is mapped strictly to `total_energy_kcal`, never to `active_energy_kcal`.
- Continuous mean heart rate streams (`bpm` / `heart_rate.json`) are never substituted for resting heart rate (`rhr_bpm`).
- PMData does not export RMSSD HRV, so it is omitted from `full_biometric_hrv`.
- Subjective EMA / PMSys questionnaires are retained only as evaluation-only sidecar labels, never as model inputs.

---

## AI Coach and RAG

The AI Coach (`server/ragEngine.ts` + `server/geminiCoach.ts`) uses structured Retrieval-Augmented Generation instead of sending raw database dumps or asking Gemini to guess numbers.

When a user asks a question, `buildCoachRagContext()`:
1. Parses the query intent for topics (recovery, sleep, activity, workouts, nutrition, body, overview) and date range (`1d`, `7d`, `14d`, `30d`, or explicit dates).
2. Fetches **only** the active user's records (in Live Personal mode, verified via Firebase ID token) or the in-memory Demo bundle (in Demo Mode, zero Firestore access).
3. Builds a grounded prompt containing six sections:
   - `[1. USER PROFILE & TARGETS]`
   - `[2. ACTUAL RECORDED LOGS IN RETRIEVED WINDOW]` (tagged with provenance and verification status)
   - `[3. CALCULATED PHASE 3 ANALYTICS & PERSONAL BASELINES]`
   - `[4. MISSING OR INSUFFICIENT DATA]`
   - `[5. FLAGGED OR EXCLUDED AUDIT RECORDS]`
   - `[6. HYBRID GLOBAL + PERSONAL ML INTELLIGENCE]`
4. Sends the context to Gemini on the server (`gemini-4-hydrogen` primary, `gemini-3.5-flash-lite` fallback on transient errors) with strict system instructions: never fabricate metrics or ML scores, distinguish wearable vs. manual vs. demo data, treat correlations as associations (not causation), and never make medical diagnoses.

---

## Health Metrics and Analytics

FitWeb computes its core wellness estimates deterministically in `src/utils/biometrics.ts` and `src/utils/analyticsEngine.ts`:

- **Recovery Score (1–100%, `calculateRecoveryScore`):**
  - **45% HRV:** `hrvRatio = hrvMs / baselineHrvMs`, normalized from `[0.70, 1.25]` onto `[0, 100]`.
  - **30% Resting Heart Rate:** `rhrDelta = rhrBpm - baselineRhrBpm`, normalized via `((6 - rhrDelta) / 12) * 100` clamped to `[0, 100]`.
  - **25% Sleep Performance:** clamped to `[0, 100]`.
  - States: **Optimal** (`>= 67`), **Moderate** (`34–66`), **Low** (`< 34`). If any required input is missing, recovery is marked **Incomplete** rather than estimated from made-up inputs.
- **Sleep Performance (0–100%, `calculateSleepPerformance`):**
  - **80%** duration sufficiency (`actualMinutes / targetMinutes`, capped at 105%) + **20%** sleep efficiency (`50–100%`).
- **Cardiovascular Strain (0.0–21.0, `calculateStrainScore`):**
  - Weighted minutes across HR zones 1–5 (`0.06`, `0.14`, `0.28`, `0.52`, `0.85`), passed through the saturating curve `21 * (1 - exp(-weightedLoad / 34))`.
- **Activity & Sleep Intelligence:** Weekly consistency, average steps, sleep regularity (standard deviation of sleep duration), cumulative sleep debt vs. nightly target, and period-over-period activity changes.
- **Provenance & Verification:** Records store `source` (`manual` | `google_health`) plus optional structured fields (`provenanceOrigin`, `verificationStatus`, `excludeFromAnalytics`). Flagged audit records are excluded from baselines, recovery, trends, and ML analytics while remaining preserved in Firestore.

---

## Demo Mode vs Live Personal Mode

| Aspect | Demo Mode | Live Personal Mode |
| --- | --- | --- |
| Data source | Deterministic 7-day sample bundle (`src/utils/biometrics.ts`) held in client session state (`DemoDataContext`) | Authenticated user's Firestore documents under `/users/{uid}/...` |
| Firestore access | Zero reads and zero writes | Owner-only reads/writes protected by Firebase Auth + Security Rules |
| Editing / logging | Supports in-memory add, edit, and delete of sample entries (updates charts, analytics, ML, and demo AI Coach immediately) | Persisted to Firestore with validation and provenance tagging |
| ML insights | Runs the real trained models on the sample bundle; explicitly marked `isSimulatedDemo: true` with a warning banner | Runs only on the signed-in user's records; returns `insufficient_data` when empty (never falls back to demo data) |
| AI Coach | Uses in-memory demo snapshot and labels responses as demonstration data | Uses server-verified `caller.uid` records and persisted coach history |

---

## Project Structure

```text
.
├── server.ts                       # Express entry point, API routes, Vite dev middleware
├── package.json                    # Scripts and Node/React dependencies
├── .env.example                    # Required environment variable names (no secrets)
├── firebase-applet-config.json     # Firebase client configuration (project/DB identifiers)
├── firebase-blueprint.json         # Firestore schema blueprint
├── firestore.rules                 # Per-UID Firestore security rules
├── server/
│   ├── firebaseServer.ts           # Server-side Firebase ID token verification & Firestore access
│   ├── googleHealthOAuth.ts        # Google Health API v4 OAuth 2.0, PKCE, encrypted tokens
│   ├── googleHealthSync.ts         # Read-only Google Health data import & provenance mapping
│   ├── mlEngine.ts                 # Pure-TS K-Means, Isolation Forest, personal & hybrid ML
│   ├── ragEngine.ts                # Structured RAG context builder ([1]–[6])
│   ├── geminiCoach.ts              # Server-side Gemini streaming client & safety prompt
│   ├── models/                     # Tracked JSON inference artifacts (5.8 MB total)
│   │   ├── manifest.json
│   │   └── variants/*.json         # 5 exported global model variant bundles
│   └── *.test.ts                   # Server unit, parity, OAuth, sync, and RAG tests
├── src/
│   ├── App.tsx                     # Top-level view routing and provider wiring
│   ├── components/
│   │   ├── LandingPage.tsx         # Marketing/overview page with 7-layer architecture diagram
│   │   ├── DashboardView.tsx       # Unified daily dashboard
│   │   ├── HealthWorkspaceSection.tsx # Recovery, sleep, activity, workouts, nutrition, profile views
│   │   ├── AnalyticsIntelligenceView.tsx # Baselines, charts, anomalies, date-range filters
│   │   ├── MlIntelligencePanel.tsx # Hybrid ML UI panel (calls POST /api/ml/insights)
│   │   ├── AiCoachView.tsx         # Grounded AI Coach chat & retrieval metadata view
│   │   ├── ConnectedDevicesView.tsx # Google Health connection & sync UI
│   │   ├── AuthView.tsx            # Firebase Authentication UI
│   │   └── SidebarLayout.tsx       # Workspace navigation shell
│   ├── contexts/
│   │   ├── AuthContext.tsx         # Firebase Auth & personal Firestore state
│   │   └── DemoDataContext.tsx     # Isolated in-memory Demo Mode state & CRUD
│   ├── services/firebase/          # Client SDK init, schema, repository, validation & tests
│   ├── types/                      # Shared health & ML TypeScript types
│   └── utils/                      # Recovery/strain formulas, analytics engine, demo store & tests
└── ml/                             # Isolated offline Python ML training workspace
    ├── download_datasets.py        # LifeSnaps / PMData downloader
    ├── schema.py                   # Canonical schema, units, physiological bounds
    ├── preprocessing.py            # Cleaning & feature extraction (excludes incompatible fields)
    ├── train_global_models.py      # K-Means, Global IF, Within-Person IF training
    ├── evaluation.py               # Holdout, cross-dataset, and perturbation evaluation
    ├── export_models.py            # JSON exporter + Python parity verification
    ├── run_pipeline.py             # End-to-end offline pipeline runner
    ├── model_math.py               # Reference scoring math matching server/mlEngine.ts
    ├── test_pipeline_unit.py       # Python stdlib unit tests
    ├── requirements.txt            # Python dependencies
    ├── artifacts/                  # Preprocessing & evaluation JSON reports
    └── exports/                    # Source manifests, JSON exports, and .joblib backups
```

---

## Installation and Setup

### Prerequisites

- **Node.js** 20+ (and `npm`)
- A **Firebase project** with Authentication and Cloud Firestore enabled
- A **Gemini API key** (for the AI Coach)
- Optional: **Google Health API v4 OAuth credentials** (for wearable sync)
- Optional: **Python 3.10+** (only if you want to re-run the offline training pipeline in `ml/`; not required to run FitWeb)

### 1. Install Dependencies

```bash
npm install
```

### 2. Configure Environment Variables

Copy `.env.example` to `.env` (or configure secrets in your hosting environment) and provide values for the required variables:

```bash
cp .env.example .env
```

| Variable Name | Purpose |
| --- | --- |
| `GEMINI_API_KEY1` / `GEMINI_API_KEY` | Server-side Gemini API key for the AI Coach (`GEMINI_API_KEY1` is checked first). |
| `APP_URL` | Base URL where the app is hosted (used for OAuth redirect/callback URLs). |
| `GOOGLE_HEALTH_CLIENT_ID` | Google Health API v4 OAuth 2.0 client ID (server-side only). |
| `GOOGLE_HEALTH_CLIENT_SECRET` | Google Health API v4 OAuth 2.0 client secret (server-side only). |
| `GOOGLE_HEALTH_TOKEN_ENCRYPTION_KEY` | Server-side key used to encrypt stored Google Health OAuth tokens. |

Never commit `.env`, API keys, OAuth client secrets, or tokens to version control.

### 3. Firebase Configuration

The client initializes Firebase from `firebase-applet-config.json`, and database access is restricted per user by `firestore.rules`. If you connect your own Firebase project, update `firebase-applet-config.json` with your web app config and deploy `firestore.rules`.

### 4. Run the Development Server

```bash
npm run dev
```

This starts the Express server with Vite middleware on `http://localhost:3000`.

### 5. Build, Type-Check, and Tests

```bash
npm run build      # Production frontend build (outputs to dist/)
npm run lint       # TypeScript check (tsc --noEmit)

# Run TypeScript unit, isolation, RAG, and Python-vs-TS ML parity tests
npx tsx --test \
  server/mlEngine.test.ts \
  server/ragEngine.test.ts \
  server/googleHealthOAuth.test.ts \
  server/googleHealthSync.test.ts \
  src/services/firebase/validation.test.ts \
  src/utils/*.test.ts
```

### 6. Optional: Offline ML Pipeline (`ml/`)

You do **not** need to run Python to use FitWeb—the exported JSON models are already stored in `server/models/`. To inspect or re-run offline training:

```bash
python3 -m venv ml/.venv
source ml/.venv/bin/activate
pip install -r ml/requirements.txt
python3 ml/test_pipeline_unit.py
python3 ml/run_pipeline.py
```

---

## Current Project Status

- **Completed:**
  - React/TypeScript web application with Landing Page, Dashboard, Recovery, Sleep, Activity, Workouts, Nutrition, Health Analytics, AI Coach, Connected Devices, Profile/Settings, and Auth views.
  - Firebase Authentication, per-UID Firestore collections, Security Rules, provenance tagging, and audit exclusion logic.
  - Google Health API v4 OAuth 2.0 and read-only sync backend pipeline.
  - Offline Global ML pipeline (`ml/`) trained on LifeSnaps and PMData, evaluated, and exported to `server/models/`.
  - Pure-TypeScript ML inference, Personal Intelligence, Hybrid Intelligence, `POST /api/ml/insights`, and Analytics UI integration.
  - Grounded Gemini AI Coach with 6-section RAG context (including validated ML outputs).
  - Unit tests, isolation tests, Python-vs-TS parity checks, TypeScript check (`tsc --noEmit`), and Vite production build passing.
- **Pending:**
  - End-to-end validation with physical Fitbit wearable hardware.
  - Real-world multi-day wearable data synchronization testing.
  - Final production deployment.

---

## Future Work

- Physical wearable validation (testing against real Fitbit hardware recordings).
- Real-world data synchronization testing across multiple days and edge cases.
- Final production deployment.

---

## Acknowledgements and Dataset Licenses

This project uses two public research datasets for offline model training and validation. FitWeb does **not** redistribute their raw datasets in the web runtime.

- **LifeSnaps** (CC BY 4.0)  
  Yfantidou, S., Constantinides, M., Spathis, D., Vakali, A., Quercia, D., & Kawsar, F. (2022). *LifeSnaps: a 4-month multi-modal dataset capturing unobtrusive snapshots of our lives in the wild.* Scientific Data (Nature Portfolio), 2022.  
  Source: Zenodo record `7229547` (`https://doi.org/10.5281/zenodo.7229547`).  
  License: **Creative Commons Attribution 4.0 International (CC BY 4.0)** — attribution required (`https://creativecommons.org/licenses/by/4.0/`).

- **PMData** (CC BY-NC 4.0)  
  Thambawita, V., Hicks, S. A., Borgli, H., Stensland, H. K., Jha, D., Svensen, M. K., et al. (2020). *PMData: A Sports Logging Dataset.* ACM MMSys 2020 / SimulaMet.  
  Source: OSF node `vx4bk` (`https://osf.io/vx4bk/`) and `https://datasets.simula.no/pmdata/`.  
  License: **Creative Commons Attribution-NonCommercial 4.0 International (CC BY-NC 4.0)** — **strictly non-commercial use only** (`https://creativecommons.org/licenses/by-nc/4.0/legalcode`).

*Disclaimer:* FitWeb is a student wellness analytics project. All scores, clustering results, anomaly flags, and AI Coach responses are statistical estimates for informational and fitness tracking purposes only—they are **not** medical diagnoses, clinical predictions, or medical advice.
