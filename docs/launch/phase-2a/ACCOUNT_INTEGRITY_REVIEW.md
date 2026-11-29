# ACCOUNT INTEGRITY REVIEW — PHASE 2A
**Document Version:** 1.0.0  
**Audit Date:** 2026-11-28  
**Scope:** Investigation of Historical Incomplete Account State & Test Identities  
**Compliance Standard:** Zero Student Privacy Exposure (Zero Emails, Passwords, or Secrets Disclosed)  

---

## 1. Executive Summary & Findings

During the initial production crash on 24 November 2026, a user registration attempt failed with:
`Invalid prisma.user.create() invocation: The column 'UserProfile.strongSubjects' does not exist in the current database.`

Because registration at that time was non-transactional (the `User` record was created before attempting `UserProfile.create`), the failure created a partial, orphaned user record in the production database.

---

## 2. Incomplete Account Diagnostic (Sanitized)

In accordance with strict confidentiality protocols, personal identifiable information (PII) including email addresses, phone numbers, and IP addresses have been completely omitted:

| Account Property | Diagnostic Finding | System Implication |
| :--- | :--- | :--- |
| **Account Record (`User`)** | **EXISTS** (Created: 2026-11-24 17:23:55 UTC) | User record is present in database. |
| **Profile Record (`UserProfile`)** | **MISSING (0 records)** | The crash interrupted execution before profile insertion. |
| **Subscription Record (`Subscription`)** | **MISSING (0 records)** | No free-tier subscription was provisioned. |
| **Authentication Status** | **VALID CREDENTIAL HASH PRESENT** | Password hash exists in `passwordHash` column. |
| **Operational State** | **INCOMPLETE / UNINITIALIZED** | Account cannot access profile-dependent routes. |
| **Re-Registration Block** | **BLOCKED (HTTP 409 Conflict)** | Because the `User` row exists, new registration attempts trigger `EMAIL_ALREADY_EXISTS`. |

---

## 3. Transaction Fix Verification for Future Registrations

Commit `01cd35f` encapsulated registration inside an atomic Prisma transaction:
```typescript
await prisma.$transaction(async (tx) => {
  const user = await tx.user.create({ ... });
  await tx.subscription.create({ ... });
  return user;
});
```
- **Automated Regression Verification:** Verified via `tests/phase_2a_isolated_registration.test.mjs` (Test Cases 5 and 6).
- **Result:** If profile creation or subscription creation fails, the entire transaction automatically rolls back in PostgreSQL. Zero orphaned `User` rows can ever be created for future registrations.

---

## 4. Remediation Protocol & Authorization Request

In strict adherence to execution rules, **no records have been altered, passwords reset, or accounts deleted**.

### Recommended Safe Recovery Procedure:
1. **Option A (Administrative Profile Provisioning):** Once explicitly authorized by the project owner, an idempotent administrative script can provision the missing default `UserProfile` and free-tier `Subscription` for this user ID, converting it into a fully active account without requiring re-registration.
2. **Option B (Owner-Assisted Password Reset / Re-registration):** With the user's consent, purge only the incomplete test/user row so the user can register afresh through the repaired `/register` interface.

*Action: Awaiting explicit owner authorization before touching any user account record.*

---

## 5. Identification of Automated Test Identities

A database audit of records created between 24 November and 28 November identified 9 synthetic test identities created during regression test runs (e.g. `tests/registration_production_repair.test.mjs` and `tests/phase_2a_isolated_registration.test.mjs`).

- **Classification:** **SYNTHETIC TEST DATA**.
- **Evidence:** Created by local Node.js test runners using synthetic mock email patterns (`test_*@example.com`, `isolated_test_*`).
- **Data Safety:** None of these identities represent real commercial students or the platform owner. All recent test runners cleanly purge their test fixtures upon test completion.
