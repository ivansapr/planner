# Trip Planner Firestore Security Specification

## 1. Data Invariants
1. **Strict Ownership**: Every document in `/trips/{tripId}`, `/bookings/{bookingId}`, and `/userPreferences/{userId}` belongs exclusively to its `ownerId` (`request.auth.uid`), and writes require `request.auth.token.email_verified == true`.
2. **Relational Integrity**: Every `/bookings/{bookingId}` MUST reference an existing parent `/trips/{tripId}` whose `ownerId == request.auth.uid` (verified atomically via `existsAfter` / `getAfter` so single-batch creation succeeds while orphaned bookings are blocked).
3. **Immutability & Temporal Integrity**: `ownerId` and `createdAt` are immutable after creation. `createdAt` on create and `updatedAt` on create/update must strictly equal `request.time`.
4. **Volumetric & Key Hardening**: Every string enforces `.size()` limits synchronized with `firebase-blueprint.json`, every document ID matches `^[a-zA-Z0-9_\-]+$`, and `hasOnly` / `affectedKeys().hasOnly(...)` blocks shadow fields.
5. **No Blanket List Reads**: `allow list` explicitly checks `resource.data.ownerId == request.auth.uid` on `/trips` and `/bookings`; `/userPreferences` disallows `list` completely.

## 2. The "Dirty Dozen" Attack Payloads (All Must Return PERMISSION_DENIED)
1. **Identity Spoofing on Trip Create**: Create `/trips/trip-1` with `ownerId: "victim_uid"` while authenticated as `"attacker_uid"`.
2. **Unverified Email Write**: Create `/trips/trip-2` with `request.auth.token.email_verified == false`.
3. **Shadow Field Injection on Create**: Create `/trips/trip-3` with extra ghost key `isAdmin: true`.
4. **Shadow Field Injection on Update**: Update `/trips/trip-1` adding unknown key `role: "superuser"`.
5. **Orphaned Booking Create**: Create `/bookings/b-1` referencing non-existent `tripId: "ghost-trip"`.
6. **Cross-Tenant Booking Attachment**: Create `/bookings/b-2` with `ownerId: attacker` but `tripId` belonging to `victim_uid`.
7. **Immutable Field Tampering**: Update `/bookings/b-1` attempting to mutate `createdAt` or `ownerId`.
8. **Client-Forged Timestamp**: Create or update a Trip with a client-constructed timestamp instead of `request.time`.
9. **ID Poisoning**: Write `/trips/../../../etc/passwd` or a 300-char ID string.
10. **Denial-of-Wallet String Overflow**: Create `/bookings/b-3` with a 50,000-character `notes` field.
11. **Value Poisoning on Whitelisted Update Key**: Update `/trips/trip-1` changing `color` to `"neon_invalid"` or a boolean `true`.
12. **Cross-User Query Scraping**: List `/bookings` without filtering `ownerId == request.auth.uid`, or `get` `/userPreferences/victim_uid`.
