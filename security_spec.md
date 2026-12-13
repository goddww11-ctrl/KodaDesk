# Security Specification — KodaDesk

## 1. Data Invariants
1. **Strict Ownership & Master Gate**: Every project belongs to `ownerId == request.auth.uid`. Every task, AI progress report, and OpenCode session under `/projects/{projectId}` requires the parent project to exist and belong to `request.auth.uid`.
2. **Identity Integrity**: `ownerId` and `uid` fields must equal `request.auth.uid` on create and remain immutable on update.
3. **Temporal Integrity**: `createdAt` and `updatedAt` must equal `request.time` on create; `createdAt` is immutable on update and `updatedAt == request.time`.
4. **Verified Auth**: All read/write access requires `request.auth != null && request.auth.token.email_verified == true`.
5. **PII Isolation**: User profile documents (`/users/{userId}`) and OpenCode settings (`/users/{userId}/settings/{settingId}`) are readable and writable solely by `request.auth.uid == userId`.
6. **Terminal State Locking**: OpenCode execution sessions cannot be mutated once `status` reaches `'completed'` or `'failed'`.
7. **Shadow Field & Payload Bounds**: Every document enforces exact `keys().hasAll(...) && keys().hasOnly(...)` on create, `affectedKeys().hasOnly(...)` on update, bounded strings, and bounded arrays (`<= 10` tags/bottlenecks, `<= 20` subtasks).

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unauthenticated Read/Write**: Read `/projects/p1` with `auth == null` -> `PERMISSION_DENIED`.
2. **Unverified Email Spoof**: Write project with `auth.token.email_verified == false` -> `PERMISSION_DENIED`.
3. **Cross-Tenant Project Read**: User B reads User A's `/projects/p1` or `/projects/p1/tasks/t1` -> `PERMISSION_DENIED`.
4. **Owner Spoofing on Create**: User B creates project with `ownerId: "userA"` -> `PERMISSION_DENIED`.
5. **Shadow Field Injection**: Create task with extra ghost field `isAdminApproved: true` -> `PERMISSION_DENIED`.
6. **Orphaned Task Write**: Create task under non-existent `/projects/missing/tasks/t1` -> `PERMISSION_DENIED`.
7. **Path-Body Project Mismatch**: Create task at `/projects/p1/tasks/t1` with `projectId: "p2"` -> `PERMISSION_DENIED`.
8. **Client Timestamp Forgery**: Create task with client-forged `createdAt` != `request.time` -> `PERMISSION_DENIED`.
9. **Immutable Field Tampering**: Update task changing `ownerId`, `issueKey`, or `createdAt` -> `PERMISSION_DENIED`.
10. **ID Poisoning**: Create project or task with 200-char or invalid-char document ID (`proj$123!`) -> `PERMISSION_DENIED`.
11. **Array Exhaustion / Type Poisoning**: Create task with 25 tags or oversized string (> 4000 chars) -> `PERMISSION_DENIED`.
12. **Terminal State Mutation**: Update an `opencodeSessions` doc whose existing `status` is `'completed'` -> `PERMISSION_DENIED`.
