import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db } from './client';
import { handleFirestoreError, OperationType } from './errors';
import {
  DEC11_PREFILL_DATE,
  DEC11_PREFILL_FLAG_REASON,
  isDec11PrefillActivityLog,
  isDec11PrefillHealthMetric,
  isDec11PrefillSleepRecord,
  isRecordExcludedFromAnalytics,
  sanitizeUserProfileInput,
  type ActivityLogDoc,
  type BodyMeasurementDoc,
  type CoachMessageDoc,
  type DeviceConnectionDoc,
  type HealthMetricDoc,
  type NutritionLogDoc,
  type SleepRecordDoc,
  type UserProfileRecord,
  type WorkoutRecordDoc,
} from './validation';
import type {
  HealthDomainCollection,
  PersistedProvenanceOrigin,
  PersistedVerificationStatus,
} from '../../types/health';

export interface UserDashboardBundle {
  profile: UserProfileRecord;
  healthMetrics: HealthMetricDoc[];
  sleepRecords: SleepRecordDoc[];
  activityLogs: ActivityLogDoc[];
  workouts: WorkoutRecordDoc[];
  nutritionLogs: NutritionLogDoc[];
  bodyMeasurements: BodyMeasurementDoc[];
  deviceConnection: DeviceConnectionDoc | null;
  coachMessages: CoachMessageDoc[];
}

function generateSafeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now()}_${rand}`;
}

export async function ensureUserProfile(
  user: User,
  preferredDisplayName?: string
): Promise<UserProfileRecord> {
  const path = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const data = snap.data() as UserProfileRecord;
      return sanitizeUserProfileInput(user.uid, data);
    }

    const cleanPreferred = preferredDisplayName?.trim();
    const initialProfile = sanitizeUserProfileInput(user.uid, {
      displayName: cleanPreferred || user.displayName || user.email?.split('@')[0] || 'FitWeb Athlete',
      email: user.email ?? 'athlete@fitweb.local',
    });

    await setDoc(ref, {
      ...initialProfile,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return initialProfile;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateUserProfileRecord(
  uid: string,
  updates: Partial<UserProfileRecord>
): Promise<UserProfileRecord> {
  const path = `users/${uid}`;
  const ref = doc(db, 'users', uid);
  try {
    const snap = await getDoc(ref);
    const existing = snap.exists() ? (snap.data() as Partial<UserProfileRecord>) : {};
    const sanitized = sanitizeUserProfileInput(uid, {
      ...existing,
      ...updates,
    });
    await updateDoc(ref, {
      displayName: sanitized.displayName,
      email: sanitized.email,
      baselineHrvMs: sanitized.baselineHrvMs,
      baselineRhrBpm: sanitized.baselineRhrBpm,
      sleepTargetMinutes: sanitized.sleepTargetMinutes,
      dailyCalorieTarget: sanitized.dailyCalorieTarget,
      preferredUnitSystem: sanitized.preferredUnitSystem,
      updatedAt: serverTimestamp(),
    });
    return sanitized;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function saveHealthMetricRecord(
  uid: string,
  payload: HealthMetricDoc
): Promise<void> {
  const path = `users/${uid}/healthMetrics/${payload.date}`;
  const ref = doc(db, 'users', uid, 'healthMetrics', payload.date);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        source: payload.source,
        hrvMs: payload.hrvMs,
        rhrBpm: payload.rhrBpm,
        recoveryScore: payload.recoveryScore,
        readinessState: payload.readinessState,
        notes: payload.notes,
        provenanceOrigin: payload.provenanceOrigin ?? 'fitweb_manual',
        verificationStatus: payload.verificationStatus ?? 'user_logged',
        excludeFromAnalytics: payload.excludeFromAnalytics ?? false,
        flagReason: payload.flagReason ?? '',
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveSleepRecord(uid: string, payload: SleepRecordDoc): Promise<void> {
  const path = `users/${uid}/sleepRecords/${payload.date}`;
  const ref = doc(db, 'users', uid, 'sleepRecords', payload.date);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        source: payload.source,
        deepMinutes: payload.deepMinutes,
        remMinutes: payload.remMinutes,
        lightMinutes: payload.lightMinutes,
        awakeMinutes: payload.awakeMinutes,
        efficiencyPct: payload.efficiencyPct,
        sleepActualMinutes: payload.sleepActualMinutes,
        sleepPerformancePct: payload.sleepPerformancePct,
        provenanceOrigin: payload.provenanceOrigin ?? 'fitweb_manual',
        verificationStatus: payload.verificationStatus ?? 'user_logged',
        excludeFromAnalytics: payload.excludeFromAnalytics ?? false,
        flagReason: payload.flagReason ?? '',
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveActivityLogRecord(uid: string, payload: ActivityLogDoc): Promise<void> {
  const path = `users/${uid}/activityLogs/${payload.date}`;
  const ref = doc(db, 'users', uid, 'activityLogs', payload.date);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        source: payload.source,
        steps: payload.steps,
        activeCalories: payload.activeCalories,
        strainScore: payload.strainScore,
        provenanceOrigin: payload.provenanceOrigin ?? 'fitweb_manual',
        verificationStatus: payload.verificationStatus ?? 'user_logged',
        excludeFromAnalytics: payload.excludeFromAnalytics ?? false,
        flagReason: payload.flagReason ?? '',
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function addWorkoutRecord(
  uid: string,
  payload: Omit<WorkoutRecordDoc, 'id'>
): Promise<WorkoutRecordDoc> {
  const id = generateSafeId('wo');
  const path = `users/${uid}/workouts/${id}`;
  const ref = doc(db, 'users', uid, 'workouts', id);
  try {
    await setDoc(ref, {
      ...payload,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return { id, ...payload };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteWorkoutRecord(uid: string, workoutId: string): Promise<void> {
  const path = `users/${uid}/workouts/${workoutId}`;
  const ref = doc(db, 'users', uid, 'workouts', workoutId);
  try {
    await deleteDoc(ref);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function saveNutritionLogRecord(
  uid: string,
  payload: NutritionLogDoc
): Promise<void> {
  const path = `users/${uid}/nutritionLogs/${payload.date}`;
  const ref = doc(db, 'users', uid, 'nutritionLogs', payload.date);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        source: payload.source,
        calories: payload.calories,
        proteinGrams: payload.proteinGrams,
        carbsGrams: payload.carbsGrams,
        fatGrams: payload.fatGrams,
        hydrationMl: payload.hydrationMl,
        provenanceOrigin: payload.provenanceOrigin ?? 'fitweb_manual',
        verificationStatus: payload.verificationStatus ?? 'user_logged',
        excludeFromAnalytics: payload.excludeFromAnalytics ?? false,
        flagReason: payload.flagReason ?? '',
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveBodyMeasurementRecord(
  uid: string,
  payload: BodyMeasurementDoc
): Promise<void> {
  const path = `users/${uid}/bodyMeasurements/${payload.date}`;
  const ref = doc(db, 'users', uid, 'bodyMeasurements', payload.date);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        source: payload.source,
        weightKg: payload.weightKg,
        bodyFatPct: payload.bodyFatPct,
        waistCm: payload.waistCm,
        notes: payload.notes,
        provenanceOrigin: payload.provenanceOrigin ?? 'fitweb_manual',
        verificationStatus: payload.verificationStatus ?? 'user_logged',
        excludeFromAnalytics: payload.excludeFromAnalytics ?? false,
        flagReason: payload.flagReason ?? '',
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateRecordProvenanceMetadata(params: {
  uid: string;
  collectionName: HealthDomainCollection;
  docId: string;
  provenanceOrigin: PersistedProvenanceOrigin;
  verificationStatus: PersistedVerificationStatus;
  excludeFromAnalytics: boolean;
  flagReason: string;
}): Promise<void> {
  const path = `users/${params.uid}/${params.collectionName}/${params.docId}`;
  const ref = doc(db, 'users', params.uid, params.collectionName, params.docId);
  try {
    await updateDoc(ref, {
      provenanceOrigin: params.provenanceOrigin,
      verificationStatus: params.verificationStatus,
      excludeFromAnalytics: params.excludeFromAnalytics,
      flagReason: params.flagReason.trim().slice(0, 200),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function applyVerifiedDec11PrefillFlags(
  uid: string,
  bundle: Pick<UserDashboardBundle, 'healthMetrics' | 'sleepRecords' | 'activityLogs'>
): Promise<{
  flaggedCollections: Array<'healthMetrics' | 'sleepRecords' | 'activityLogs'>;
  skippedCollections: Array<'healthMetrics' | 'sleepRecords' | 'activityLogs'>;
}> {
  const flaggedCollections: Array<'healthMetrics' | 'sleepRecords' | 'activityLogs'> = [];
  const skippedCollections: Array<'healthMetrics' | 'sleepRecords' | 'activityLogs'> = [];

  const hm = bundle.healthMetrics.find((r) => r.date === DEC11_PREFILL_DATE);
  if (isDec11PrefillHealthMetric(hm) && !isRecordExcludedFromAnalytics(hm)) {
    await updateRecordProvenanceMetadata({
      uid,
      collectionName: 'healthMetrics',
      docId: DEC11_PREFILL_DATE,
      provenanceOrigin: 'fitweb_manual',
      verificationStatus: 'unverified_prefill',
      excludeFromAnalytics: true,
      flagReason: DEC11_PREFILL_FLAG_REASON,
    });
    flaggedCollections.push('healthMetrics');
  } else {
    skippedCollections.push('healthMetrics');
  }

  const sl = bundle.sleepRecords.find((r) => r.date === DEC11_PREFILL_DATE);
  if (isDec11PrefillSleepRecord(sl) && !isRecordExcludedFromAnalytics(sl)) {
    await updateRecordProvenanceMetadata({
      uid,
      collectionName: 'sleepRecords',
      docId: DEC11_PREFILL_DATE,
      provenanceOrigin: 'fitweb_manual',
      verificationStatus: 'unverified_prefill',
      excludeFromAnalytics: true,
      flagReason: DEC11_PREFILL_FLAG_REASON,
    });
    flaggedCollections.push('sleepRecords');
  } else {
    skippedCollections.push('sleepRecords');
  }

  const ac = bundle.activityLogs.find((r) => r.date === DEC11_PREFILL_DATE);
  if (isDec11PrefillActivityLog(ac) && !isRecordExcludedFromAnalytics(ac)) {
    await updateRecordProvenanceMetadata({
      uid,
      collectionName: 'activityLogs',
      docId: DEC11_PREFILL_DATE,
      provenanceOrigin: 'fitweb_manual',
      verificationStatus: 'unverified_prefill',
      excludeFromAnalytics: true,
      flagReason: DEC11_PREFILL_FLAG_REASON,
    });
    flaggedCollections.push('activityLogs');
  } else {
    skippedCollections.push('activityLogs');
  }

  return { flaggedCollections, skippedCollections };
}

export async function ensureDeviceConnectionMetadata(
  uid: string
): Promise<DeviceConnectionDoc> {
  const path = `users/${uid}/connections/google_health`;
  const ref = doc(db, 'users', uid, 'connections', 'google_health');
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      return snap.data() as DeviceConnectionDoc;
    }
    const initial: DeviceConnectionDoc = {
      uid,
      provider: 'google_health',
      status: 'not_configured',
      lastSyncedAt: 'Never',
      grantedScopesCount: 0,
    };
    await setDoc(ref, {
      ...initial,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return initial;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateDeviceConnectionMetadata(
  uid: string,
  updates: {
    status: 'not_configured' | 'disconnected' | 'connected';
    lastSyncedAt: string;
    grantedScopesCount: number;
  }
): Promise<DeviceConnectionDoc> {
  const path = `users/${uid}/connections/google_health`;
  const ref = doc(db, 'users', uid, 'connections', 'google_health');
  const safeCount = Math.max(0, Math.min(50, Math.round(updates.grantedScopesCount)));
  const safeLastSyncedAt = (updates.lastSyncedAt || 'Never').slice(0, 64);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      const created: DeviceConnectionDoc = {
        uid,
        provider: 'google_health',
        status: updates.status,
        lastSyncedAt: safeLastSyncedAt,
        grantedScopesCount: safeCount,
      };
      await setDoc(ref, {
        ...created,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return created;
    }
    await updateDoc(ref, {
      status: updates.status,
      lastSyncedAt: safeLastSyncedAt,
      grantedScopesCount: safeCount,
      updatedAt: serverTimestamp(),
    });
    return {
      uid,
      provider: 'google_health',
      status: updates.status,
      lastSyncedAt: safeLastSyncedAt,
      grantedScopesCount: safeCount,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function addCoachMessageRecord(
  uid: string,
  input: { role: 'user' | 'assistant'; content: string; contextDate: string }
): Promise<CoachMessageDoc> {
  const id = generateSafeId('msg');
  const path = `users/${uid}/coachMessages/${id}`;
  const ref = doc(db, 'users', uid, 'coachMessages', id);
  const cleanContent = input.content.trim().slice(0, 4000);
  try {
    await setDoc(ref, {
      uid,
      role: input.role,
      content: cleanContent,
      contextDate: input.contextDate,
      createdAt: serverTimestamp(),
    });
    return {
      id,
      uid,
      role: input.role,
      content: cleanContent,
      contextDate: input.contextDate,
      createdAtMs: Date.now(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteCoachMessageRecord(uid: string, messageId: string): Promise<void> {
  const path = `users/${uid}/coachMessages/${messageId}`;
  const ref = doc(db, 'users', uid, 'coachMessages', messageId);
  try {
    await deleteDoc(ref);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function clearCoachMessagesHistory(
  uid: string,
  messageIds: string[]
): Promise<void> {
  for (const id of messageIds) {
    await deleteCoachMessageRecord(uid, id);
  }
}

async function listOwnerCollection<T>(
  uid: string,
  subcollection: string
): Promise<T[]> {
  const path = `users/${uid}/${subcollection}`;
  try {
    const q = query(collection(db, 'users', uid, subcollection), where('uid', '==', uid), limit(365));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as object) }) as T);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchUserDashboardBundle(
  user: User,
  preferredDisplayName?: string
): Promise<UserDashboardBundle> {
  const profile = await ensureUserProfile(user, preferredDisplayName);
  const [
    healthMetrics,
    sleepRecords,
    activityLogs,
    workouts,
    nutritionLogs,
    bodyMeasurements,
    deviceConnection,
    rawCoachMessages,
  ] = await Promise.all([
    listOwnerCollection<HealthMetricDoc>(user.uid, 'healthMetrics'),
    listOwnerCollection<SleepRecordDoc>(user.uid, 'sleepRecords'),
    listOwnerCollection<ActivityLogDoc>(user.uid, 'activityLogs'),
    listOwnerCollection<WorkoutRecordDoc>(user.uid, 'workouts'),
    listOwnerCollection<NutritionLogDoc>(user.uid, 'nutritionLogs'),
    listOwnerCollection<BodyMeasurementDoc>(user.uid, 'bodyMeasurements'),
    ensureDeviceConnectionMetadata(user.uid),
    listOwnerCollection<CoachMessageDoc & { createdAt?: { toMillis?: () => number } }>(
      user.uid,
      'coachMessages'
    ),
  ]);

  const coachMessages: CoachMessageDoc[] = rawCoachMessages
    .map((m) => ({
      id: m.id,
      uid: m.uid,
      role: m.role,
      content: m.content,
      contextDate: m.contextDate,
      createdAtMs:
        typeof m.createdAt?.toMillis === 'function' ? m.createdAt.toMillis() : Date.now(),
    }))
    .sort((a, b) => (a.createdAtMs ?? 0) - (b.createdAtMs ?? 0));

  return {
    profile,
    healthMetrics: healthMetrics.sort((a, b) => a.date.localeCompare(b.date)),
    sleepRecords: sleepRecords.sort((a, b) => a.date.localeCompare(b.date)),
    activityLogs: activityLogs.sort((a, b) => a.date.localeCompare(b.date)),
    workouts: workouts.sort((a, b) => b.date.localeCompare(a.date)),
    nutritionLogs: nutritionLogs.sort((a, b) => a.date.localeCompare(b.date)),
    bodyMeasurements: bodyMeasurements.sort((a, b) => a.date.localeCompare(b.date)),
    deviceConnection,
    coachMessages,
  };
}
