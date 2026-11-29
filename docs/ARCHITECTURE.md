# Pravaah UPSC — Architecture Specification & Technical Source of Truth

> **Scope**: High-signal system architecture, security invariants, data topology, and operational runbooks for Pravaah UPSC.

---

## 1. System Topology & Technology Stack

```
                                  [ Client Browser ]
                                          │
                        (HTTPS / Cookies: pravaah_user_id)
                                          ▼
                               [ Vercel Edge / CDN ]
                                          │
                         [ Next.js 14 App Router (Node.js) ]
                                          │
       ┌──────────────────┬───────────────┴───────────────┬──────────────────┐
       ▼                  ▼                               ▼                  ▼
[ PostgreSQL DB ]  [ Upstash Redis ]              [ Cashfree PG ]      [ AI Orchestration ]
(Prisma ORM)       (Rate Limiting & Idempotency)  (Payment Webhooks)   (Gemini + Fallback)
```

- **Framework**: Next.js 14 (App Router, Node.js Serverless runtime).
- **Database & ORM**: PostgreSQL 17 + Prisma ORM 5.
- **Cache & Rate Limiting**: Upstash Redis (REST API) with distributed sliding-window counters and 24h idempotency cache.
- **Payments Gateway**: Cashfree Payments API v2023-08-01 with HMAC-SHA256 signature verification.
- **AI Core**: Multi-provider pedagogical orchestrator (Google Gemini 1.5 Flash with automatic heuristic fallback).

---

## 2. Database Topology & Safe Migrations

```
                  ┌── DIRECT_URL (Port 5432) ──────► Prisma Migrations (CI / Manual)
[ Application ] ──┤
                  └── DATABASE_URL (Port 6543) ────► Runtime Connection Pool (PgBouncer)
```

- **Zero Build-Time Connections**: `npm run build` runs `prisma generate && next build`. Build steps never touch or connect to any database.
- **Gated Migrations**: Schema alterations occur strictly through `npm run db:migrate:deploy` (`prisma migrate deploy`). Fallback `prisma db push` is eliminated.
- **No Runtime DDL**: Runtime schema mutations and raw `ensureTable` scripts are deleted. All structural evolutions are versioned in `prisma/migrations/`.

---

## 3. Authentication, Passwords & Revocable Sessions

- **Password Hashing**: Memory-hard **Argon2id** (`@node-rs/argon2`). Legacy SHA-256 hashes are verified via constant-time comparison (`crypto.timingSafeEqual`) and seamlessly upgraded to Argon2id upon valid login.
- **Revocable Sessions**:
  - The `pravaah_user_id` cookie holds a random cryptographic CUID session token (`HttpOnly; Secure; SameSite=Lax; Max-Age=30d`).
  - Active sessions are validated against PostgreSQL `Session` table (`isRevoked = false` and `expiresAt > NOW()`). Cookie tampering cannot forge user or admin access.
  - Logging out immediately deletes the database row. Role or password mutations invoke `invalidateAllUserSessions(userId)` to terminate all concurrent sessions.

---

## 4. API Security, Rate Limiting & Idempotency

All sensitive mutations use composable wrappers ([`lib/api/with-handler.ts`](file:///Volumes/DevDrive/pravaah-upsc/lib/api/with-handler.ts)):
`compose(withAuth, withRateLimit(type), withIdempotency(scope), withValidation(schema))(handler)`

- **Standard Envelope**: All endpoints adhere to `{ success: true, data }` or `{ success: false, error: { code, message, details? } }`.
- **Distributed Rate Limiting**:
  - `login`: 5 req/min per IP + email.
  - `register` & `contact`: 5 req/hour per IP.
  - `/ai/*`: 20 req/min per user.
  - `payments/create-order`: 10 req/hour per user.
  - *Safety*: Missing Redis credentials strictly halts in production; falls back to memory store in development/test.
- **Idempotency**: Mandated via `Idempotency-Key` header on `payments/create-order` and `tests/session/submit`. Duplicate submissions return the identical initial payload with header `X-Idempotent-Replay: true`.

---

## 5. Pedagogical Engines & Asynchronous Processing

### A. Real SuperMemo-2 (SM-2) Spaced Repetition ([`lib/sm2.ts`](file:///Volumes/DevDrive/pravaah-upsc/lib/sm2.ts))
When questions are reviewed, recall quality $q \in [0, 5]$ updates `ReviewSchedule`:
- $EF' = \max(1.3, EF + (0.1 - (5 - q) \times (0.08 + (5 - q) \times 0.02)))$
- $q < 3$: resets `repetitions = 0` and `interval = 1 day`.
- $q \ge 3$: intervals scale: $1 \rightarrow 6 \rightarrow \text{round}(\text{interval} \times EF')$.

### B. Daily Quiz & Cron Scheduling ([`app/api/v1/cron/daily-ingest`](file:///Volumes/DevDrive/pravaah-upsc/app/api/v1/cron/daily-ingest/route.ts))
- **Timezone Anchor**: Daily quiz windows are calculated in `Asia/Kolkata` (UTC+5:30).
- **60-Day Recency Filter**: Questions used in `DailyQuiz` in the preceding 60 days are excluded.
- **Idempotent Date Seed**: Candidate pool is deterministically shuffled using a date-string seed (`dateSeededShuffle`).
- **Schedule**: Vercel Cron triggers daily at `18:30 UTC` (`00:00 IST`).

### C. Asynchronous Mains Answer Evaluation
- `POST /api/v1/mains/evaluate` verifies daily usage quota in `UserUsageLedger`, creates a `BackgroundJob` record (`status: QUEUED`), starts worker processing, and returns HTTP 202 with `{ jobId }`.
- Clients poll `GET /api/v1/jobs/[id]` for execution status (`QUEUED` $\rightarrow$ `RUNNING` $\rightarrow$ `SUCCESS` | `FAILED`).
- **Resilience**: 20-second timeout on primary Gemini API. If the provider times out or fails, automatically switches to the Pedagogical Heuristic Evaluation Engine.

---

## 6. Observability, Logging & Reconciliation

- **Health Probe**: `GET /api/v1/health` performs an active `SELECT 1` ping and reports build commit without leaking environment credentials.
- **Structured JSON Logging**: [`lib/logger.ts`](file:///Volumes/DevDrive/pravaah-upsc/lib/logger.ts) outputs timestamped JSON lines and provides a pluggable hook for Sentry exception tracking.
- **Payment Reconciliation**:
  - `GET/POST /api/v1/cron/reconcile-payments` scans orders pending $>10$ minutes, polls Cashfree for payment verification, and idempotently activates subscriptions via `activateSubscriptionFromOrder`.
  - *Vercel Hobby Note*: Vercel Hobby permits only 1 cron run per day. For sub-daily reconciliation (e.g. every 10 minutes), configure Upstash QStash to hit this endpoint with `Authorization: Bearer $CRON_SECRET`.
