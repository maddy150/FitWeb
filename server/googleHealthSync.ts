import crypto from 'node:crypto';
import type {
  ActivityLogDoc,
  BodyMeasurementDoc,
  HealthMetricDoc,
  NutritionLogDoc,
  SleepRecordDoc,
  WorkoutCategory,
  WorkoutRecordDoc,
} from '../src/services/firebase/validation.ts';
import type {
  PersistedProvenanceOrigin,
  PersistedVerificationStatus,
} from '../src/types/health.ts';
import {
  calculateRecoveryScore,
  calculateSleepPerformance,
  calculateStrainScore,
} from '../src/utils/biometrics.ts';
import { shiftIsoDate } from '../src/utils/analyticsEngine.ts';
import type { AuthenticatedUserHealthStore } from './firebaseServer.ts';

export const GOOGLE_HEALTH_API_BASE = 'https://health.googleapis.com/v4';
export const MAX_ROLLUP_PAGE_SIZE = 90;
export const WEARABLE_FAMILY = 'users/me/dataSourceFamilies/google-wearables';
export const ALL_SOURCES_FAMILY = 'users/me/dataSourceFamilies/all-sources';

export const SCOPE_ACTIVITY =
  'https://www.googleapis.com/auth/googlehealth.activity_and_fitness.readonly';
export const SCOPE_HEALTH_METRICS =
  'https://www.googleapis.com/auth/googlehealth.health_metrics_and_measurements.readonly';
export const SCOPE_SLEEP = 'https://www.googleapis.com/auth/googlehealth.sleep.readonly';
export const SCOPE_NUTRITION =
  'https://www.googleapis.com/auth/googlehealth.nutrition.readonly';
export const SCOPE_SETTINGS =
  'https://www.googleapis.com/auth/googlehealth.settings.readonly';

export type GoogleHealthSourceCategory =
  | 'wearable'
  | 'phone'
  | 'manual_google_health'
  | 'scale_or_other'
  | 'unknown';

export type MetricAvailabilityStatus =
  | 'available'
  | 'empty'
  | 'missing_permission'
  | 'error';

export interface ObservedGoogleHealthDevice {
  key: string;
  displayName: string;
  manufacturer: string | null;
  model: string | null;
  formFactor: string | null;
  platform: string | null;
  sourceCategory: GoogleHealthSourceCategory;
  lastTimestamp: string | null;
  metricsObserved: string[];
}

export interface MetricSyncStatus {
  key:
    | 'steps'
    | 'calories_burned'
    | 'active_minutes'
    | 'heart_rate'
    | 'resting_heart_rate'
    | 'hrv'
    | 'sleep'
    | 'workouts'
    | 'weight'
    | 'body_fat'
    | 'nutrition'
    | 'paired_devices';
  label: string;
  endpoint: string;
  requiredScope: string;
  status: MetricAvailabilityStatus;
  retrievedCount: number;
  wearableCount: number;
  otherSourceCount: number;
  manualGoogleHealthCount: number;
  note: string;
}

export interface GoogleHealthSyncWriteCounts {
  retrievedTotal: number;
  created: number;
  updated: number;
  unchanged: number;
  skippedManual: number;
  byCollection: {
    healthMetrics: { created: number; updated: number; skippedManual: number; unchanged: number };
    sleepRecords: { created: number; updated: number; skippedManual: number; unchanged: number };
    activityLogs: { created: number; updated: number; skippedManual: number; unchanged: number };
    workouts: { created: number; updated: number; skippedManual: number; unchanged: number };
    nutritionLogs: { created: number; updated: number; skippedManual: number; unchanged: number };
    bodyMeasurements: { created: number; updated: number; skippedManual: number; unchanged: number };
  };
}

export interface GoogleHealthSyncReport {
  success: boolean;
  syncedAt: string | null;
  startDate: string;
  endDate: string;
  windowDays: number;
  timeZone: string;
  refreshedAccessToken: boolean;
  availableMetrics: string[];
  unavailableMetrics: string[];
  missingPermissionMetrics: string[];
  metricStatuses: MetricSyncStatus[];
  provenanceSummary: {
    wearableRecords: number;
    otherGoogleHealthRecords: number;
    manualGoogleHealthRecords: number;
    distinctDevicesObserved: number;
  };
  devicesObserved: ObservedGoogleHealthDevice[];
  pairedDevicesSupported: boolean;
  pairedDevicesNote: string;
  writeCounts: GoogleHealthSyncWriteCounts;
  warnings: string[];
  errors: string[];
}

export interface FirestoreSyncWritePlan {
  healthMetrics: Array<{ docId: string; mode: 'create' | 'update'; data: HealthMetricDoc }>;
  sleepRecords: Array<{ docId: string; mode: 'create' | 'update'; data: SleepRecordDoc }>;
  activityLogs: Array<{ docId: string; mode: 'create' | 'update'; data: ActivityLogDoc }>;
  workouts: Array<{ docId: string; mode: 'create' | 'update'; data: WorkoutRecordDoc }>;
  nutritionLogs: Array<{ docId: string; mode: 'create' | 'update'; data: NutritionLogDoc }>;
  bodyMeasurements: Array<{ docId: string; mode: 'create' | 'update'; data: BodyMeasurementDoc }>;
  counts: GoogleHealthSyncWriteCounts;
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

interface GoogleDataSourceRaw {
  device?: {
    displayName?: string;
    manufacturer?: string;
    model?: string;
    formFactor?: string;
  };
  application?: {
    packageName?: string;
    displayName?: string;
  };
  platform?: string;
  recordingMethod?: string;
}

interface CivilDateTimeObj {
  date?: { year?: number; month?: number; day?: number };
  time?: { hours?: number; minutes?: number; seconds?: number };
}

interface RawRollupDataPoint {
  startTime?: CivilDateTimeObj | string;
  endTime?: CivilDateTimeObj | string;
  dataSource?: GoogleDataSourceRaw;
  steps?: { countSum?: string | number };
  totalCalories?: { kcalSum?: number };
  activeMinutes?: {
    activeMinutesRollupByActivityLevel?: Array<{
      activityLevelType?: string;
      totalDuration?: string;
    }>;
  };
  heartRate?: {
    beatsPerMinuteAvg?: number;
    beatsPerMinuteMin?: number;
    beatsPerMinuteMax?: number;
  };
}

interface RawDataPoint {
  name?: string;
  dataSource?: GoogleDataSourceRaw;
  dailyRestingHeartRate?: {
    date?: string | { year?: number; month?: number; day?: number };
    beatsPerMinute?: string | number;
    metadata?: { calculationMethod?: string };
  };
  dailyHeartRateVariability?: {
    date?: string | { year?: number; month?: number; day?: number };
    averageHeartRateVariabilityMilliseconds?: number;
    nonRemHeartRateBeatsPerMinute?: number;
    entropy?: number;
  };
  weight?: {
    sampleTime?: {
      civilTime?: string | CivilDateTimeObj;
      physicalTime?: string;
      utcOffset?: string;
    };
    weightGrams?: string | number;
    notes?: string;
  };
  bodyFat?: {
    sampleTime?: {
      civilTime?: string | CivilDateTimeObj;
      physicalTime?: string;
      utcOffset?: string;
    };
    percentage?: number;
    bodyFatPercentage?: number;
  };
  sleep?: {
    interval?: {
      startTime?: string;
      civilStartTime?: string | CivilDateTimeObj;
      startUtcOffset?: string;
      endTime?: string;
      civilEndTime?: string | CivilDateTimeObj;
      endUtcOffset?: string;
    };
    type?: string;
    stages?: Array<{
      startTime?: string;
      endTime?: string;
      type?: string;
    }>;
    summary?: {
      stagesSummary?: Array<{
        stage?: string;
        totalDuration?: string;
        segmentCount?: number;
      }>;
    };
  };
  exercise?: {
    interval?: {
      startTime?: string;
      civilStartTime?: string | CivilDateTimeObj;
      startUtcOffset?: string;
      endTime?: string;
      civilEndTime?: string | CivilDateTimeObj;
      endUtcOffset?: string;
    };
    exerciseType?: string;
    activeDuration?: string;
    metricsSummary?: {
      caloriesKcal?: number;
      steps?: string | number;
      activeZoneMinutes?: number | string;
      averageHeartRateBeatsPerMinute?: number;
      heartRateZoneDurations?: {
        lightTime?: string;
        moderateTime?: string;
        vigorousTime?: string;
        peakTime?: string;
      };
      timeInHeartRateZones?: Array<{
        zone?: string;
        zoneType?: string;
        duration?: string;
        totalDuration?: string;
      }>;
    };
    exerciseMetadata?: {
      notes?: string;
      title?: string;
    };
  };
  nutritionLog?: {
    interval?: {
      startTime?: string;
      civilStartTime?: string | CivilDateTimeObj;
      startUtcOffset?: string;
      endTime?: string;
      civilEndTime?: string | CivilDateTimeObj;
      endUtcOffset?: string;
    };
    energy?: { kcal?: number; kilocalories?: number };
    totalCarbohydrate?: { grams?: number };
    totalFat?: { grams?: number };
    protein?: { grams?: number };
    nutrients?:
      | Array<{
          nutrient?: string;
          quantity?: {
            grams?: number;
            milligrams?: number;
            micrograms?: number;
            kcal?: number;
            kilocalories?: number;
          };
        }>
      | Record<string, { grams?: number; kcal?: number }>;
  };
  hydrationLog?: {
    interval?: {
      startTime?: string;
      civilStartTime?: string | CivilDateTimeObj;
      startUtcOffset?: string;
      endTime?: string;
      civilEndTime?: string | CivilDateTimeObj;
      endUtcOffset?: string;
    };
    amountConsumed?: {
      milliliters?: number;
    };
  };
}

class GoogleHealthApiCallError extends Error {
  statusCode: number;
  code: string;
  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

const DATE_RE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

export function validateIanaTimeZone(raw?: string): string {
  const candidate = typeof raw === 'string' && raw.trim() ? raw.trim() : 'UTC';
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: candidate }).format(new Date());
    return candidate;
  } catch {
    return 'UTC';
  }
}

export function getLocalIsoDate(date: Date, timeZone: string): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date);
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch {
    // fallback below
  }
  return date.toISOString().slice(0, 10);
}

export function resolveSyncWindow(input: {
  days?: number;
  startDate?: string;
  endDate?: string;
  timeZone?: string;
  now?: Date;
}): { startDate: string; endDate: string; windowDays: number; timeZone: string } {
  const timeZone = validateIanaTimeZone(input.timeZone);
  const todayLocal = getLocalIsoDate(input.now ?? new Date(), timeZone);

  if (
    input.startDate &&
    input.endDate &&
    DATE_RE.test(input.startDate) &&
    DATE_RE.test(input.endDate) &&
    input.startDate <= input.endDate
  ) {
    const startMs = Date.parse(`${input.startDate}T00:00:00Z`);
    const endMs = Date.parse(`${input.endDate}T00:00:00Z`);
    const rawDays = Math.floor((endMs - startMs) / 86_400_000) + 1;
    const clampedDays = clamp(rawDays, 1, 90);
    const effectiveStart =
      rawDays > 90 ? shiftIsoDate(input.endDate, -(clampedDays - 1)) : input.startDate;
    return {
      startDate: effectiveStart,
      endDate: input.endDate,
      windowDays: clampedDays,
      timeZone,
    };
  }

  const days = clamp(Math.round(Number(input.days) || 14), 1, 90);
  const endDate = todayLocal;
  const startDate = shiftIsoDate(endDate, -(days - 1));
  return { startDate, endDate, windowDays: days, timeZone };
}

export function chunkDateRange(
  startDate: string,
  endDate: string,
  maxDaysPerChunk = 14
): Array<{ startDate: string; endDate: string }> {
  const chunks: Array<{ startDate: string; endDate: string }> = [];
  let cursor = startDate;
  while (cursor <= endDate) {
    const candidateEnd = shiftIsoDate(cursor, maxDaysPerChunk - 1);
    const chunkEnd = candidateEnd <= endDate ? candidateEnd : endDate;
    chunks.push({ startDate: cursor, endDate: chunkEnd });
    cursor = shiftIsoDate(chunkEnd, 1);
  }
  return chunks;
}

function parseIsoDateParts(dateStr: string): { year: number; month: number; day: number } {
  const [y, m, d] = dateStr.split('-').map(Number);
  return { year: y, month: m, day: d };
}

export function formatCivilDateFromObject(
  val: string | { year?: number; month?: number; day?: number } | CivilDateTimeObj | undefined
): string | null {
  if (!val) return null;
  if (typeof val === 'string') {
    if (DATE_RE.test(val)) return val;
    if (/^[0-9]{4}-[0-9]{2}-[0-9]{2}T/.test(val)) return val.slice(0, 10);
    return null;
  }
  const dateObj = 'date' in val && val.date ? val.date : (val as { year?: number; month?: number; day?: number });
  if (dateObj.year && dateObj.month && dateObj.day) {
    return `${String(dateObj.year).padStart(4, '0')}-${String(dateObj.month).padStart(2, '0')}-${String(dateObj.day).padStart(2, '0')}`;
  }
  return null;
}

export function parseUtcOffsetToSeconds(offset: string | undefined): number | null {
  if (!offset) return null;
  const trimmed = offset.trim();
  // Google Health API v4 protobuf Duration format: "0s", "-14400s", "19800s", "19800.0s"
  const durMatch = /^([+-]?\d+(?:\.\d+)?)s$/i.exec(trimmed);
  if (durMatch) {
    const secs = Math.round(Number(durMatch[1]));
    if (!Number.isFinite(secs) || secs < -43200 || secs > 50400) return null;
    return secs;
  }
  // ISO offset format: "+05:30", "-05:00", "+00:00:00"
  const m = /^([+-])(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(trimmed);
  if (!m) return null;
  const sign = m[1] === '-' ? -1 : 1;
  const hours = Number(m[2]);
  const mins = Number(m[3]);
  const secs = Number(m[4] ?? 0);
  if (hours > 14 || mins >= 60 || secs >= 60) return null;
  const total = sign * (hours * 3600 + mins * 60 + secs);
  return total >= -43200 && total <= 50400 ? total : null;
}

export function formatCivilTimestampToIso(
  val: string | CivilDateTimeObj | { year?: number; month?: number; day?: number } | undefined
): string | null {
  if (!val) return null;
  if (typeof val === 'string') return val;
  const dateStr = formatCivilDateFromObject(val);
  if (!dateStr) return null;
  const timeObj = 'time' in val && val.time ? val.time : undefined;
  if (
    timeObj &&
    (timeObj.hours !== undefined ||
      timeObj.minutes !== undefined ||
      timeObj.seconds !== undefined)
  ) {
    const hh = String(timeObj.hours ?? 0).padStart(2, '0');
    const mm = String(timeObj.minutes ?? 0).padStart(2, '0');
    const ss = String(timeObj.seconds ?? 0).padStart(2, '0');
    return `${dateStr}T${hh}:${mm}:${ss}`;
  }
  return dateStr;
}

export function toLocalDateFromTimestamp(
  timestampInput:
    | string
    | CivilDateTimeObj
    | { year?: number; month?: number; day?: number }
    | undefined,
  utcOffsetStr: string | undefined,
  fallbackTimeZone: string
): string | null {
  if (!timestampInput) return null;
  if (typeof timestampInput !== 'string') {
    return formatCivilDateFromObject(timestampInput);
  }
  // If already a civil string without Z/offset like "2026-12-10T23:15:00"
  const tail = timestampInput.slice(19);
  if (
    /^[0-9]{4}-[0-9]{2}-[0-9]{2}T/.test(timestampInput) &&
    !/(?:Z|[+-]\d{2}:?\d{2})$/i.test(tail)
  ) {
    return timestampInput.slice(0, 10);
  }
  if (DATE_RE.test(timestampInput)) {
    return timestampInput;
  }
  const ms = Date.parse(timestampInput);
  if (!Number.isFinite(ms)) return null;

  const offsetSec = parseUtcOffsetToSeconds(utcOffsetStr);
  if (offsetSec !== null) {
    return new Date(ms + offsetSec * 1000).toISOString().slice(0, 10);
  }
  return getLocalIsoDate(new Date(ms), fallbackTimeZone);
}

export function parseGoogleDurationSeconds(duration: string | undefined): number {
  if (!duration || typeof duration !== 'string') return 0;
  const match = /^(-?\d+(?:\.\d+)?)s$/.exec(duration.trim());
  if (!match) return 0;
  const val = Number(match[1]);
  return Number.isFinite(val) ? Math.max(0, val) : 0;
}

export function classifyGoogleHealthDataSource(
  dataSource: GoogleDataSourceRaw | undefined
): {
  category: GoogleHealthSourceCategory;
  deviceLabel: string;
  manufacturer: string | null;
  model: string | null;
  formFactor: string | null;
  platform: string | null;
} {
  const formFactor = dataSource?.device?.formFactor?.toUpperCase() ?? null;
  const recordingMethod = dataSource?.recordingMethod?.toUpperCase() ?? '';
  const platform = dataSource?.platform?.toUpperCase() ?? null;
  const displayName =
    dataSource?.device?.displayName?.trim() ||
    [dataSource?.device?.manufacturer, dataSource?.device?.model]
      .filter(Boolean)
      .join(' ')
      .trim() ||
    dataSource?.application?.displayName?.trim() ||
    (platform ? `Google Health (${platform})` : 'Google Health Source');

  const isManual =
    recordingMethod.includes('MANUAL') || recordingMethod.includes('USER_ENTERED');
  const isWearableForm =
    formFactor === 'WATCH' ||
    formFactor === 'FITNESS_BAND' ||
    formFactor === 'RING' ||
    formFactor === 'WEARABLE' ||
    formFactor === 'CHEST_STRAP' ||
    formFactor === 'HEADSET';
  const isPhoneForm =
    formFactor === 'SMARTPHONE' || formFactor === 'PHONE' || formFactor === 'TABLET';
  const isScaleOrOther = formFactor === 'SCALE' || formFactor === 'UNKNOWN' || Boolean(formFactor);

  let category: GoogleHealthSourceCategory = 'unknown';
  if (isManual) {
    category = 'manual_google_health';
  } else if (isWearableForm) {
    category = 'wearable';
  } else if (isPhoneForm) {
    category = 'phone';
  } else if (isScaleOrOther || dataSource?.application?.packageName) {
    category = 'scale_or_other';
  }

  return {
    category,
    deviceLabel: displayName,
    manufacturer: dataSource?.device?.manufacturer?.trim() || null,
    model: dataSource?.device?.model?.trim() || null,
    formFactor,
    platform,
  };
}

function formatSourceDetail(text: string): string {
  return text.trim().slice(0, 120);
}

function resolveSyncedProvenance(category: GoogleHealthSourceCategory): {
  provenanceOrigin: PersistedProvenanceOrigin;
  verificationStatus: PersistedVerificationStatus;
} {
  switch (category) {
    case 'wearable':
      return {
        provenanceOrigin: 'google_health_wearable',
        verificationStatus: 'verified_wearable',
      };
    case 'manual_google_health':
      return {
        provenanceOrigin: 'google_health_manual',
        verificationStatus: 'user_logged',
      };
    case 'phone':
      return {
        provenanceOrigin: 'google_health_phone',
        verificationStatus: 'imported_non_wearable',
      };
    default:
      return {
        provenanceOrigin: 'google_health_other',
        verificationStatus: 'imported_non_wearable',
      };
  }
}

function recordObservedDevice(
  deviceMap: Map<string, ObservedGoogleHealthDevice>,
  dataSource: GoogleDataSourceRaw | undefined,
  metricName: string,
  timestampIso: string | null
) {
  if (!dataSource) return;
  const classified = classifyGoogleHealthDataSource(dataSource);
  const key = [
    classified.category,
    classified.deviceLabel,
    classified.formFactor ?? '',
    classified.platform ?? '',
  ].join('|');

  const existing = deviceMap.get(key);
  if (!existing) {
    deviceMap.set(key, {
      key,
      displayName: classified.deviceLabel,
      manufacturer: classified.manufacturer,
      model: classified.model,
      formFactor: classified.formFactor,
      platform: classified.platform,
      sourceCategory: classified.category,
      lastTimestamp: timestampIso,
      metricsObserved: [metricName],
    });
    return;
  }
  if (!existing.metricsObserved.includes(metricName)) {
    existing.metricsObserved.push(metricName);
  }
  if (timestampIso && (!existing.lastTimestamp || timestampIso > existing.lastTimestamp)) {
    existing.lastTimestamp = timestampIso;
  }
}

async function performGoogleHealthRequest(params: {
  url: string;
  method: 'GET' | 'POST';
  body?: unknown;
  getToken: () => string;
  onUnauthorizedRefresh?: (failedToken: string) => Promise<string | null>;
  fetchFn: FetchLike;
}): Promise<Record<string, unknown>> {
  let attempt = 0;
  let token = params.getToken();

  while (attempt < 2) {
    attempt += 1;
    let response: Response;
    try {
      response = await params.fetchFn(params.url, {
        method: params.method,
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
          ...(params.body ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(params.body ? { body: JSON.stringify(params.body) } : {}),
      });
    } catch (err) {
      throw new GoogleHealthApiCallError(
        502,
        'NETWORK_ERROR',
        `Network error calling Google Health API: ${err instanceof Error ? err.message : 'Unknown error'}`
      );
    }

    const rawText = await response.text();
    let parsed: Record<string, unknown> = {};
    try {
      parsed = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : {};
    } catch {
      throw new GoogleHealthApiCallError(
        response.status >= 400 ? response.status : 502,
        'INVALID_JSON',
        `Non-JSON response from Google Health API (HTTP ${response.status}).`
      );
    }

    if (response.ok) {
      return parsed;
    }

    if (response.status === 401 && attempt === 1 && params.onUnauthorizedRefresh) {
      const refreshed = await params.onUnauthorizedRefresh(token);
      if (refreshed) {
        token = refreshed;
        continue;
      }
    }

    const apiError = (parsed['error'] ?? {}) as { message?: string; status?: string };
    const code =
      response.status === 401
        ? 'UNAUTHORIZED'
        : response.status === 403
        ? 'INSUFFICIENT_PERMISSION'
        : response.status === 429
        ? 'RATE_LIMITED'
        : apiError.status || 'GOOGLE_HEALTH_API_ERROR';

    throw new GoogleHealthApiCallError(
      response.status,
      code,
      apiError.message || `Google Health API returned HTTP ${response.status}.`
    );
  }

  throw new GoogleHealthApiCallError(401, 'UNAUTHORIZED', 'Google Health token rejected.');
}

async function fetchPaginatedGetDataPoints(params: {
  path: string;
  filter: string;
  pageSize: number;
  getToken: () => string;
  onUnauthorizedRefresh?: (failedToken: string) => Promise<string | null>;
  fetchFn: FetchLike;
}): Promise<RawDataPoint[]> {
  const all: RawDataPoint[] = [];
  let pageToken: string | undefined;
  let pages = 0;

  do {
    pages += 1;
    const qs = new URLSearchParams({
      filter: params.filter,
      pageSize: String(params.pageSize),
    });
    if (pageToken) {
      qs.set('pageToken', pageToken);
    }
    const url = `${GOOGLE_HEALTH_API_BASE}${params.path}?${qs.toString()}`;
    const payload = await performGoogleHealthRequest({
      url,
      method: 'GET',
      getToken: params.getToken,
      onUnauthorizedRefresh: params.onUnauthorizedRefresh,
      fetchFn: params.fetchFn,
    });

    const points = Array.isArray(payload['dataPoints'])
      ? (payload['dataPoints'] as RawDataPoint[])
      : [];
    all.push(...points);
    pageToken = typeof payload['nextPageToken'] === 'string' && payload['nextPageToken']
      ? payload['nextPageToken']
      : undefined;
  } while (pageToken && pages < 25);

  return all;
}

async function fetchPaginatedRollup(params: {
  dataTypeSlug: string;
  startDate: string;
  endDate: string;
  dataSourceFamily: string;
  maxDaysPerChunk: number;
  getToken: () => string;
  onUnauthorizedRefresh?: (failedToken: string) => Promise<string | null>;
  fetchFn: FetchLike;
}): Promise<RawRollupDataPoint[]> {
  const chunks = chunkDateRange(params.startDate, params.endDate, params.maxDaysPerChunk);
  const all: RawRollupDataPoint[] = [];

  for (const chunk of chunks) {
    const startParts = parseIsoDateParts(chunk.startDate);
    const endExclusiveDate = shiftIsoDate(chunk.endDate, 1);
    const endParts = parseIsoDateParts(endExclusiveDate);

    let pageToken: string | undefined;
    let pages = 0;
    do {
      pages += 1;
      const url = `${GOOGLE_HEALTH_API_BASE}/users/me/dataTypes/${params.dataTypeSlug}/dataPoints:dailyRollUp`;
      const payload = await performGoogleHealthRequest({
        url,
        method: 'POST',
        body: {
          range: {
            start: { date: startParts, time: { hours: 0, minutes: 0, seconds: 0 } },
            end: { date: endParts, time: { hours: 0, minutes: 0, seconds: 0 } },
          },
          windowSizeDays: 1,
          pageSize: MAX_ROLLUP_PAGE_SIZE,
          dataSourceFamily: params.dataSourceFamily,
          ...(pageToken ? { pageToken } : {}),
        },
        getToken: params.getToken,
        onUnauthorizedRefresh: params.onUnauthorizedRefresh,
        fetchFn: params.fetchFn,
      });

      const points = Array.isArray(payload['rollupDataPoints'])
        ? (payload['rollupDataPoints'] as RawRollupDataPoint[])
        : [];
      all.push(...points);
      pageToken = typeof payload['nextPageToken'] === 'string' && payload['nextPageToken']
        ? payload['nextPageToken']
        : undefined;
    } while (pageToken && pages < 25);
  }

  return all;
}

function mapExerciseCategory(rawType: string | undefined): WorkoutCategory {
  const upper = (rawType ?? '').toUpperCase();
  if (upper.includes('RUN') || upper.includes('JOG') || upper.includes('TREADMILL') || upper.includes('WALK')) {
    return 'Running';
  }
  if (upper.includes('CYCL') || upper.includes('BIK') || upper.includes('SPIN')) {
    return 'Cycling';
  }
  if (upper.includes('STRENGTH') || upper.includes('WEIGHT') || upper.includes('CORE')) {
    return 'Strength';
  }
  if (upper.includes('HIIT') || upper.includes('INTERVAL') || upper.includes('CIRCUIT')) {
    return 'HIIT';
  }
  if (upper.includes('YOGA') || upper.includes('MOBIL') || upper.includes('STRETCH') || upper.includes('PILATES')) {
    return 'Mobility';
  }
  if (upper.includes('ROW')) {
    return 'Rowing';
  }
  return 'Other';
}

function formatExerciseTitle(rawType: string | undefined, explicitTitle?: string): string {
  const cleanExplicit = explicitTitle?.trim();
  if (cleanExplicit) return cleanExplicit.slice(0, 100);
  const raw = (rawType ?? 'Exercise').replace(/_/g, ' ').toLowerCase();
  const titled = raw.replace(/\b\w/g, (c) => c.toUpperCase());
  return titled.slice(0, 100) || 'Google Health Exercise';
}

function extractHrZones(
  summary: NonNullable<RawDataPoint['exercise']>['metricsSummary'] | undefined
): { z1: number; z2: number; z3: number; z4: number; z5: number; hasZones: boolean } {
  const hrZoneDurations = summary?.heartRateZoneDurations;
  if (hrZoneDurations) {
    const z1 = Math.round(parseGoogleDurationSeconds(hrZoneDurations.lightTime) / 60);
    const z2 = Math.round(parseGoogleDurationSeconds(hrZoneDurations.moderateTime) / 60);
    const z4 = Math.round(parseGoogleDurationSeconds(hrZoneDurations.vigorousTime) / 60);
    const z5 = Math.round(parseGoogleDurationSeconds(hrZoneDurations.peakTime) / 60);
    if (z1 + z2 + z4 + z5 > 0) {
      return { z1, z2, z3: 0, z4, z5, hasZones: true };
    }
  }

  const zonesRaw = summary?.timeInHeartRateZones;
  if (!Array.isArray(zonesRaw) || zonesRaw.length === 0) {
    return { z1: 0, z2: 0, z3: 0, z4: 0, z5: 0, hasZones: false };
  }
  let z1 = 0;
  let z2 = 0;
  let z3 = 0;
  let z4 = 0;
  let z5 = 0;
  for (const item of zonesRaw) {
    const mins = Math.round(parseGoogleDurationSeconds(item.duration ?? item.totalDuration) / 60);
    const label = (item.zone ?? item.zoneType ?? '').toUpperCase();
    if (label.includes('PEAK') || label.includes('ZONE_5') || label.includes('MAXIMUM')) {
      z5 += mins;
    } else if (label.includes('VIGOROUS') || label.includes('CARDIO') || label.includes('ZONE_4')) {
      z4 += mins;
    } else if (label.includes('MODERATE') || label.includes('ZONE_3')) {
      z3 += mins;
    } else if (label.includes('FAT_BURN') || label.includes('ZONE_2')) {
      z2 += mins;
    } else {
      z1 += mins;
    }
  }
  const hasZones = z1 + z2 + z3 + z4 + z5 > 0;
  return { z1, z2, z3, z4, z5, hasZones };
}

function extractNutritionMacros(
  nl: NonNullable<RawDataPoint['nutritionLog']>
): { calories: number; proteinGrams: number; carbsGrams: number; fatGrams: number } {
  let calories = Number(nl.energy?.kcal ?? nl.energy?.kilocalories ?? NaN);
  let proteinGrams = Number(nl.protein?.grams ?? NaN);
  let carbsGrams = Number(nl.totalCarbohydrate?.grams ?? NaN);
  let fatGrams = Number(nl.totalFat?.grams ?? NaN);

  if (Array.isArray(nl.nutrients)) {
    for (const entry of nl.nutrients) {
      const code = (entry.nutrient ?? '').toUpperCase();
      const q = entry.quantity;
      if (!q) continue;
      const gramsVal =
        typeof q.grams === 'number'
          ? q.grams
          : typeof q.milligrams === 'number'
          ? q.milligrams / 1000
          : typeof q.micrograms === 'number'
          ? q.micrograms / 1_000_000
          : NaN;
      const kcalVal =
        typeof q.kcal === 'number'
          ? q.kcal
          : typeof q.kilocalories === 'number'
          ? q.kilocalories
          : NaN;

      if ((code === 'ENERGY' || code === 'CALORIES') && !Number.isFinite(calories) && Number.isFinite(kcalVal)) {
        calories = kcalVal;
      } else if (code === 'PROTEIN' && !Number.isFinite(proteinGrams) && Number.isFinite(gramsVal)) {
        proteinGrams = gramsVal;
      } else if (
        (code === 'TOTAL_CARBOHYDRATE' || code === 'CARBOHYDRATES' || code === 'CARBOHYDRATE') &&
        !Number.isFinite(carbsGrams) &&
        Number.isFinite(gramsVal)
      ) {
        carbsGrams = gramsVal;
      } else if ((code === 'TOTAL_FAT' || code === 'FAT') && !Number.isFinite(fatGrams) && Number.isFinite(gramsVal)) {
        fatGrams = gramsVal;
      }
    }
  } else if (nl.nutrients && typeof nl.nutrients === 'object') {
    const map = nl.nutrients as Record<string, { grams?: number; kcal?: number }>;
    if (!Number.isFinite(calories) && typeof map['energy']?.kcal === 'number') {
      calories = map['energy'].kcal;
    }
    if (!Number.isFinite(proteinGrams) && typeof map['protein']?.grams === 'number') {
      proteinGrams = map['protein'].grams;
    }
    if (!Number.isFinite(carbsGrams) && typeof map['totalCarbohydrate']?.grams === 'number') {
      carbsGrams = map['totalCarbohydrate'].grams;
    }
    if (!Number.isFinite(fatGrams) && typeof map['totalFat']?.grams === 'number') {
      fatGrams = map['totalFat'].grams;
    }
  }

  return {
    calories: Number.isFinite(calories) ? Math.max(0, Math.round(calories)) : 0,
    proteinGrams: Number.isFinite(proteinGrams) ? Math.max(0, Math.round(proteinGrams)) : 0,
    carbsGrams: Number.isFinite(carbsGrams) ? Math.max(0, Math.round(carbsGrams)) : 0,
    fatGrams: Number.isFinite(fatGrams) ? Math.max(0, Math.round(fatGrams)) : 0,
  };
}

function buildWorkoutDeterministicId(resourceName: string | undefined, fallbackKey: string): string {
  const digest = crypto
    .createHash('sha256')
    .update(resourceName || fallbackKey)
    .digest('hex')
    .slice(0, 24);
  return `gh_ex_${digest}`;
}

function mapSleepStageCounts(sleepObj: NonNullable<RawDataPoint['sleep']>): {
  deepMinutes: number;
  remMinutes: number;
  lightMinutes: number;
  awakeMinutes: number;
  asleepDurationMinutes: number;
  hasStages: boolean;
} {
  let deep = 0;
  let rem = 0;
  let light = 0;
  let awake = 0;
  let asleepOnly = 0;

  if (Array.isArray(sleepObj.summary?.stagesSummary) && sleepObj.summary.stagesSummary.length > 0) {
    for (const s of sleepObj.summary.stagesSummary) {
      const mins = Math.round(parseGoogleDurationSeconds(s.totalDuration) / 60);
      const stage = (s.stage ?? '').toUpperCase();
      if (stage === 'DEEP') deep += mins;
      else if (stage === 'REM') rem += mins;
      else if (stage === 'LIGHT') light += mins;
      else if (stage === 'AWAKE' || stage === 'RESTLESS') awake += mins;
      else if (stage === 'ASLEEP') asleepOnly += mins;
    }
  } else if (Array.isArray(sleepObj.stages) && sleepObj.stages.length > 0) {
    for (const seg of sleepObj.stages) {
      const startMs = typeof seg.startTime === 'string' ? Date.parse(seg.startTime) : NaN;
      const endMs = typeof seg.endTime === 'string' ? Date.parse(seg.endTime) : NaN;
      if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) continue;
      const mins = Math.round((endMs - startMs) / 60_000);
      const st = (seg.type ?? '').toUpperCase();
      if (st === 'DEEP') deep += mins;
      else if (st === 'REM') rem += mins;
      else if (st === 'LIGHT') light += mins;
      else if (st === 'AWAKE' || st === 'RESTLESS') awake += mins;
      else if (st === 'ASLEEP') asleepOnly += mins;
    }
  }

  const stageSum = deep + rem + light;
  const hasStages = sleepObj.type?.toUpperCase() === 'STAGES' || stageSum > 0;
  if (
    !hasStages &&
    asleepOnly === 0 &&
    typeof sleepObj.interval?.startTime === 'string' &&
    typeof sleepObj.interval?.endTime === 'string'
  ) {
    const startMs = Date.parse(sleepObj.interval.startTime);
    const endMs = Date.parse(sleepObj.interval.endTime);
    if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs) {
      asleepOnly = Math.max(0, Math.round((endMs - startMs) / 60_000) - awake);
    }
  }

  return {
    deepMinutes: hasStages ? clamp(deep, 0, 600) : 0,
    remMinutes: hasStages ? clamp(rem, 0, 600) : 0,
    lightMinutes: hasStages ? clamp(light, 0, 900) : 0,
    awakeMinutes: clamp(awake, 0, 480),
    asleepDurationMinutes: clamp(hasStages ? stageSum : asleepOnly, 0, 1440),
    hasStages,
  };
}

export async function runGoogleHealthApiSync(params: {
  uid: string;
  initialAccessToken: string;
  grantedScopes: string[];
  existingStore: AuthenticatedUserHealthStore;
  days?: number;
  startDate?: string;
  endDate?: string;
  timeZone?: string;
  refreshedAccessTokenInitially?: boolean;
  onUnauthorizedRefresh?: () => Promise<{ accessToken: string; grantedScopes: string[] } | null>;
  fetchFn?: FetchLike;
  now?: Date;
}): Promise<{ report: GoogleHealthSyncReport; writePlan: FirestoreSyncWritePlan }> {
  const fetchFn = params.fetchFn ?? fetch;
  let currentToken = params.initialAccessToken;
  let grantedScopes = [...params.grantedScopes];
  let refreshedAccessToken = Boolean(params.refreshedAccessTokenInitially);

  const windowInfo = resolveSyncWindow({
    days: params.days,
    startDate: params.startDate,
    endDate: params.endDate,
    timeZone: params.timeZone,
    now: params.now,
  });

  let inFlightRefresh: Promise<string | null> | null = null;
  const failedRefreshTokens = new Set<string>();
  const refreshOnce = async (failedToken: string): Promise<string | null> => {
    if (!params.onUnauthorizedRefresh) return null;
    if (failedToken !== currentToken) {
      return currentToken;
    }
    if (failedRefreshTokens.has(failedToken)) {
      return null;
    }
    if (inFlightRefresh) {
      return inFlightRefresh;
    }
    inFlightRefresh = (async () => {
      try {
        const res = await params.onUnauthorizedRefresh!();
        if (!res?.accessToken) {
          failedRefreshTokens.add(failedToken);
          return null;
        }
        currentToken = res.accessToken;
        if (Array.isArray(res.grantedScopes) && res.grantedScopes.length > 0) {
          grantedScopes = res.grantedScopes;
        }
        refreshedAccessToken = true;
        return currentToken;
      } catch {
        failedRefreshTokens.add(failedToken);
        return null;
      } finally {
        inFlightRefresh = null;
      }
    })();
    return inFlightRefresh;
  };

  const hasScope = (scope: string) => grantedScopes.includes(scope);
  const isDateInWindow = (d: string | null): d is string =>
    Boolean(d && DATE_RE.test(d) && d >= windowInfo.startDate && d <= windowInfo.endDate);

  const civilStart = `${windowInfo.startDate}T00:00:00`;
  const civilEndExclusive = `${shiftIsoDate(windowInfo.endDate, 1)}T00:00:00`;
  const dateEndExclusive = shiftIsoDate(windowInfo.endDate, 1);

  const metricStatuses: MetricSyncStatus[] = [];
  const deviceMap = new Map<string, ObservedGoogleHealthDevice>();
  const warnings: string[] = [];
  const errors: string[] = [];

  // Per-date accumulators (storing only real retrieved values, never inventing missing ones)
  const dailySteps = new Map<string, { steps: number; fromWearable: boolean }>();
  const dailyCalories = new Map<string, { kcal: number; fromWearable: boolean }>();
  const dailyActiveMin = new Map<string, { minutes: number; fromWearable: boolean }>();
  const dailyHrNotes = new Map<string, { avg: number; min: number; max: number; wearable: boolean }>();

  const dailyRhr = new Map<string, { rhrBpm: number; sourceCat: GoogleHealthSourceCategory; detail: string }>();
  const dailyHrv = new Map<string, { hrvMs: number; sourceCat: GoogleHealthSourceCategory; detail: string }>();

  const dailySleep = new Map<
    string,
    {
      deepMinutes: number;
      remMinutes: number;
      lightMinutes: number;
      awakeMinutes: number;
      sleepActualMinutes: number;
      efficiencyPct: number;
      hasStages: boolean;
      sourceCat: GoogleHealthSourceCategory;
      detail: string;
    }
  >();

  const dailyWeight = new Map<string, { weightKg: number; sourceCat: GoogleHealthSourceCategory; detail: string }>();
  const dailyBodyFat = new Map<string, { bodyFatPct: number; sourceCat: GoogleHealthSourceCategory; detail: string }>();

  const dailyNutrition = new Map<
    string,
    {
      calories: number;
      proteinGrams: number;
      carbsGrams: number;
      fatGrams: number;
      hydrationMl: number;
      sourceCat: GoogleHealthSourceCategory;
      detail: string;
    }
  >();

  const syncedWorkouts = new Map<string, WorkoutRecordDoc>();

  let wearableRecords = 0;
  let otherGoogleHealthRecords = 0;
  let manualGoogleHealthRecords = 0;

  const trackSourceCategory = (cat: GoogleHealthSourceCategory) => {
    if (cat === 'wearable') wearableRecords += 1;
    else if (cat === 'manual_google_health') manualGoogleHealthRecords += 1;
    else otherGoogleHealthRecords += 1;
  };

  // Helper to record non-rollup endpoint execution safely
  const executeMetricFetch = async <T>(
    meta: Pick<MetricSyncStatus, 'key' | 'label' | 'endpoint' | 'requiredScope'>,
    runner: () => Promise<T>,
    handler: (result: T) => {
      retrieved: number;
      wearable: number;
      other: number;
      manualGh: number;
      note: string;
    }
  ) => {
    if (!hasScope(meta.requiredScope)) {
      metricStatuses.push({
        ...meta,
        status: 'missing_permission',
        retrievedCount: 0,
        wearableCount: 0,
        otherSourceCount: 0,
        manualGoogleHealthCount: 0,
        note: `Skipped — OAuth scope not granted (${meta.requiredScope.split('/').pop()}).`,
      });
      return;
    }
    try {
      const result = await runner();
      const summary = handler(result);
      metricStatuses.push({
        ...meta,
        status: summary.retrieved > 0 ? 'available' : 'empty',
        retrievedCount: summary.retrieved,
        wearableCount: summary.wearable,
        otherSourceCount: summary.other,
        manualGoogleHealthCount: summary.manualGh,
        note: summary.note,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google Health API request failed.';
      errors.push(`${meta.label}: ${msg}`);
      metricStatuses.push({
        ...meta,
        status: 'error',
        retrievedCount: 0,
        wearableCount: 0,
        otherSourceCount: 0,
        manualGoogleHealthCount: 0,
        note: msg,
      });
    }
  };

  // 1. ACTIVITY & FITNESS SCOPE
  await executeMetricFetch(
    {
      key: 'steps',
      label: 'Daily Steps',
      endpoint: '/v4/users/me/dataTypes/steps/dataPoints:dailyRollUp',
      requiredScope: SCOPE_ACTIVITY,
    },
    async () => {
      const [wearableRollups, allRollups] = await Promise.all([
        fetchPaginatedRollup({
          dataTypeSlug: 'steps',
          startDate: windowInfo.startDate,
          endDate: windowInfo.endDate,
          dataSourceFamily: WEARABLE_FAMILY,
          maxDaysPerChunk: 90,
          getToken: () => currentToken,
          onUnauthorizedRefresh: refreshOnce,
          fetchFn,
        }),
        fetchPaginatedRollup({
          dataTypeSlug: 'steps',
          startDate: windowInfo.startDate,
          endDate: windowInfo.endDate,
          dataSourceFamily: ALL_SOURCES_FAMILY,
          maxDaysPerChunk: 90,
          getToken: () => currentToken,
          onUnauthorizedRefresh: refreshOnce,
          fetchFn,
        }),
      ]);
      return { wearableRollups, allRollups };
    },
    ({ wearableRollups, allRollups }) => {
      // Deduplicate by (date, dataSourceFamily) so repeated dates across pages/chunks are never summed
      const wearableByDate = new Map<string, number>();
      for (const dp of wearableRollups) {
        const d = formatCivilDateFromObject(dp.startTime);
        const count = Number(dp.steps?.countSum ?? 0);
        if (isDateInWindow(d) && Number.isFinite(count) && count > 0) {
          wearableByDate.set(d, Math.round(count));
        }
      }
      const allByDate = new Map<string, number>();
      for (const dp of allRollups) {
        const d = formatCivilDateFromObject(dp.startTime);
        const count = Number(dp.steps?.countSum ?? 0);
        if (isDateInWindow(d) && Number.isFinite(count) && count > 0) {
          allByDate.set(d, Math.round(count));
        }
      }
      const dates = new Set([...wearableByDate.keys(), ...allByDate.keys()]);
      let wCount = 0;
      let oCount = 0;
      for (const d of dates) {
        const wSteps = wearableByDate.get(d) ?? 0;
        const aSteps = allByDate.get(d) ?? 0;
        const fromWearable = wSteps > 0;
        const chosen = fromWearable ? wSteps : aSteps;
        if (chosen <= 0) continue;
        dailySteps.set(d, { steps: chosen, fromWearable });
        if (fromWearable) {
          wCount += 1;
          trackSourceCategory('wearable');
        } else {
          oCount += 1;
          trackSourceCategory('phone');
        }
      }
      return {
        retrieved: dailySteps.size,
        wearable: wCount,
        other: oCount,
        manualGh: 0,
        note:
          dailySteps.size > 0
            ? `Retrieved ${dailySteps.size} day(s) of steps (${wCount} wearable-confirmed, ${oCount} all-sources fallback).`
            : 'No step records returned in selected range.',
      };
    }
  );

  await executeMetricFetch(
    {
      key: 'calories_burned',
      label: 'Total Daily Energy Expenditure (TDEE)',
      endpoint: '/v4/users/me/dataTypes/total-calories/dataPoints:dailyRollUp',
      requiredScope: SCOPE_ACTIVITY,
    },
    async () => {
      const [wearableRollups, allRollups] = await Promise.all([
        fetchPaginatedRollup({
          dataTypeSlug: 'total-calories',
          startDate: windowInfo.startDate,
          endDate: windowInfo.endDate,
          dataSourceFamily: WEARABLE_FAMILY,
          maxDaysPerChunk: 14,
          getToken: () => currentToken,
          onUnauthorizedRefresh: refreshOnce,
          fetchFn,
        }),
        fetchPaginatedRollup({
          dataTypeSlug: 'total-calories',
          startDate: windowInfo.startDate,
          endDate: windowInfo.endDate,
          dataSourceFamily: ALL_SOURCES_FAMILY,
          maxDaysPerChunk: 14,
          getToken: () => currentToken,
          onUnauthorizedRefresh: refreshOnce,
          fetchFn,
        }),
      ]);
      return { wearableRollups, allRollups };
    },
    ({ wearableRollups, allRollups }) => {
      const wMap = new Map<string, number>();
      for (const dp of wearableRollups) {
        const d = formatCivilDateFromObject(dp.startTime);
        const kcal = Number(dp.totalCalories?.kcalSum ?? 0);
        if (isDateInWindow(d) && Number.isFinite(kcal) && kcal > 0) {
          wMap.set(d, Math.round(kcal));
        }
      }
      const aMap = new Map<string, number>();
      for (const dp of allRollups) {
        const d = formatCivilDateFromObject(dp.startTime);
        const kcal = Number(dp.totalCalories?.kcalSum ?? 0);
        if (isDateInWindow(d) && Number.isFinite(kcal) && kcal > 0) {
          aMap.set(d, Math.round(kcal));
        }
      }
      const dates = new Set([...wMap.keys(), ...aMap.keys()]);
      let wCount = 0;
      let oCount = 0;
      for (const d of dates) {
        const wk = wMap.get(d) ?? 0;
        const ak = aMap.get(d) ?? 0;
        const fromWearable = wk > 0;
        const chosen = fromWearable ? wk : ak;
        if (chosen <= 0) continue;
        dailyCalories.set(d, { kcal: chosen, fromWearable });
        if (fromWearable) {
          wCount += 1;
          trackSourceCategory('wearable');
        } else {
          oCount += 1;
          trackSourceCategory('scale_or_other');
        }
      }
      return {
        retrieved: dailyCalories.size,
        wearable: wCount,
        other: oCount,
        manualGh: 0,
        note:
          dailyCalories.size > 0
            ? `Retrieved ${dailyCalories.size} day(s) of total daily energy (BMR + active kcal, chunked <=14d; ${wCount} wearable, ${oCount} all-sources fallback).`
            : 'No total-calories rollups returned in selected range.',
      };
    }
  );

  await executeMetricFetch(
    {
      key: 'active_minutes',
      label: 'Active Minutes',
      endpoint: '/v4/users/me/dataTypes/active-minutes/dataPoints:dailyRollUp',
      requiredScope: SCOPE_ACTIVITY,
    },
    async () => {
      const [wearableRollups, allRollups] = await Promise.all([
        fetchPaginatedRollup({
          dataTypeSlug: 'active-minutes',
          startDate: windowInfo.startDate,
          endDate: windowInfo.endDate,
          dataSourceFamily: WEARABLE_FAMILY,
          maxDaysPerChunk: 14,
          getToken: () => currentToken,
          onUnauthorizedRefresh: refreshOnce,
          fetchFn,
        }),
        fetchPaginatedRollup({
          dataTypeSlug: 'active-minutes',
          startDate: windowInfo.startDate,
          endDate: windowInfo.endDate,
          dataSourceFamily: ALL_SOURCES_FAMILY,
          maxDaysPerChunk: 14,
          getToken: () => currentToken,
          onUnauthorizedRefresh: refreshOnce,
          fetchFn,
        }),
      ]);
      return { wearableRollups, allRollups };
    },
    ({ wearableRollups, allRollups }) => {
      const sumActiveSec = (dp: RawRollupDataPoint) =>
        (dp.activeMinutes?.activeMinutesRollupByActivityLevel ?? []).reduce(
          (acc, entry) => acc + parseGoogleDurationSeconds(entry.totalDuration),
          0
        );

      const wMap = new Map<string, number>();
      for (const dp of wearableRollups) {
        const d = formatCivilDateFromObject(dp.startTime);
        const mins = Math.round(sumActiveSec(dp) / 60);
        if (isDateInWindow(d) && mins > 0) wMap.set(d, mins);
      }
      const aMap = new Map<string, number>();
      for (const dp of allRollups) {
        const d = formatCivilDateFromObject(dp.startTime);
        const mins = Math.round(sumActiveSec(dp) / 60);
        if (isDateInWindow(d) && mins > 0) aMap.set(d, mins);
      }
      const dates = new Set([...wMap.keys(), ...aMap.keys()]);
      let wCount = 0;
      let oCount = 0;
      for (const d of dates) {
        const wm = wMap.get(d) ?? 0;
        const am = aMap.get(d) ?? 0;
        const fromWearable = wm > 0;
        const chosen = fromWearable ? wm : am;
        if (chosen <= 0) continue;
        dailyActiveMin.set(d, { minutes: chosen, fromWearable });
        if (fromWearable) {
          wCount += 1;
          trackSourceCategory('wearable');
        } else {
          oCount += 1;
          trackSourceCategory('phone');
        }
      }
      return {
        retrieved: dailyActiveMin.size,
        wearable: wCount,
        other: oCount,
        manualGh: 0,
        note:
          dailyActiveMin.size > 0
            ? `Retrieved ${dailyActiveMin.size} day(s) of active minutes (${wCount} wearable, ${oCount} all-sources fallback).`
            : 'No active-minutes rollups returned in selected range.',
      };
    }
  );

  await executeMetricFetch(
    {
      key: 'workouts',
      label: 'Exercise / Workouts',
      endpoint: '/v4/users/me/dataTypes/exercise/dataPoints',
      requiredScope: SCOPE_ACTIVITY,
    },
    () =>
      fetchPaginatedGetDataPoints({
        path: '/users/me/dataTypes/exercise/dataPoints',
        filter: `exercise.interval.civil_start_time >= "${civilStart}" AND exercise.interval.civil_start_time < "${civilEndExclusive}"`,
        pageSize: 25,
        getToken: () => currentToken,
        onUnauthorizedRefresh: refreshOnce,
        fetchFn,
      }),
    (points) => {
      let wCount = 0;
      let oCount = 0;
      let mCount = 0;
      for (const dp of points) {
        const ex = dp.exercise;
        if (!ex) continue;
        const localDate = toLocalDateFromTimestamp(
          ex.interval?.civilStartTime ??
            ex.interval?.startTime ??
            ex.interval?.civilEndTime ??
            ex.interval?.endTime,
          ex.interval?.startUtcOffset ?? ex.interval?.endUtcOffset,
          windowInfo.timeZone
        );
        if (!localDate || !DATE_RE.test(localDate)) continue;

        let durationMin = Math.round(parseGoogleDurationSeconds(ex.activeDuration) / 60);
        if (
          durationMin <= 0 &&
          typeof ex.interval?.startTime === 'string' &&
          typeof ex.interval?.endTime === 'string'
        ) {
          const sMs = Date.parse(ex.interval.startTime);
          const eMs = Date.parse(ex.interval.endTime);
          if (Number.isFinite(sMs) && Number.isFinite(eMs) && eMs > sMs) {
            durationMin = Math.round((eMs - sMs) / 60_000);
          }
        }
        durationMin = clamp(durationMin || 1, 1, 1440);

        const zones = extractHrZones(ex.metricsSummary);
        const kcal = Math.round(clamp(Number(ex.metricsSummary?.caloriesKcal ?? 0), 0, 10000));
        const azm = Number(ex.metricsSummary?.activeZoneMinutes ?? 0);
        const strainScore = zones.hasZones
          ? calculateStrainScore({
              zone1: zones.z1,
              zone2: zones.z2,
              zone3: zones.z3,
              zone4: zones.z4,
              zone5: zones.z5,
            })
          : Number(
              clamp(
                azm > 0 ? Math.min(21, 3 + azm * 0.14) : Math.min(18, 2 + durationMin * 0.11),
                0.5,
                21
              ).toFixed(1)
            );

        const classified = classifyGoogleHealthDataSource(dp.dataSource);
        trackSourceCategory(classified.category);
        if (classified.category === 'wearable') wCount += 1;
        else if (classified.category === 'manual_google_health') mCount += 1;
        else oCount += 1;

        const exStartIso = formatCivilTimestampToIso(
          ex.interval?.startTime ?? ex.interval?.civilStartTime
        );
        const exEndIso = formatCivilTimestampToIso(
          ex.interval?.endTime ?? ex.interval?.civilEndTime
        );
        recordObservedDevice(deviceMap, dp.dataSource, 'workouts', exEndIso ?? exStartIso);

        const workoutId = buildWorkoutDeterministicId(
          dp.name,
          `${localDate}_${exStartIso ?? ''}_${ex.exerciseType ?? 'ex'}`
        );

        const workoutProv = resolveSyncedProvenance(classified.category);
        syncedWorkouts.set(workoutId, {
          id: workoutId,
          uid: params.uid,
          date: localDate,
          source: 'google_health',
          title: formatExerciseTitle(ex.exerciseType, ex.exerciseMetadata?.title),
          category: mapExerciseCategory(ex.exerciseType),
          durationMin,
          zone1Min: clamp(zones.z1, 0, 1440),
          zone2Min: clamp(zones.z2, 0, 1440),
          zone3Min: clamp(zones.z3, 0, 1440),
          zone4Min: clamp(zones.z4, 0, 1440),
          zone5Min: clamp(zones.z5, 0, 1440),
          strainScore,
          caloriesBurned: kcal,
          sourceDetail: formatSourceDetail(`${classified.category}: ${classified.deviceLabel}`),
          provenanceOrigin: workoutProv.provenanceOrigin,
          verificationStatus: workoutProv.verificationStatus,
          excludeFromAnalytics: false,
          flagReason: '',
        });
      }
      return {
        retrieved: syncedWorkouts.size,
        wearable: wCount,
        other: oCount,
        manualGh: mCount,
        note:
          syncedWorkouts.size > 0
            ? `Retrieved ${syncedWorkouts.size} workout session(s).`
            : 'No workout sessions returned in selected range.',
      };
    }
  );

  // 2. HEALTH METRICS & MEASUREMENTS SCOPE
  await executeMetricFetch(
    {
      key: 'heart_rate',
      label: 'Heart Rate Summary',
      endpoint: '/v4/users/me/dataTypes/heart-rate/dataPoints:dailyRollUp',
      requiredScope: SCOPE_HEALTH_METRICS,
    },
    async () => {
      const [wearableRollups, allRollups] = await Promise.all([
        fetchPaginatedRollup({
          dataTypeSlug: 'heart-rate',
          startDate: windowInfo.startDate,
          endDate: windowInfo.endDate,
          dataSourceFamily: WEARABLE_FAMILY,
          maxDaysPerChunk: 14,
          getToken: () => currentToken,
          onUnauthorizedRefresh: refreshOnce,
          fetchFn,
        }),
        fetchPaginatedRollup({
          dataTypeSlug: 'heart-rate',
          startDate: windowInfo.startDate,
          endDate: windowInfo.endDate,
          dataSourceFamily: ALL_SOURCES_FAMILY,
          maxDaysPerChunk: 14,
          getToken: () => currentToken,
          onUnauthorizedRefresh: refreshOnce,
          fetchFn,
        }),
      ]);
      return { wearableRollups, allRollups };
    },
    ({ wearableRollups, allRollups }) => {
      const wMap = new Map<string, { avg: number; min: number; max: number }>();
      for (const dp of wearableRollups) {
        const d = formatCivilDateFromObject(dp.startTime);
        const hr = dp.heartRate;
        if (isDateInWindow(d) && hr && typeof hr.beatsPerMinuteAvg === 'number') {
          wMap.set(d, {
            avg: Math.round(hr.beatsPerMinuteAvg),
            min: Math.round(hr.beatsPerMinuteMin ?? hr.beatsPerMinuteAvg),
            max: Math.round(hr.beatsPerMinuteMax ?? hr.beatsPerMinuteAvg),
          });
        }
      }
      const aMap = new Map<string, { avg: number; min: number; max: number }>();
      for (const dp of allRollups) {
        const d = formatCivilDateFromObject(dp.startTime);
        const hr = dp.heartRate;
        if (isDateInWindow(d) && hr && typeof hr.beatsPerMinuteAvg === 'number') {
          aMap.set(d, {
            avg: Math.round(hr.beatsPerMinuteAvg),
            min: Math.round(hr.beatsPerMinuteMin ?? hr.beatsPerMinuteAvg),
            max: Math.round(hr.beatsPerMinuteMax ?? hr.beatsPerMinuteAvg),
          });
        }
      }
      let wCount = 0;
      let oCount = 0;
      const dates = new Set([...wMap.keys(), ...aMap.keys()]);
      for (const d of dates) {
        const wHr = wMap.get(d);
        const aHr = aMap.get(d);
        const chosen = wHr ?? aHr;
        if (!chosen) continue;
        const isWearable = Boolean(wHr);
        dailyHrNotes.set(d, {
          ...chosen,
          wearable: isWearable,
        });
        if (isWearable) {
          wCount += 1;
          trackSourceCategory('wearable');
        } else {
          oCount += 1;
          trackSourceCategory('scale_or_other');
        }
      }
      return {
        retrieved: dailyHrNotes.size,
        wearable: wCount,
        other: oCount,
        manualGh: 0,
        note:
          dailyHrNotes.size > 0
            ? `Retrieved ${dailyHrNotes.size} day(s) of heart-rate min/avg/max rollups.`
            : 'No heart-rate rollups returned in selected range.',
      };
    }
  );

  await executeMetricFetch(
    {
      key: 'resting_heart_rate',
      label: 'Resting Heart Rate',
      endpoint: '/v4/users/me/dataTypes/daily-resting-heart-rate/dataPoints',
      requiredScope: SCOPE_HEALTH_METRICS,
    },
    () =>
      fetchPaginatedGetDataPoints({
        path: '/users/me/dataTypes/daily-resting-heart-rate/dataPoints',
        filter: `daily_resting_heart_rate.date >= "${windowInfo.startDate}" AND daily_resting_heart_rate.date < "${dateEndExclusive}"`,
        pageSize: 100,
        getToken: () => currentToken,
        onUnauthorizedRefresh: refreshOnce,
        fetchFn,
      }),
    (points) => {
      let wCount = 0;
      let oCount = 0;
      let mCount = 0;
      for (const dp of points) {
        const d = formatCivilDateFromObject(dp.dailyRestingHeartRate?.date);
        const bpm = Number(dp.dailyRestingHeartRate?.beatsPerMinute);
        if (!d || !Number.isFinite(bpm) || bpm < 25 || bpm > 160) continue;
        const classified = classifyGoogleHealthDataSource(dp.dataSource);
        trackSourceCategory(classified.category);
        if (classified.category === 'wearable') wCount += 1;
        else if (classified.category === 'manual_google_health') mCount += 1;
        else oCount += 1;
        recordObservedDevice(deviceMap, dp.dataSource, 'resting_heart_rate', `${d}T00:00:00Z`);

        const prev = dailyRhr.get(d);
        if (!prev || classified.category === 'wearable') {
          dailyRhr.set(d, {
            rhrBpm: Math.round(bpm),
            sourceCat: classified.category,
            detail: formatSourceDetail(`${classified.category}: ${classified.deviceLabel}`),
          });
        }
      }
      return {
        retrieved: dailyRhr.size,
        wearable: wCount,
        other: oCount,
        manualGh: mCount,
        note:
          dailyRhr.size > 0
            ? `Retrieved ${dailyRhr.size} day(s) of resting heart rate.`
            : 'No daily resting heart rate records returned.',
      };
    }
  );

  await executeMetricFetch(
    {
      key: 'hrv',
      label: 'Heart Rate Variability (HRV)',
      endpoint: '/v4/users/me/dataTypes/daily-heart-rate-variability/dataPoints',
      requiredScope: SCOPE_HEALTH_METRICS,
    },
    () =>
      fetchPaginatedGetDataPoints({
        path: '/users/me/dataTypes/daily-heart-rate-variability/dataPoints',
        filter: `daily_heart_rate_variability.date >= "${windowInfo.startDate}" AND daily_heart_rate_variability.date < "${dateEndExclusive}"`,
        pageSize: 100,
        getToken: () => currentToken,
        onUnauthorizedRefresh: refreshOnce,
        fetchFn,
      }),
    (points) => {
      let wCount = 0;
      let oCount = 0;
      let mCount = 0;
      for (const dp of points) {
        const d = formatCivilDateFromObject(dp.dailyHeartRateVariability?.date);
        const hrv = Number(dp.dailyHeartRateVariability?.averageHeartRateVariabilityMilliseconds);
        if (!d || !Number.isFinite(hrv) || hrv < 5 || hrv > 300) continue;
        const classified = classifyGoogleHealthDataSource(dp.dataSource);
        trackSourceCategory(classified.category);
        if (classified.category === 'wearable') wCount += 1;
        else if (classified.category === 'manual_google_health') mCount += 1;
        else oCount += 1;
        recordObservedDevice(deviceMap, dp.dataSource, 'hrv', `${d}T00:00:00Z`);

        const prev = dailyHrv.get(d);
        if (!prev || classified.category === 'wearable') {
          dailyHrv.set(d, {
            hrvMs: Math.round(hrv),
            sourceCat: classified.category,
            detail: formatSourceDetail(`${classified.category}: ${classified.deviceLabel}`),
          });
        }
      }
      return {
        retrieved: dailyHrv.size,
        wearable: wCount,
        other: oCount,
        manualGh: mCount,
        note:
          dailyHrv.size > 0
            ? `Retrieved ${dailyHrv.size} day(s) of overnight HRV.`
            : 'No daily HRV records returned.',
      };
    }
  );

  await executeMetricFetch(
    {
      key: 'weight',
      label: 'Body Weight',
      endpoint: '/v4/users/me/dataTypes/weight/dataPoints',
      requiredScope: SCOPE_HEALTH_METRICS,
    },
    () =>
      fetchPaginatedGetDataPoints({
        path: '/users/me/dataTypes/weight/dataPoints',
        filter: `weight.sample_time.civil_time >= "${civilStart}" AND weight.sample_time.civil_time < "${civilEndExclusive}"`,
        pageSize: 100,
        getToken: () => currentToken,
        onUnauthorizedRefresh: refreshOnce,
        fetchFn,
      }),
    (points) => {
      let wCount = 0;
      let oCount = 0;
      let mCount = 0;
      for (const dp of points) {
        const w = dp.weight;
        if (!w) continue;
        const d =
          toLocalDateFromTimestamp(
            w.sampleTime?.civilTime ?? w.sampleTime?.physicalTime,
            w.sampleTime?.utcOffset,
            windowInfo.timeZone
          ) ?? null;
        const grams = Number(w.weightGrams);
        if (!d || !Number.isFinite(grams)) continue;
        const kg = Number((grams / 1000).toFixed(1));
        if (kg < 20 || kg > 350) continue;

        const classified = classifyGoogleHealthDataSource(dp.dataSource);
        trackSourceCategory(classified.category);
        if (classified.category === 'wearable') wCount += 1;
        else if (classified.category === 'manual_google_health') mCount += 1;
        else oCount += 1;
        recordObservedDevice(
          deviceMap,
          dp.dataSource,
          'weight',
          formatCivilTimestampToIso(w.sampleTime?.physicalTime ?? w.sampleTime?.civilTime)
        );

        dailyWeight.set(d, {
          weightKg: kg,
          sourceCat: classified.category,
          detail: formatSourceDetail(`${classified.category}: ${classified.deviceLabel}`),
        });
      }
      return {
        retrieved: dailyWeight.size,
        wearable: wCount,
        other: oCount,
        manualGh: mCount,
        note:
          dailyWeight.size > 0
            ? `Retrieved ${dailyWeight.size} day(s) of weight measurements.`
            : 'No weight measurements returned.',
      };
    }
  );

  await executeMetricFetch(
    {
      key: 'body_fat',
      label: 'Body Fat Percentage',
      endpoint: '/v4/users/me/dataTypes/body-fat/dataPoints',
      requiredScope: SCOPE_HEALTH_METRICS,
    },
    () =>
      fetchPaginatedGetDataPoints({
        path: '/users/me/dataTypes/body-fat/dataPoints',
        filter: `body_fat.sample_time.civil_time >= "${civilStart}" AND body_fat.sample_time.civil_time < "${civilEndExclusive}"`,
        pageSize: 100,
        getToken: () => currentToken,
        onUnauthorizedRefresh: refreshOnce,
        fetchFn,
      }),
    (points) => {
      let wCount = 0;
      let oCount = 0;
      let mCount = 0;
      for (const dp of points) {
        const bf = dp.bodyFat;
        if (!bf) continue;
        const d =
          toLocalDateFromTimestamp(
            bf.sampleTime?.civilTime ?? bf.sampleTime?.physicalTime,
            bf.sampleTime?.utcOffset,
            windowInfo.timeZone
          ) ?? null;
        const pct = Number(bf.percentage ?? bf.bodyFatPercentage);
        if (!d || !Number.isFinite(pct) || pct < 2 || pct > 70) continue;

        const classified = classifyGoogleHealthDataSource(dp.dataSource);
        trackSourceCategory(classified.category);
        if (classified.category === 'wearable') wCount += 1;
        else if (classified.category === 'manual_google_health') mCount += 1;
        else oCount += 1;
        recordObservedDevice(
          deviceMap,
          dp.dataSource,
          'body_fat',
          formatCivilTimestampToIso(bf.sampleTime?.physicalTime ?? bf.sampleTime?.civilTime)
        );

        dailyBodyFat.set(d, {
          bodyFatPct: Number(pct.toFixed(1)),
          sourceCat: classified.category,
          detail: formatSourceDetail(`${classified.category}: ${classified.deviceLabel}`),
        });
      }
      return {
        retrieved: dailyBodyFat.size,
        wearable: wCount,
        other: oCount,
        manualGh: mCount,
        note:
          dailyBodyFat.size > 0
            ? `Retrieved ${dailyBodyFat.size} day(s) of body-fat measurements.`
            : 'No body-fat records returned.',
      };
    }
  );

  // 3. SLEEP SCOPE (Reconciled endpoint)
  await executeMetricFetch(
    {
      key: 'sleep',
      label: 'Sleep Duration & Stages',
      endpoint: '/v4/users/me/dataTypes/sleep/dataPoints:reconcile',
      requiredScope: SCOPE_SLEEP,
    },
    () =>
      fetchPaginatedGetDataPoints({
        path: '/users/me/dataTypes/sleep/dataPoints:reconcile',
        filter: `sleep.interval.civil_end_time >= "${civilStart}" AND sleep.interval.civil_end_time < "${civilEndExclusive}"`,
        pageSize: 25,
        getToken: () => currentToken,
        onUnauthorizedRefresh: refreshOnce,
        fetchFn,
      }),
    (points) => {
      let wCount = 0;
      let oCount = 0;
      let mCount = 0;
      let stagesCount = 0;
      for (const dp of points) {
        const s = dp.sleep;
        if (!s) continue;
        const wakeDate =
          toLocalDateFromTimestamp(
            s.interval?.civilEndTime ??
              s.interval?.endTime ??
              s.interval?.civilStartTime ??
              s.interval?.startTime,
            s.interval?.endUtcOffset ?? s.interval?.startUtcOffset,
            windowInfo.timeZone
          ) ?? null;
        if (!wakeDate) continue;

        const mapped = mapSleepStageCounts(s);
        if (mapped.asleepDurationMinutes <= 0) continue;

        const totalTimeInBed = mapped.asleepDurationMinutes + mapped.awakeMinutes;
        const efficiencyPct =
          totalTimeInBed > 0
            ? clamp(Math.round((mapped.asleepDurationMinutes / totalTimeInBed) * 100), 0, 100)
            : 90;

        const classified = classifyGoogleHealthDataSource(dp.dataSource);
        trackSourceCategory(classified.category);
        if (classified.category === 'wearable') wCount += 1;
        else if (classified.category === 'manual_google_health') mCount += 1;
        else oCount += 1;
        if (mapped.hasStages) stagesCount += 1;

        recordObservedDevice(
          deviceMap,
          dp.dataSource,
          'sleep',
          formatCivilTimestampToIso(
            s.interval?.endTime ??
              s.interval?.startTime ??
              s.interval?.civilEndTime ??
              s.interval?.civilStartTime
          )
        );

        const prev = dailySleep.get(wakeDate);
        if (!prev) {
          dailySleep.set(wakeDate, {
            deepMinutes: mapped.deepMinutes,
            remMinutes: mapped.remMinutes,
            lightMinutes: mapped.lightMinutes,
            awakeMinutes: mapped.awakeMinutes,
            sleepActualMinutes: mapped.asleepDurationMinutes,
            efficiencyPct,
            hasStages: mapped.hasStages,
            sourceCat: classified.category,
            detail: formatSourceDetail(`${classified.category}: ${classified.deviceLabel}`),
          });
        } else {
          const combinedActual = clamp(prev.sleepActualMinutes + mapped.asleepDurationMinutes, 0, 1440);
          const combinedAwake = clamp(prev.awakeMinutes + mapped.awakeMinutes, 0, 480);
          const combinedStages = prev.hasStages && mapped.hasStages;
          const combinedBed = combinedActual + combinedAwake;
          dailySleep.set(wakeDate, {
            deepMinutes: combinedStages ? clamp(prev.deepMinutes + mapped.deepMinutes, 0, 600) : prev.deepMinutes || mapped.deepMinutes,
            remMinutes: combinedStages ? clamp(prev.remMinutes + mapped.remMinutes, 0, 600) : prev.remMinutes || mapped.remMinutes,
            lightMinutes: combinedStages ? clamp(prev.lightMinutes + mapped.lightMinutes, 0, 900) : prev.lightMinutes || mapped.lightMinutes,
            awakeMinutes: combinedAwake,
            sleepActualMinutes: combinedActual,
            efficiencyPct:
              combinedBed > 0 ? clamp(Math.round((combinedActual / combinedBed) * 100), 0, 100) : prev.efficiencyPct,
            hasStages: prev.hasStages || mapped.hasStages,
            sourceCat: prev.sourceCat === 'wearable' || classified.category === 'wearable' ? 'wearable' : classified.category,
            detail: prev.sourceCat === 'wearable' ? prev.detail : formatSourceDetail(`${classified.category}: ${classified.deviceLabel}`),
          });
        }
      }
      return {
        retrieved: dailySleep.size,
        wearable: wCount,
        other: oCount,
        manualGh: mCount,
        note:
          dailySleep.size > 0
            ? `Retrieved ${dailySleep.size} night(s) of sleep (${stagesCount} with sleep stages).`
            : 'No sleep records returned in selected range.',
      };
    }
  );

  // 4. NUTRITION SCOPE
  await executeMetricFetch(
    {
      key: 'nutrition',
      label: 'Nutrition & Hydration',
      endpoint: '/v4/users/me/dataTypes/nutrition-log/dataPoints + hydration-log',
      requiredScope: SCOPE_NUTRITION,
    },
    async () => {
      const [nutPoints, hydPoints] = await Promise.all([
        fetchPaginatedGetDataPoints({
          path: '/users/me/dataTypes/nutrition-log/dataPoints',
          filter: `nutrition_log.interval.civil_start_time >= "${civilStart}" AND nutrition_log.interval.civil_start_time < "${civilEndExclusive}"`,
          pageSize: 100,
          getToken: () => currentToken,
          onUnauthorizedRefresh: refreshOnce,
          fetchFn,
        }),
        fetchPaginatedGetDataPoints({
          path: '/users/me/dataTypes/hydration-log/dataPoints',
          filter: `hydration_log.interval.civil_start_time >= "${civilStart}" AND hydration_log.interval.civil_start_time < "${civilEndExclusive}"`,
          pageSize: 100,
          getToken: () => currentToken,
          onUnauthorizedRefresh: refreshOnce,
          fetchFn,
        }),
      ]);
      return { nutPoints, hydPoints };
    },
    ({ nutPoints, hydPoints }) => {
      let oCount = 0;
      let mCount = 0;
      for (const dp of nutPoints) {
        const nl = dp.nutritionLog;
        if (!nl) continue;
        const d = toLocalDateFromTimestamp(
          nl.interval?.civilStartTime ??
            nl.interval?.startTime ??
            nl.interval?.civilEndTime ??
            nl.interval?.endTime,
          nl.interval?.startUtcOffset ?? nl.interval?.endUtcOffset,
          windowInfo.timeZone
        );
        if (!d) continue;

        const macros = extractNutritionMacros(nl);
        const classified = classifyGoogleHealthDataSource(dp.dataSource);
        trackSourceCategory(classified.category);
        if (classified.category === 'manual_google_health') mCount += 1;
        else oCount += 1;
        recordObservedDevice(
          deviceMap,
          dp.dataSource,
          'nutrition',
          formatCivilTimestampToIso(nl.interval?.startTime ?? nl.interval?.civilStartTime)
        );

        const prev = dailyNutrition.get(d);
        dailyNutrition.set(d, {
          calories: clamp((prev?.calories ?? 0) + macros.calories, 0, 15000),
          proteinGrams: clamp((prev?.proteinGrams ?? 0) + macros.proteinGrams, 0, 1000),
          carbsGrams: clamp((prev?.carbsGrams ?? 0) + macros.carbsGrams, 0, 2000),
          fatGrams: clamp((prev?.fatGrams ?? 0) + macros.fatGrams, 0, 1000),
          hydrationMl: prev?.hydrationMl ?? 0,
          sourceCat: classified.category,
          detail: formatSourceDetail(`${classified.category}: ${classified.deviceLabel}`),
        });
      }

      for (const dp of hydPoints) {
        const hl = dp.hydrationLog;
        if (!hl) continue;
        const d = toLocalDateFromTimestamp(
          hl.interval?.civilStartTime ??
            hl.interval?.startTime ??
            hl.interval?.civilEndTime ??
            hl.interval?.endTime,
          hl.interval?.startUtcOffset ?? hl.interval?.endUtcOffset,
          windowInfo.timeZone
        );
        if (!d) continue;
        const vol = Math.round(Number(hl.amountConsumed?.milliliters ?? 0));
        if (!Number.isFinite(vol) || vol <= 0) continue;
        const classified = classifyGoogleHealthDataSource(dp.dataSource);
        trackSourceCategory(classified.category);
        if (classified.category === 'manual_google_health') mCount += 1;
        else oCount += 1;
        recordObservedDevice(
          deviceMap,
          dp.dataSource,
          'hydration',
          formatCivilTimestampToIso(hl.interval?.startTime ?? hl.interval?.civilStartTime)
        );

        const prev = dailyNutrition.get(d);
        dailyNutrition.set(d, {
          calories: prev?.calories ?? 0,
          proteinGrams: prev?.proteinGrams ?? 0,
          carbsGrams: prev?.carbsGrams ?? 0,
          fatGrams: prev?.fatGrams ?? 0,
          hydrationMl: clamp((prev?.hydrationMl ?? 0) + vol, 0, 20000),
          sourceCat: prev?.sourceCat ?? classified.category,
          detail: prev?.detail ?? formatSourceDetail(`${classified.category}: ${classified.deviceLabel}`),
        });
      }

      return {
        retrieved: dailyNutrition.size,
        wearable: 0,
        other: oCount,
        manualGh: mCount,
        note:
          dailyNutrition.size > 0
            ? `Retrieved ${dailyNutrition.size} day(s) of nutrition/hydration logs.`
            : 'No nutrition or hydration logs returned.',
      };
    }
  );

  // 5. CONDITIONAL PAIRED DEVICES (Only if googlehealth.settings.readonly is granted)
  let pairedDevicesSupported = false;
  let pairedDevicesNote =
    'Paired device hardware list (/v4/users/me/pairedDevices) requires googlehealth.settings.readonly (not requested in Step 1). Device provenance below is derived from DataPoint.dataSource.';

  if (hasScope(SCOPE_SETTINGS)) {
    try {
      const payload = await performGoogleHealthRequest({
        url: `${GOOGLE_HEALTH_API_BASE}/users/me/pairedDevices`,
        method: 'GET',
        getToken: () => currentToken,
        onUnauthorizedRefresh: refreshOnce,
        fetchFn,
      });
      const devicesRaw = Array.isArray(payload['pairedDevices'])
        ? (payload['pairedDevices'] as Array<{
            deviceDisplayName?: string;
            manufacturer?: string;
            model?: string;
            deviceFormFactor?: string;
            lastSyncTime?: string;
          }>)
        : [];
      pairedDevicesSupported = true;
      pairedDevicesNote =
        devicesRaw.length > 0
          ? `Retrieved ${devicesRaw.length} paired device(s) from /v4/users/me/pairedDevices.`
          : 'No paired devices returned by /v4/users/me/pairedDevices.';

      for (const dev of devicesRaw) {
        recordObservedDevice(
          deviceMap,
          {
            device: {
              displayName: dev.deviceDisplayName,
              manufacturer: dev.manufacturer,
              model: dev.model,
              formFactor: dev.deviceFormFactor,
            },
            platform: 'GOOGLE_HEALTH',
            recordingMethod: 'PASSIVE',
          },
          'paired_devices',
          dev.lastSyncTime ?? null
        );
      }

      metricStatuses.push({
        key: 'paired_devices',
        label: 'Paired Devices',
        endpoint: '/v4/users/me/pairedDevices',
        requiredScope: SCOPE_SETTINGS,
        status: devicesRaw.length > 0 ? 'available' : 'empty',
        retrievedCount: devicesRaw.length,
        wearableCount: devicesRaw.length,
        otherSourceCount: 0,
        manualGoogleHealthCount: 0,
        note: pairedDevicesNote,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to query pairedDevices.';
      errors.push(`Paired Devices: ${msg}`);
      metricStatuses.push({
        key: 'paired_devices',
        label: 'Paired Devices',
        endpoint: '/v4/users/me/pairedDevices',
        requiredScope: SCOPE_SETTINGS,
        status: 'error',
        retrievedCount: 0,
        wearableCount: 0,
        otherSourceCount: 0,
        manualGoogleHealthCount: 0,
        note: msg,
      });
    }
  } else {
    metricStatuses.push({
      key: 'paired_devices',
      label: 'Paired Devices Hardware List',
      endpoint: '/v4/users/me/pairedDevices',
      requiredScope: SCOPE_SETTINGS,
      status: 'missing_permission',
      retrievedCount: 0,
      wearableCount: 0,
      otherSourceCount: 0,
      manualGoogleHealthCount: 0,
      note: 'Requires googlehealth.settings.readonly scope (not requested in Phase 5 Step 1). Hardware info shown below comes from DataPoint.dataSource.',
    });
  }

  // Assemble normalized Firestore records (strictly non-fabricating!)
  const existingSleepByDate = new Map(
    params.existingStore.sleepRecords.map((s) => [s.date, s] as const)
  );
  const syncedSleepDocs: SleepRecordDoc[] = [];
  for (const [date, s] of dailySleep.entries()) {
    const sleepPerformancePct = calculateSleepPerformance(
      s.sleepActualMinutes,
      params.existingStore.profile.sleepTargetMinutes,
      s.efficiencyPct
    );
    const sleepProv = resolveSyncedProvenance(s.sourceCat);
    syncedSleepDocs.push({
      uid: params.uid,
      date,
      source: 'google_health',
      deepMinutes: s.deepMinutes,
      remMinutes: s.remMinutes,
      lightMinutes: s.lightMinutes,
      awakeMinutes: s.awakeMinutes,
      efficiencyPct: s.efficiencyPct,
      sleepActualMinutes: s.sleepActualMinutes,
      sleepPerformancePct,
      sourceDetail: s.detail,
      provenanceOrigin: sleepProv.provenanceOrigin,
      verificationStatus: sleepProv.verificationStatus,
      excludeFromAnalytics: false,
      flagReason: '',
    });
  }
  const syncedSleepByDate = new Map(syncedSleepDocs.map((s) => [s.date, s] as const));

  const healthMetricDates = new Set([
    ...dailyHrv.keys(),
    ...dailyRhr.keys(),
  ]);
  const syncedHealthDocs: HealthMetricDoc[] = [];
  for (const date of healthMetricDates) {
    const hrv = dailyHrv.get(date) ?? null;
    const rhr = dailyRhr.get(date) ?? null;
    if (!hrv && !rhr) continue;

    const sleepForDate = syncedSleepByDate.get(date) ?? existingSleepByDate.get(date) ?? null;
    const hrNote = dailyHrNotes.get(date);
    const notesParts: string[] = [];
    if (hrNote) {
      notesParts.push(`Daily HR avg ${hrNote.avg} bpm (min ${hrNote.min}, max ${hrNote.max})`);
    }

    let recoveryScore: number | null = null;
    let readinessState: HealthMetricDoc['readinessState'] = 'Incomplete';
    if (hrv && rhr && sleepForDate && sleepForDate.sleepActualMinutes > 0) {
      const rec = calculateRecoveryScore({
        hrvMs: hrv.hrvMs,
        baselineHrvMs: params.existingStore.profile.baselineHrvMs,
        rhrBpm: rhr.rhrBpm,
        baselineRhrBpm: params.existingStore.profile.baselineRhrBpm,
        sleepPerformancePct: sleepForDate.sleepPerformancePct,
      });
      recoveryScore = rec.score;
      readinessState = rec.readinessState;
    }

    const chosenDetail =
      hrv?.sourceCat === 'wearable'
        ? hrv.detail
        : rhr?.sourceCat === 'wearable'
        ? rhr.detail
        : hrv?.detail ?? rhr?.detail ?? 'google_health';
    const chosenCat: GoogleHealthSourceCategory =
      hrv?.sourceCat === 'wearable'
        ? 'wearable'
        : rhr?.sourceCat === 'wearable'
        ? 'wearable'
        : hrv?.sourceCat ?? rhr?.sourceCat ?? 'unknown';
    const hmProv = resolveSyncedProvenance(chosenCat);

    syncedHealthDocs.push({
      uid: params.uid,
      date,
      source: 'google_health',
      hrvMs: hrv ? hrv.hrvMs : null,
      rhrBpm: rhr ? rhr.rhrBpm : null,
      recoveryScore,
      readinessState,
      notes: notesParts.join('; ').slice(0, 500),
      sourceDetail: formatSourceDetail(chosenDetail),
      provenanceOrigin: hmProv.provenanceOrigin,
      verificationStatus: hmProv.verificationStatus,
      excludeFromAnalytics: false,
      flagReason: '',
    });
  }

  const activityDates = new Set([
    ...dailySteps.keys(),
    ...dailyCalories.keys(),
    ...dailyActiveMin.keys(),
  ]);
  const syncedActivityDocs: ActivityLogDoc[] = [];
  for (const date of activityDates) {
    const stepEntry = dailySteps.get(date);
    const calEntry = dailyCalories.get(date);
    const activeEntry = dailyActiveMin.get(date);

    // Avoid storing empty all-zero activity rows
    if (!stepEntry && !calEntry && !activeEntry) continue;

    const steps = clamp(stepEntry?.steps ?? 0, 0, 150000);
    const totalEnergyKcal = calEntry ? clamp(calEntry.kcal, 0, 15000) : null;
    const activeMinutes = activeEntry ? clamp(activeEntry.minutes, 0, 1440) : null;

    const dayWorkouts = Array.from(syncedWorkouts.values()).filter((w) => w.date === date);
    const workoutStrain = dayWorkouts.reduce((acc, w) => acc + w.strainScore, 0);
    const derivedStrain =
      workoutStrain > 0
        ? clamp(workoutStrain, 0, 21)
        : activeMinutes !== null
        ? clamp(activeMinutes * 0.14 + steps / 4000, 0, 21)
        : clamp(steps / 1400, 0, 16);

    const wearableUsed = Boolean(
      stepEntry?.fromWearable || calEntry?.fromWearable || activeEntry?.fromWearable
    );
    const fallbackUsed = Boolean(
      (stepEntry && !stepEntry.fromWearable) ||
        (calEntry && !calEntry.fromWearable) ||
        (activeEntry && !activeEntry.fromWearable)
    );

    const sourceDetail =
      wearableUsed && !fallbackUsed
        ? 'wearable: Google Health Wearables'
        : wearableUsed && fallbackUsed
        ? 'wearable + all-sources: Google Health'
        : 'non-wearable: Google Health All Sources';

    const activityProvenanceOrigin: PersistedProvenanceOrigin =
      wearableUsed && !fallbackUsed ? 'google_health_wearable' : 'google_health_other';
    const activityVerificationStatus: PersistedVerificationStatus =
      wearableUsed && !fallbackUsed ? 'verified_wearable' : 'imported_non_wearable';

    syncedActivityDocs.push({
      uid: params.uid,
      date,
      source: 'google_health',
      steps,
      // Google Health total-calories is total daily energy expenditure (TDEE = BMR + active), not isolated active calories
      activeCalories: null,
      totalEnergyKcal,
      strainScore: Number(derivedStrain.toFixed(1)),
      activeMinutes,
      sourceDetail,
      provenanceOrigin: activityProvenanceOrigin,
      verificationStatus: activityVerificationStatus,
      excludeFromAnalytics: false,
      flagReason: '',
    });
  }

  const syncedNutritionDocs: NutritionLogDoc[] = [];
  for (const [date, n] of dailyNutrition.entries()) {
    if (
      n.calories === 0 &&
      n.proteinGrams === 0 &&
      n.carbsGrams === 0 &&
      n.fatGrams === 0 &&
      n.hydrationMl === 0
    ) {
      continue;
    }
    const nutProv = resolveSyncedProvenance(n.sourceCat);
    syncedNutritionDocs.push({
      uid: params.uid,
      date,
      source: 'google_health',
      calories: n.calories,
      proteinGrams: n.proteinGrams,
      carbsGrams: n.carbsGrams,
      fatGrams: n.fatGrams,
      hydrationMl: n.hydrationMl,
      sourceDetail: n.detail,
      provenanceOrigin: nutProv.provenanceOrigin,
      verificationStatus: nutProv.verificationStatus,
      excludeFromAnalytics: false,
      flagReason: '',
    });
  }

  const bodyDates = new Set([...dailyWeight.keys(), ...dailyBodyFat.keys()]);
  const syncedBodyDocs: BodyMeasurementDoc[] = [];
  for (const date of bodyDates) {
    const w = dailyWeight.get(date);
    const bf = dailyBodyFat.get(date);
    if (!w && !bf) continue;
    const bodyProv = resolveSyncedProvenance(w?.sourceCat ?? bf?.sourceCat ?? 'scale_or_other');
    syncedBodyDocs.push({
      uid: params.uid,
      date,
      source: 'google_health',
      weightKg: w ? w.weightKg : null,
      bodyFatPct: bf ? bf.bodyFatPct : null,
      waistCm: null,
      notes: '',
      sourceDetail: w?.detail ?? bf?.detail ?? 'google_health',
      provenanceOrigin: bodyProv.provenanceOrigin,
      verificationStatus: bodyProv.verificationStatus,
      excludeFromAnalytics: false,
      flagReason: '',
    });
  }

  const writePlan = planFirestoreSyncWrites(params.existingStore, {
    healthMetrics: syncedHealthDocs,
    sleepRecords: syncedSleepDocs,
    activityLogs: syncedActivityDocs,
    workouts: Array.from(syncedWorkouts.values()),
    nutritionLogs: syncedNutritionDocs,
    bodyMeasurements: syncedBodyDocs,
  });

  if (writePlan.counts.skippedManual > 0) {
    warnings.push(
      `Preserved ${writePlan.counts.skippedManual} manually logged record(s) without overwriting.`
    );
  }
  if (errors.length > 0) {
    warnings.push(
      'One or more Google Health API calls failed; sync was NOT marked as complete.'
    );
  }

  const success = errors.length === 0;
  const availableMetrics = metricStatuses
    .filter((m) => m.status === 'available')
    .map((m) => m.label);
  const unavailableMetrics = metricStatuses
    .filter((m) => m.status === 'empty' || m.status === 'error')
    .map((m) => m.label);
  const missingPermissionMetrics = metricStatuses
    .filter((m) => m.status === 'missing_permission')
    .map((m) => m.label);

  const report: GoogleHealthSyncReport = {
    success,
    syncedAt: success ? (params.now ?? new Date()).toISOString() : null,
    startDate: windowInfo.startDate,
    endDate: windowInfo.endDate,
    windowDays: windowInfo.windowDays,
    timeZone: windowInfo.timeZone,
    refreshedAccessToken,
    availableMetrics,
    unavailableMetrics,
    missingPermissionMetrics,
    metricStatuses,
    provenanceSummary: {
      wearableRecords,
      otherGoogleHealthRecords,
      manualGoogleHealthRecords,
      distinctDevicesObserved: deviceMap.size,
    },
    devicesObserved: Array.from(deviceMap.values()),
    pairedDevicesSupported,
    pairedDevicesNote,
    writeCounts: writePlan.counts,
    warnings,
    errors,
  };

  return { report, writePlan };
}

function stableEquals<T extends object>(a: T, b: T): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of keys) {
    if (key === 'id' || key === 'createdAt' || key === 'updatedAt') continue;
    const va = (a as Record<string, unknown>)[key] ?? null;
    const vb = (b as Record<string, unknown>)[key] ?? null;
    if (va !== vb) return false;
  }
  return true;
}

export function planFirestoreSyncWrites(
  existingStore: AuthenticatedUserHealthStore,
  normalized: {
    healthMetrics: HealthMetricDoc[];
    sleepRecords: SleepRecordDoc[];
    activityLogs: ActivityLogDoc[];
    workouts: WorkoutRecordDoc[];
    nutritionLogs: NutritionLogDoc[];
    bodyMeasurements: BodyMeasurementDoc[];
  }
): FirestoreSyncWritePlan {
  const planByDateCollection = <T extends { date: string; source: 'manual' | 'google_health' }>(
    existingList: T[],
    incomingList: T[]
  ) => {
    const existingByDate = new Map(existingList.map((item) => [item.date, item] as const));
    const writes: Array<{ docId: string; mode: 'create' | 'update'; data: T }> = [];
    const stats = { created: 0, updated: 0, skippedManual: 0, unchanged: 0 };

    for (const item of incomingList) {
      const current = existingByDate.get(item.date);
      if (!current) {
        writes.push({ docId: item.date, mode: 'create', data: item });
        stats.created += 1;
      } else if (current.source === 'manual') {
        stats.skippedManual += 1;
      } else if (stableEquals(current, item)) {
        stats.unchanged += 1;
      } else {
        writes.push({ docId: item.date, mode: 'update', data: item });
        stats.updated += 1;
      }
    }
    return { writes, stats };
  };

  const hmPlan = planByDateCollection(existingStore.healthMetrics, normalized.healthMetrics);
  const slPlan = planByDateCollection(existingStore.sleepRecords, normalized.sleepRecords);
  const acPlan = planByDateCollection(existingStore.activityLogs, normalized.activityLogs);
  const nuPlan = planByDateCollection(existingStore.nutritionLogs, normalized.nutritionLogs);
  const bmPlan = planByDateCollection(existingStore.bodyMeasurements, normalized.bodyMeasurements);

  // Workouts keyed by deterministic ID (`gh_ex_<hash>`) so manual workouts (`wo_...`) are never touched
  const existingWorkoutsById = new Map(existingStore.workouts.map((w) => [w.id, w] as const));
  const woWrites: Array<{ docId: string; mode: 'create' | 'update'; data: WorkoutRecordDoc }> = [];
  const woStats = { created: 0, updated: 0, skippedManual: 0, unchanged: 0 };
  for (const w of normalized.workouts) {
    const current = existingWorkoutsById.get(w.id);
    if (!current) {
      woWrites.push({ docId: w.id, mode: 'create', data: w });
      woStats.created += 1;
    } else if (current.source === 'manual') {
      woStats.skippedManual += 1;
    } else if (stableEquals(current, w)) {
      woStats.unchanged += 1;
    } else {
      woWrites.push({ docId: w.id, mode: 'update', data: w });
      woStats.updated += 1;
    }
  }

  const allStats = [hmPlan.stats, slPlan.stats, acPlan.stats, woStats, nuPlan.stats, bmPlan.stats];
  const created = allStats.reduce((a, s) => a + s.created, 0);
  const updated = allStats.reduce((a, s) => a + s.updated, 0);
  const unchanged = allStats.reduce((a, s) => a + s.unchanged, 0);
  const skippedManual = allStats.reduce((a, s) => a + s.skippedManual, 0);
  const retrievedTotal =
    normalized.healthMetrics.length +
    normalized.sleepRecords.length +
    normalized.activityLogs.length +
    normalized.workouts.length +
    normalized.nutritionLogs.length +
    normalized.bodyMeasurements.length;

  return {
    healthMetrics: hmPlan.writes,
    sleepRecords: slPlan.writes,
    activityLogs: acPlan.writes,
    workouts: woWrites,
    nutritionLogs: nuPlan.writes,
    bodyMeasurements: bmPlan.writes,
    counts: {
      retrievedTotal,
      created,
      updated,
      unchanged,
      skippedManual,
      byCollection: {
        healthMetrics: hmPlan.stats,
        sleepRecords: slPlan.stats,
        activityLogs: acPlan.stats,
        workouts: woStats,
        nutritionLogs: nuPlan.stats,
        bodyMeasurements: bmPlan.stats,
      },
    },
  };
}
