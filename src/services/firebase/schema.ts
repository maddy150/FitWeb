/**
 * Prepared Firestore multi-user collection architecture for FitWeb.
 * Every user-owned document is strictly scoped under `users/{uid}` and
 * verified via Firebase Authentication + Firestore Security Rules in Phase 2.
 */

export interface FirestoreCollectionBlueprint {
  pathPattern: string;
  description: string;
  isolationRule: string;
  keyFields: string[];
}

export const FITWEB_FIRESTORE_COLLECTIONS: FirestoreCollectionBlueprint[] = [
  {
    pathPattern: '/users/{uid}',
    description: 'Private user profile, biometric baselines, and unit preferences.',
    isolationRule: 'request.auth != null && request.auth.uid == uid',
    keyFields: ['uid', 'displayName', 'email', 'baselineHrvMs', 'baselineRhrBpm', 'sleepTargetMinutes', 'updatedAt'],
  },
  {
    pathPattern: '/users/{uid}/healthMetrics/{dateId}',
    description: 'Daily HRV, RHR, computed recovery records, and optional provenance/verification metadata.',
    isolationRule: 'Owner read/write only; validated `source` (`manual` | `google_health`) and optional provenance enums',
    keyFields: ['date', 'source', 'hrvMs', 'rhrBpm', 'recoveryScore', 'provenanceOrigin', 'verificationStatus', 'excludeFromAnalytics', 'createdAt'],
  },
  {
    pathPattern: '/users/{uid}/workouts/{workoutId}',
    description: 'Individual training sessions, HR zone minutes, cardiovascular strain, and optional provenance metadata.',
    isolationRule: 'Owner read/write only; validated duration and HR bounds',
    keyFields: ['date', 'title', 'category', 'durationMin', 'strainScore', 'source', 'provenanceOrigin', 'verificationStatus'],
  },
  {
    pathPattern: '/users/{uid}/nutritionLogs/{dateId}',
    description: 'Daily calorie and macronutrient logs (protein, carbs, fat, hydration) with optional provenance metadata.',
    isolationRule: 'Owner read/write only; bounded numeric macro ranges',
    keyFields: ['date', 'calories', 'proteinGrams', 'carbsGrams', 'fatGrams', 'hydrationMl', 'source', 'provenanceOrigin'],
  },
  {
    pathPattern: '/users/{uid}/bodyMeasurements/{dateId}',
    description: 'Daily body weight and optional body composition measurements with provenance attribution.',
    isolationRule: 'Owner read/write only; bounded weight/composition ranges',
    keyFields: ['date', 'weightKg', 'bodyFatPct', 'waistCm', 'source', 'sourceDetail', 'provenanceOrigin', 'verificationStatus'],
  },
  {
    pathPattern: '/users/{uid}/connections/{providerId}',
    description: 'Non-secret wearable integration metadata (sync timestamps, granted scopes).',
    isolationRule: 'Owner read only; OAuth tokens never stored in client-readable Firestore documents',
    keyFields: ['provider', 'status', 'lastSyncedAt', 'grantedScopesCount'],
  },
];

export const PLANNED_SECURITY_PRINCIPLES = [
  'Server-side Firebase ID token verification for all `/api/*` AI & Health sync endpoints.',
  'Strict per-UID path isolation (`users/{uid}/...`) with zero cross-user list queries.',
  'Explicit `source` attribution (`manual` vs `google_health`) plus optional structured provenance (`provenanceOrigin`, `verificationStatus`, `excludeFromAnalytics`) enforced by schema validation.',
  'Zero secret keys or OAuth refresh tokens exposed in frontend code or Firestore public docs.',
];
