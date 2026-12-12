# Nexus File Manager — Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants & Relationship Mapping

1. **Strict Ownership Hierarchy**: Every persisted Firestore document belongs to an authenticated, email-verified user under `/users/{userId}/...`, where `userId == request.auth.uid` and `data.ownerId == request.auth.uid`.
2. **PII Isolation (Split Collection)**: Email addresses and user profile details live exclusively at `/users/{userId}/private/profile`. No other authenticated user may `get` or `list` another user's private profile.
3. **Immutable Ownership & Creation Timestamps**: `ownerId` and `createdAt` cannot be modified after creation. All `createdAt` and `updatedAt` fields MUST equal `request.time`.
4. **Strict Key & Size Enforcement**: Every collection enforces exact `hasAll` + `hasOnly` key allowlists on `create`, action-scoped `affectedKeys().hasOnly(...)` on `update`, `.size()` limits on every string matching `firebase-blueprint.json`, and `isValidId()` regex validation on every single-document path ID.
5. **Terminal Immutability for Activity Logs**: `/users/{userId}/activity/{activityId}` records have terminal `status` (`completed` or `failed`) and forbid all client `update` operations.
6. **Zero-Trust List Queries**: Every `allow list` verifies `isOwner(userId) && resource.data.ownerId == request.auth.uid` without delegating filtering to the client.

## 2. The "Dirty Dozen" Adversarial Payloads

| # | Attack Class | Target Path | Adversarial Payload / Condition | Expected Result |
|---|--------------|-------------|---------------------------------|-----------------|
| 1 | **Identity Spoofing (Cross-User Write)** | `/users/victim_uid/bookmarks/bm_1` | Authenticated as `attacker_uid`, `ownerId: "victim_uid"` | `PERMISSION_DENIED` |
| 2 | **Owner Field Forgery** | `/users/attacker_uid/bookmarks/bm_1` | Authenticated as `attacker_uid`, `ownerId: "victim_uid"` | `PERMISSION_DENIED` |
| 3 | **Shadow Field Injection** | `/users/u1/private/profile` | Valid profile + ghost field `isAdmin: true` | `PERMISSION_DENIED` |
| 4 | **Unverified Email Write** | `/users/u1/bookmarks/bm_1` | `request.auth.token.email_verified == false` | `PERMISSION_DENIED` |
| 5 | **PII Cross-User Read** | `/users/victim_uid/private/profile` | `get` request by `attacker_uid` | `PERMISSION_DENIED` |
| 6 | **ID Poisoning (1.5KB / Invalid Chars)** | `/users/u1/bookmarks/bad$id..` or 200-char ID | Invalid doc ID violating `isValidId` | `PERMISSION_DENIED` |
| 7 | **Resource Exhaustion (Oversized String)** | `/users/u1/driveFavorites/fav_1` | `note` with 600 chars (> 500 `maxLength`) | `PERMISSION_DENIED` |
| 8 | **Timestamp Spoofing** | `/users/u1/bookmarks/bm_1` | `createdAt: "2020-01-01T00:00:00Z"` (`!= request.time`) | `PERMISSION_DENIED` |
| 9 | **Immutable Field Tampering** | `/users/u1/bookmarks/bm_1` (`update`) | Changing `createdAt` or `ownerId` during update | `PERMISSION_DENIED` |
| 10 | **Value Poisoning on Allowed Key** | `/users/u1/private/profile` (`update`) | `theme: "neon-invalid"` (invalid enum) or `gridColumns: 99` | `PERMISSION_DENIED` |
| 11 | **Terminal Activity Mutation** | `/users/u1/activity/act_1` (`update`) | Modifying `status` from `failed` to `completed` | `PERMISSION_DENIED` |
| 12 | **Global Catch-All Escape** | `/secrets/vault_keys` | Unmapped collection read/write by authenticated user | `PERMISSION_DENIED` |
