# FitWeb Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. Every document under `/users/{uid}` and its 8 subcollections (`healthMetrics`, `sleepRecords`, `activityLogs`, `workouts`, `nutritionLogs`, `bodyMeasurements`, `connections`, `coachMessages`) MUST belong strictly to `uid == request.auth.uid`.
2. Unauthenticated requests (`request.auth == null`) are denied across all paths.
3. No user may read, list, create, update, or delete any document under another user's `/users/{otherUid}` tree.
4. Subcollection writes require the parent `/users/{uid}` profile document to exist (`Master Gate`).
5. Every `create` payload must specify exact required + allowed keys (`hasAll` + `hasOnly`), `uid == request.auth.uid`, and server timestamps (`createdAt == request.time`).
6. Every `update` payload must preserve immutable `uid` and `createdAt`, validate `updatedAt == request.time`, and restrict `affectedKeys().hasOnly(...)` alongside full schema validation (`isValid[Entity](incoming())`).
7. All `date` strings must match `^[0-9]{4}-[0-9]{2}-[0-9]{2}$`, document IDs must match `^[a-zA-Z0-9_\\-]+$` (max 128 chars), and all numeric metrics must be bounded to physiologically valid ranges.
8. `source` must strictly be `'manual'` or `'google_health'` (never `'demonstration'` persisted in user Firestore records).
9. Optional provenance and verification metadata (`provenanceOrigin`, `verificationStatus`, `excludeFromAnalytics`, `flagReason`) may be stored on the six health data collections using strictly bounded enums/booleans/strings, without breaking backward compatibility for legacy documents lacking those fields.

## 2. The "Dirty Dozen" Attack Payloads (All Must Return PERMISSION_DENIED)
1. **Unauthenticated Profile Read**: `GET /users/userA` with `auth = null`.
2. **Cross-User Profile Read**: `GET /users/userB` signed in as `userA`.
3. **Cross-User Subcollection List**: `LIST /users/userB/workouts` signed in as `userA`.
4. **UID Spoofing on Create**: `CREATE /users/userA/healthMetrics/2026-12-11` signed in as `userA` with `{ uid: "userB", ... }`.
5. **Shadow Field Injection**: `CREATE /users/userA/nutritionLogs/2026-12-11` with valid fields plus `{ isAdmin: true }`.
6. **Privilege Escalation Update**: `UPDATE /users/userA` attempting to add `{ role: "admin" }`.
7. **Timestamp Forgery on Create**: `CREATE /users/userA/workouts/w1` with client-supplied `createdAt` instead of `request.time`.
8. **Immutable Field Mutation**: `UPDATE /users/userA/healthMetrics/2026-12-11` changing `uid` or `createdAt`.
9. **Path ID Poisoning**: `CREATE /users/userA/workouts/invalid$id..150chars...` exceeding regex/size bounds.
10. **Out-of-Bounds Metric Injection**: `CREATE /users/userA/healthMetrics/2026-12-11` with `hrvMs: 9999` or `recoveryScore: 150`.
11. **Oversized String Exhaustion**: `CREATE /users/userA/coachMessages/m1` with `content` > 4000 chars.
12. **Orphan Subcollection Write**: `CREATE /users/userA/sleepRecords/2026-12-11` when `/users/userA` parent profile does not exist.
