import fs from 'fs';
import path from 'path';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import type {
  ActivityLogDoc,
  BodyMeasurementDoc,
  CoachMessageDoc,
  HealthMetricDoc,
  NutritionLogDoc,
  SleepRecordDoc,
  UserProfileRecord,
  WorkoutRecordDoc,
} from '../src/services/firebase/validation.ts';
import {
  PERSISTED_PROVENANCE_ORIGINS,
  PERSISTED_VERIFICATION_STATUSES,
  sanitizeUserProfileInput,
} from '../src/services/firebase/validation.ts';
import type {
  PersistedProvenanceOrigin,
  PersistedVerificationStatus,
  ReadinessState,
  RecordProvenanceFields,
} from '../src/types/health.ts';

interface FirebaseAppletConfig {
  projectId: string;
  firestoreDatabaseId?: string;
}

export interface VerifiedFirebaseCaller {
  uid: string;
  email: string | null;
  idToken: string;
}

export interface AuthenticatedUserHealthStore {
  profile: UserProfileRecord;
  healthMetrics: HealthMetricDoc[];
  sleepRecords: SleepRecordDoc[];
  activityLogs: ActivityLogDoc[];
  workouts: WorkoutRecordDoc[];
  nutritionLogs: NutritionLogDoc[];
  bodyMeasurements: BodyMeasurementDoc[];
  coachMessages: CoachMessageDoc[];
}

type FirestoreValue =
  | { stringValue: string }
  | { integerValue: string }
  | { doubleValue: number }
  | { booleanValue: boolean }
  | { nullValue: null }
  | { timestampValue: string }
  | { mapValue: { fields?: Record<string, FirestoreValue> } }
  | { arrayValue: { values?: FirestoreValue[] } };

interface FirestoreDocument {
  name?: string;
  fields?: Record<string, FirestoreValue>;
  createTime?: string;
  updateTime?: string;
}

let cachedConfig: FirebaseAppletConfig | null = null;

export function getFirebaseServerConfig(): FirebaseAppletConfig {
  if (cachedConfig) return cachedConfig;
  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  const raw = fs.readFileSync(configPath, 'utf-8');
  const parsed = JSON.parse(raw) as FirebaseAppletConfig;
  if (!parsed.projectId || parsed.projectId === 'remixed-project-id') {
    throw new Error('Firebase project configuration is missing or not provisioned.');
  }
  cachedConfig = parsed;
  return parsed;
}

function getAdminAuth() {
  const config = getFirebaseServerConfig();
  const adminApp = getApps().length
    ? getApp()
    : initializeApp({ projectId: config.projectId });
  return getAuth(adminApp);
}

export async function verifyBearerFirebaseToken(
  authorizationHeader: string | undefined
): Promise<VerifiedFirebaseCaller> {
  if (!authorizationHeader || !authorizationHeader.startsWith('Bearer ')) {
    throw new HttpAuthError(401, 'Authentication required. Please sign in to your FitWeb account.');
  }
  const idToken = authorizationHeader.slice('Bearer '.length).trim();
  if (!idToken) {
    throw new HttpAuthError(401, 'Missing Firebase authentication token.');
  }

  try {
    const decoded = await getAdminAuth().verifyIdToken(idToken);
    if (!decoded.uid || !/^[a-zA-Z0-9_-]{1,128}$/.test(decoded.uid)) {
      throw new HttpAuthError(401, 'Invalid authenticated user identifier.');
    }
    return {
      uid: decoded.uid,
      email: typeof decoded.email === 'string' ? decoded.email : null,
      idToken,
    };
  } catch (error) {
    if (error instanceof HttpAuthError) throw error;
    throw new HttpAuthError(
      401,
      'Your sign-in session could not be verified. Please sign in again and retry.'
    );
  }
}

export class HttpAuthError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function decodeFirestoreValue(val: FirestoreValue | undefined): unknown {
  if (!val) return undefined;
  if ('stringValue' in val) return val.stringValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('booleanValue' in val) return Boolean(val.booleanValue);
  if ('nullValue' in val) return null;
  if ('timestampValue' in val) return val.timestampValue;
  if ('mapValue' in val) {
    const out: Record<string, unknown> = {};
    const fields = val.mapValue.fields ?? {};
    for (const [k, v] of Object.entries(fields)) {
      out[k] = decodeFirestoreValue(v);
    }
    return out;
  }
  if ('arrayValue' in val) {
    return (val.arrayValue.values ?? []).map((item) => decodeFirestoreValue(item));
  }
  return undefined;
}

export function decodeFirestoreDocument(doc: FirestoreDocument): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (doc.name) {
    const parts = doc.name.split('/');
    out.id = parts[parts.length - 1];
  }
  const fields = doc.fields ?? {};
  for (const [key, val] of Object.entries(fields)) {
    out[key] = decodeFirestoreValue(val);
  }
  return out;
}

function getFirestoreRestBase(): string {
  const config = getFirebaseServerConfig();
  const dbId = config.firestoreDatabaseId && config.firestoreDatabaseId.trim()
    ? config.firestoreDatabaseId.trim()
    : '(default)';
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    config.projectId
  )}/databases/${encodeURIComponent(dbId)}/documents`;
}

async function fetchUserProfileRest(
  uid: string,
  idToken: string,
  fallbackEmail: string | null
): Promise<UserProfileRecord> {
  const url = `${getFirestoreRestBase()}/users/${encodeURIComponent(uid)}`;
  const res = await fetch(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
  });

  if (res.status === 404) {
    return sanitizeUserProfileInput(uid, {
      email: fallbackEmail ?? 'athlete@fitweb.local',
    });
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Firestore profile read failed (${res.status}): ${text || res.statusText}`);
  }

  const rawDoc = (await res.json()) as FirestoreDocument;
  const decoded = decodeFirestoreDocument(rawDoc);
  return sanitizeUserProfileInput(uid, decoded as Partial<UserProfileRecord>);
}

async function runOwnerSubcollectionQuery(
  uid: string,
  idToken: string,
  subcollection: string,
  limitCount = 365
): Promise<Record<string, unknown>[]> {
  const url = `${getFirestoreRestBase()}/users/${encodeURIComponent(uid)}:runQuery`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId: subcollection }],
        where: {
          fieldFilter: {
            field: { fieldPath: 'uid' },
            op: 'EQUAL',
            value: { stringValue: uid },
          },
        },
        limit: limitCount,
      },
    }),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(
      `Firestore query failed on ${subcollection} (${res.status}): ${text || res.statusText}`
    );
  }

  const rows = (await res.json()) as Array<{ document?: FirestoreDocument }>;
  const docs: Record<string, unknown>[] = [];
  for (const row of rows) {
    if (row.document) {
      const decoded = decodeFirestoreDocument(row.document);
      if (decoded.uid === uid) {
        docs.push(decoded);
      }
    }
  }
  return docs;
}

function asStr(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : fallback;
}

function asNum(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function asNullableNum(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function decodeOptionalProvenanceFields(d: Record<string, unknown>): RecordProvenanceFields {
  const out: RecordProvenanceFields = {};
  if (
    typeof d.provenanceOrigin === 'string' &&
    PERSISTED_PROVENANCE_ORIGINS.includes(d.provenanceOrigin as PersistedProvenanceOrigin)
  ) {
    out.provenanceOrigin = d.provenanceOrigin as PersistedProvenanceOrigin;
  }
  if (
    typeof d.verificationStatus === 'string' &&
    PERSISTED_VERIFICATION_STATUSES.includes(d.verificationStatus as PersistedVerificationStatus)
  ) {
    out.verificationStatus = d.verificationStatus as PersistedVerificationStatus;
  }
  if (typeof d.excludeFromAnalytics === 'boolean') {
    out.excludeFromAnalytics = d.excludeFromAnalytics;
  }
  if (typeof d.flagReason === 'string' && d.flagReason.trim().length > 0) {
    out.flagReason = d.flagReason.slice(0, 200);
  }
  return out;
}

function encodeFirestoreValue(val: unknown): FirestoreValue {
  if (val === null || val === undefined) {
    return { nullValue: null };
  }
  if (typeof val === 'string') {
    return { stringValue: val };
  }
  if (typeof val === 'boolean') {
    return { booleanValue: val };
  }
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return { nullValue: null };
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map((item) => encodeFirestoreValue(item)) } };
  }
  if (typeof val === 'object') {
    const fields: Record<string, FirestoreValue> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v !== undefined) {
        fields[k] = encodeFirestoreValue(v);
      }
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function encodeFirestoreFields(obj: object): Record<string, FirestoreValue> {
  const fields: Record<string, FirestoreValue> = {};
  for (const [key, val] of Object.entries(obj)) {
    if (key === 'id' || val === undefined) continue;
    fields[key] = encodeFirestoreValue(val);
  }
  return fields;
}

function getFirestoreDocumentResourcePrefix(): string {
  const config = getFirebaseServerConfig();
  const dbId =
    config.firestoreDatabaseId && config.firestoreDatabaseId.trim()
      ? config.firestoreDatabaseId.trim()
      : '(default)';
  return `projects/${config.projectId}/databases/${dbId}/documents`;
}

function getFirestoreCommitUrl(): string {
  const config = getFirebaseServerConfig();
  const dbId =
    config.firestoreDatabaseId && config.firestoreDatabaseId.trim()
      ? config.firestoreDatabaseId.trim()
      : '(default)';
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    config.projectId
  )}/databases/${encodeURIComponent(dbId)}/documents:commit`;
}

async function runFirestoreCommit(idToken: string, writes: unknown[]): Promise<void> {
  if (writes.length === 0) return;
  const url = getFirestoreCommitUrl();
  // Batch in chunks of 350 to stay safely below Firestore's 500-write transaction limit
  for (let i = 0; i < writes.length; i += 350) {
    const chunk = writes.slice(i, i + 350);
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ writes: chunk }),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(
        `Firestore commit failed (${res.status}): ${text || res.statusText}`
      );
    }
  }
}

export async function ensureUserProfileExistsRest(
  caller: VerifiedFirebaseCaller
): Promise<UserProfileRecord> {
  const { uid, idToken, email } = caller;
  const url = `${getFirestoreRestBase()}/users/${encodeURIComponent(uid)}`;
  const res = await fetch(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
  });

  if (res.ok) {
    const rawDoc = (await res.json()) as FirestoreDocument;
    return sanitizeUserProfileInput(uid, decodeFirestoreDocument(rawDoc) as Partial<UserProfileRecord>);
  }

  if (res.status !== 404) {
    const text = await res.text().catch(() => '');
    throw new Error(`Firestore profile check failed (${res.status}): ${text || res.statusText}`);
  }

  const initialProfile = sanitizeUserProfileInput(uid, {
    email: email ?? 'athlete@fitweb.local',
  });
  const docName = `${getFirestoreDocumentResourcePrefix()}/users/${uid}`;
  await runFirestoreCommit(idToken, [
    {
      update: {
        name: docName,
        fields: encodeFirestoreFields(initialProfile),
      },
      currentDocument: { exists: false },
      updateTransforms: [
        { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
        { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
      ],
    },
  ]);

  return initialProfile;
}

export interface SyncWriteEntry<T extends object> {
  docId: string;
  mode: 'create' | 'update';
  data: T;
}

export interface SyncCommitBundle {
  healthMetrics: Array<SyncWriteEntry<HealthMetricDoc>>;
  sleepRecords: Array<SyncWriteEntry<SleepRecordDoc>>;
  activityLogs: Array<SyncWriteEntry<ActivityLogDoc>>;
  workouts: Array<SyncWriteEntry<WorkoutRecordDoc>>;
  nutritionLogs: Array<SyncWriteEntry<NutritionLogDoc>>;
  bodyMeasurements: Array<SyncWriteEntry<BodyMeasurementDoc>>;
}

export async function commitGoogleHealthSyncWrites(
  caller: VerifiedFirebaseCaller,
  plan: SyncCommitBundle,
  deviceMetadata?: {
    status: 'not_configured' | 'disconnected' | 'connected';
    lastSyncedAt: string;
    grantedScopesCount: number;
  }
): Promise<void> {
  const { uid, idToken } = caller;
  await ensureUserProfileExistsRest(caller);

  const prefix = `${getFirestoreDocumentResourcePrefix()}/users/${uid}`;
  const writes: unknown[] = [];

  const pushCollectionWrites = <T extends object>(
    subcollection: string,
    entries: Array<SyncWriteEntry<T>>,
    updatableFields: string[]
  ) => {
    for (const entry of entries) {
      const name = `${prefix}/${subcollection}/${entry.docId}`;
      const fields = encodeFirestoreFields(entry.data);
      if (entry.mode === 'create') {
        writes.push({
          update: { name, fields },
          currentDocument: { exists: false },
          updateTransforms: [
            { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
            { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
          ],
        });
      } else {
        const presentUpdatable = updatableFields.filter((f) => f in fields);
        writes.push({
          update: { name, fields },
          updateMask: { fieldPaths: presentUpdatable },
          currentDocument: { exists: true },
          updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
        });
      }
    }
  };

  pushCollectionWrites('healthMetrics', plan.healthMetrics, [
    'source',
    'hrvMs',
    'rhrBpm',
    'recoveryScore',
    'readinessState',
    'notes',
    'sourceDetail',
    'provenanceOrigin',
    'verificationStatus',
    'excludeFromAnalytics',
    'flagReason',
  ]);
  pushCollectionWrites('sleepRecords', plan.sleepRecords, [
    'source',
    'deepMinutes',
    'remMinutes',
    'lightMinutes',
    'awakeMinutes',
    'efficiencyPct',
    'sleepActualMinutes',
    'sleepPerformancePct',
    'sourceDetail',
    'provenanceOrigin',
    'verificationStatus',
    'excludeFromAnalytics',
    'flagReason',
  ]);
  pushCollectionWrites('activityLogs', plan.activityLogs, [
    'source',
    'steps',
    'activeCalories',
    'totalEnergyKcal',
    'strainScore',
    'activeMinutes',
    'sourceDetail',
    'provenanceOrigin',
    'verificationStatus',
    'excludeFromAnalytics',
    'flagReason',
  ]);
  pushCollectionWrites('workouts', plan.workouts, [
    'date',
    'source',
    'title',
    'category',
    'durationMin',
    'zone1Min',
    'zone2Min',
    'zone3Min',
    'zone4Min',
    'zone5Min',
    'strainScore',
    'caloriesBurned',
    'sourceDetail',
    'provenanceOrigin',
    'verificationStatus',
    'excludeFromAnalytics',
    'flagReason',
  ]);
  pushCollectionWrites('nutritionLogs', plan.nutritionLogs, [
    'source',
    'calories',
    'proteinGrams',
    'carbsGrams',
    'fatGrams',
    'hydrationMl',
    'sourceDetail',
    'provenanceOrigin',
    'verificationStatus',
    'excludeFromAnalytics',
    'flagReason',
  ]);
  pushCollectionWrites('bodyMeasurements', plan.bodyMeasurements, [
    'source',
    'weightKg',
    'bodyFatPct',
    'waistCm',
    'notes',
    'sourceDetail',
    'provenanceOrigin',
    'verificationStatus',
    'excludeFromAnalytics',
    'flagReason',
  ]);

  if (deviceMetadata) {
    const connUrl = `${getFirestoreRestBase()}/users/${encodeURIComponent(uid)}/connections/google_health`;
    const connCheck = await fetch(connUrl, {
      method: 'GET',
      headers: { Authorization: `Bearer ${idToken}` },
    });
    const safeCount = Math.max(0, Math.min(50, Math.round(deviceMetadata.grantedScopesCount)));
    const safeLastSyncedAt = (deviceMetadata.lastSyncedAt || 'Never').slice(0, 64);
    const connPayload = {
      uid,
      provider: 'google_health',
      status: deviceMetadata.status,
      lastSyncedAt: safeLastSyncedAt,
      grantedScopesCount: safeCount,
    };
    const connName = `${prefix}/connections/google_health`;
    if (connCheck.status === 404) {
      writes.push({
        update: { name: connName, fields: encodeFirestoreFields(connPayload) },
        currentDocument: { exists: false },
        updateTransforms: [
          { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
          { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
        ],
      });
    } else if (connCheck.ok) {
      writes.push({
        update: { name: connName, fields: encodeFirestoreFields(connPayload) },
        updateMask: { fieldPaths: ['status', 'lastSyncedAt', 'grantedScopesCount'] },
        currentDocument: { exists: true },
        updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
      });
    }
  }

  await runFirestoreCommit(idToken, writes);
}

export async function fetchAuthenticatedUserHealthStore(
  caller: VerifiedFirebaseCaller
): Promise<AuthenticatedUserHealthStore> {
  const { uid, idToken, email } = caller;

  const [
    profile,
    rawHealth,
    rawSleep,
    rawActivity,
    rawWorkouts,
    rawNutrition,
    rawBody,
    rawMessages,
  ] = await Promise.all([
    fetchUserProfileRest(uid, idToken, email),
    runOwnerSubcollectionQuery(uid, idToken, 'healthMetrics'),
    runOwnerSubcollectionQuery(uid, idToken, 'sleepRecords'),
    runOwnerSubcollectionQuery(uid, idToken, 'activityLogs'),
    runOwnerSubcollectionQuery(uid, idToken, 'workouts'),
    runOwnerSubcollectionQuery(uid, idToken, 'nutritionLogs'),
    runOwnerSubcollectionQuery(uid, idToken, 'bodyMeasurements'),
    runOwnerSubcollectionQuery(uid, idToken, 'coachMessages', 40),
  ]);

  const healthMetrics: HealthMetricDoc[] = rawHealth
    .map((d) => {
      const readinessRaw = asStr(d.readinessState, 'Moderate');
      const readinessState: HealthMetricDoc['readinessState'] =
        readinessRaw === 'Optimal' ||
        readinessRaw === 'Moderate' ||
        readinessRaw === 'Low' ||
        readinessRaw === 'Incomplete'
          ? readinessRaw
          : 'Moderate';
      const detail = asStr(d.sourceDetail);
      return {
        uid,
        date: asStr(d.date),
        source: (d.source === 'google_health' ? 'google_health' : 'manual') as
          | 'manual'
          | 'google_health',
        hrvMs: asNullableNum(d.hrvMs),
        rhrBpm: asNullableNum(d.rhrBpm),
        recoveryScore: asNullableNum(d.recoveryScore),
        readinessState,
        notes: asStr(d.notes),
        ...(detail ? { sourceDetail: detail } : {}),
        ...decodeOptionalProvenanceFields(d),
      };
    })
    .filter((d) => Boolean(d.date))
    .sort((a, b) => a.date.localeCompare(b.date));

  const sleepRecords: SleepRecordDoc[] = rawSleep
    .map((d) => {
      const detail = asStr(d.sourceDetail);
      return {
        uid,
        date: asStr(d.date),
        source: (d.source === 'google_health' ? 'google_health' : 'manual') as
          | 'manual'
          | 'google_health',
        deepMinutes: asNum(d.deepMinutes),
        remMinutes: asNum(d.remMinutes),
        lightMinutes: asNum(d.lightMinutes),
        awakeMinutes: asNum(d.awakeMinutes),
        efficiencyPct: asNum(d.efficiencyPct),
        sleepActualMinutes: asNum(d.sleepActualMinutes),
        sleepPerformancePct: asNum(d.sleepPerformancePct),
        ...(detail ? { sourceDetail: detail } : {}),
        ...decodeOptionalProvenanceFields(d),
      };
    })
    .filter((d) => Boolean(d.date))
    .sort((a, b) => a.date.localeCompare(b.date));

  const activityLogs: ActivityLogDoc[] = rawActivity
    .map((d) => {
      const detail = asStr(d.sourceDetail);
      const activeMin = asNullableNum(d.activeMinutes);
      const totalEnergyKcal = asNullableNum(d.totalEnergyKcal);
      return {
        uid,
        date: asStr(d.date),
        source: (d.source === 'google_health' ? 'google_health' : 'manual') as
          | 'manual'
          | 'google_health',
        steps: asNum(d.steps),
        activeCalories: asNullableNum(d.activeCalories),
        ...(totalEnergyKcal !== null ? { totalEnergyKcal } : {}),
        strainScore: asNum(d.strainScore),
        ...(activeMin !== null ? { activeMinutes: activeMin } : {}),
        ...(detail ? { sourceDetail: detail } : {}),
        ...decodeOptionalProvenanceFields(d),
      };
    })
    .filter((d) => Boolean(d.date))
    .sort((a, b) => a.date.localeCompare(b.date));

  const workouts: WorkoutRecordDoc[] = rawWorkouts
    .map((d) => {
      const detail = asStr(d.sourceDetail);
      return {
        id: asStr(d.id),
        uid,
        date: asStr(d.date),
        source: (d.source === 'google_health' ? 'google_health' : 'manual') as
          | 'manual'
          | 'google_health',
        title: asStr(d.title),
        category: asStr(d.category, 'Other') as WorkoutRecordDoc['category'],
        durationMin: asNum(d.durationMin),
        zone1Min: asNum(d.zone1Min),
        zone2Min: asNum(d.zone2Min),
        zone3Min: asNum(d.zone3Min),
        zone4Min: asNum(d.zone4Min),
        zone5Min: asNum(d.zone5Min),
        strainScore: asNum(d.strainScore),
        caloriesBurned: asNum(d.caloriesBurned),
        ...(detail ? { sourceDetail: detail } : {}),
        ...decodeOptionalProvenanceFields(d),
      };
    })
    .filter((d) => Boolean(d.date))
    .sort((a, b) => b.date.localeCompare(a.date));

  const nutritionLogs: NutritionLogDoc[] = rawNutrition
    .map((d) => {
      const detail = asStr(d.sourceDetail);
      return {
        uid,
        date: asStr(d.date),
        source: (d.source === 'google_health' ? 'google_health' : 'manual') as
          | 'manual'
          | 'google_health',
        calories: asNum(d.calories),
        proteinGrams: asNum(d.proteinGrams),
        carbsGrams: asNum(d.carbsGrams),
        fatGrams: asNum(d.fatGrams),
        hydrationMl: asNum(d.hydrationMl),
        ...(detail ? { sourceDetail: detail } : {}),
        ...decodeOptionalProvenanceFields(d),
      };
    })
    .filter((d) => Boolean(d.date))
    .sort((a, b) => a.date.localeCompare(b.date));

  const bodyMeasurements: BodyMeasurementDoc[] = rawBody
    .map((d) => {
      const detail = asStr(d.sourceDetail);
      return {
        uid,
        date: asStr(d.date),
        source: (d.source === 'google_health' ? 'google_health' : 'manual') as
          | 'manual'
          | 'google_health',
        weightKg: asNullableNum(d.weightKg),
        bodyFatPct: asNullableNum(d.bodyFatPct),
        waistCm: asNullableNum(d.waistCm),
        notes: asStr(d.notes),
        ...(detail ? { sourceDetail: detail } : {}),
        ...decodeOptionalProvenanceFields(d),
      };
    })
    .filter((d) => Boolean(d.date))
    .sort((a, b) => a.date.localeCompare(b.date));

  const coachMessages: CoachMessageDoc[] = rawMessages
    .map((d) => {
      const ts = typeof d.createdAt === 'string' ? Date.parse(d.createdAt) : Date.now();
      return {
        id: asStr(d.id),
        uid,
        role: (d.role === 'assistant' ? 'assistant' : 'user') as 'user' | 'assistant',
        content: asStr(d.content),
        contextDate: asStr(d.contextDate),
        createdAtMs: Number.isFinite(ts) ? ts : Date.now(),
      };
    })
    .filter((d) => Boolean(d.content))
    .sort((a, b) => (a.createdAtMs ?? 0) - (b.createdAtMs ?? 0));

  return {
    profile,
    healthMetrics,
    sleepRecords,
    activityLogs,
    workouts,
    nutritionLogs,
    bodyMeasurements,
    coachMessages,
  };
}
