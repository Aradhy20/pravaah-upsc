# REGISTRATION AND MIGRATION REVIEW — PHASE 2A
**Document Version:** 1.0.0  
**Audit Date:** 2026-11-28  
**Scope:** Architectural Audit of Runtime DDL (`ensureUserProfileSchema`) vs. Versioned Prisma Migrations  
**Auditor:** Database Reliability Engineer & Security Specialist  

---

## 1. Executive Summary & Problem Analysis

In commit `01cd35f`, the reported fix for the production registration failure:
`Invalid prisma.user.create() invocation: The column 'UserProfile.strongSubjects' does not exist in the current database.`
introduced a runtime helper function `ensureUserProfileSchema()` in `lib/db-sync.ts`.

Inside `POST /api/v1/auth/register` (lines 58 and 147), the code executes:
```typescript
await ensureUserProfileSchema().catch(() => {});
```
which issues raw SQL Data Definition Language (DDL) statements directly against PostgreSQL during web request processing:
```sql
ALTER TABLE "UserProfile" 
ADD COLUMN IF NOT EXISTS "strongSubjects" TEXT,
ADD COLUMN IF NOT EXISTS "weakSubjects" TEXT,
ADD COLUMN IF NOT EXISTS "dailyStudyHours" DOUBLE PRECISION DEFAULT 4.0,
ADD COLUMN IF NOT EXISTS "preferredLanguage" TEXT DEFAULT 'en',
ADD COLUMN IF NOT EXISTS "preparationStage" TEXT DEFAULT 'BEGINNER',
ADD COLUMN IF NOT EXISTS "readinessIndex" DOUBLE PRECISION DEFAULT 0.0,
ADD COLUMN IF NOT EXISTS "targetExam" TEXT DEFAULT 'UPSC_CSE';
```

---

## 2. Production Risk Assessment of Runtime DDL

Executing DDL inside hot web request handlers introduces critical production hazards:

1. **Access Exclusive Locks & Concurrency Timeouts:**
   - In PostgreSQL, `ALTER TABLE ... ADD COLUMN` requires an `ACCESS EXCLUSIVE` lock on the target table.
   - Under concurrent student registration spikes or serverless scale-outs (e.g., dozens of lambdas executing `ensureUserProfileSchema()` simultaneously), concurrent `ALTER TABLE` statements block each other, causing connection pool exhaustion, transaction deadlocks, and HTTP 504 gateway timeouts.
2. **Violation of Principle of Least Privilege:**
   - In a hardened production architecture, web application database roles must only possess DML permissions (`SELECT`, `INSERT`, `UPDATE`, `DELETE`).
   - Requiring runtime DDL forces the production database user to maintain elevated schema alteration permissions (`ALTER TABLE`, `CREATE TABLE`), expanding the blast radius in the event of an SQL injection vulnerability.
3. **Migration Drift & Non-Reproducible Environments:**
   - Runtime modifications bypass versioned migration history. If a staging environment, local developer workstation, or database replica is provisioned using `prisma migrate deploy`, runtime alterations are missing unless they exist in `prisma/migrations/`.
4. **Serverless Cold-Start Overhead:**
   - Issuing raw SQL introspection and DDL commands on incoming request threads adds unnecessary latency to the user registration onboarding experience.

---

## 3. Preferred Target Architecture

1. **All Schema Alterations Must Reside in Versioned Migrations:**
   - Verification confirms that migration `prisma/migrations/20261124230000_sync_all_schema_tables_and_columns/migration.sql` ALREADY contains:
     ```sql
     ALTER TABLE "UserProfile" ADD COLUMN IF NOT EXISTS "strongSubjects" TEXT;
     ```
   - Schema alterations belong exclusively in `prisma migrate deploy` executed at deploy time (via `scripts/deploy_db_setup.mjs`).
2. **Purge DDL from Request Paths:**
   - Remove `ensureUserProfileSchema()` from `POST /api/v1/auth/register` and `POST /api/v1/user/preferences`.
   - Registration must execute strictly transactional DML (`prisma.$transaction(...)`).
3. **Fail-Safe Error Sanitization:**
   - If a required database column is ever missing in an unmigrated environment, the application must catch the Prisma error, log the structured issue internally, and return a sanitized, friendly error code (`SERVICE_INITIALIZATION_ERROR`) rather than attempting live DDL during student requests.
