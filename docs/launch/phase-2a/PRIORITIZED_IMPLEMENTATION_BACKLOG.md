# PRIORITIZED IMPLEMENTATION BACKLOG (PHASE 2A)
**Project:** Pravaah UPSC  
**Date:** 28 November 2026  
**Auditor:** Independent Engineering & Product Reliability Audit Team  
**Scope:** Actionable findings organized strictly by priority (P0 Critical, P1 High, P2 Medium, P3 Future)

---

## P0 — CRITICAL (MUST RESOLVE BEFORE PUBLIC SIGNUPS / LAUNCH)

### 1. Remove Runtime DDL Execution from Registration API
- **Priority:** P0 — Critical
- **Problem:** `app/api/v1/auth/register/route.ts` executes `await ensureUserProfileSchema()` on every student signup request. This helper executes `ALTER TABLE "UserProfile" ADD COLUMN IF NOT EXISTS ...`.
- **Evidence:** Lines 14 and 45 in `app/api/v1/auth/register/route.ts`. DDL acquires an `ACCESS EXCLUSIVE` table lock in PostgreSQL. Under concurrent registration traffic, this creates lock contention, serialization failures, and serverless timeout spikes.
- **Affected Files:**
  - `app/api/v1/auth/register/route.ts`
  - `lib/schema-sync.ts`
- **Recommended Fix:** Remove `ensureUserProfileSchema()` call from `app/api/v1/auth/register/route.ts`. Ensure all column additions are executed exclusively at build/deploy time via `scripts/deploy_db_setup.mjs` or `prisma migrate deploy`. Registration must execute pure transactional DML.
- **Dependencies:** Migration `20261124230000_sync_all_schema_tables_and_columns.sql` is already applied.
- **Risk Assessment:** Low risk fix; high risk if left unchanged (production database lock contention).
- **Acceptance Criteria:** `app/api/v1/auth/register/route.ts` contains zero `ALTER TABLE` calls; registration executes in < 30ms; all tests pass.
- **Required Test:** `npx tsx --test tests/phase_2a_isolated_registration.test.mjs`

### 2. Remediate Incomplete Orphaned User Account (`cmwuyrtuq0001ve7ange6jfwd`)
- **Priority:** P0 — Critical (Account Recovery)
- **Problem:** A student registered on Nov 24, 2026 (17:23:55 UTC) during the unhandled schema mismatch exception. The `User` record was created, but the transaction aborted before creating `UserProfile` and `UserSubscription`. Attempting to register again triggers `HTTP 409 Conflict: Email already registered`.
- **Evidence:** Database audit identified user `cmwuyrtuq0001ve7ange6jfwd` with `role: ASPIRANT`, valid `passwordHash`, but 0 profiles and 0 subscriptions.
- **Affected Records:**
  - Table: `User` (ID: `cmwuyrtuq0001ve7ange6jfwd`)
- **Recommended Fix:** Run an authorized remediation script that executes an atomic transaction creating the missing `UserProfile` and `UserSubscription` (Free Aspirant tier) for this user ID. Do NOT delete or reset the user's password without explicit owner authorization.
- **Dependencies:** Owner confirmation of recovery method (Option A: Backfill missing profile/subscription, preserving existing password).
- **Risk Assessment:** Zero risk to other students; restores access for affected user.
- **Acceptance Criteria:** User `cmwuyrtuq0001ve7ange6jfwd` has exactly 1 `UserProfile` and 1 active `UserSubscription`; user can log in with original credentials.
- **Required Test:** Query `UserProfile` and `UserSubscription` where `userId = 'cmwuyrtuq0001ve7ange6jfwd'`.

---

## P1 — HIGH (REQUIRED BEFORE COMMERCIAL MONETIZATION / PRE-EXAM SPRINT)

### 3. Expand CSAT PYQ Coverage (2011–2020)
- **Priority:** P1 — High
- **Problem:** The published question bank contains 482 CSAT questions (spanning 2021–2024, plus selected foundational sets). Pre-2021 CSAT papers are absent from the local PDF archive.
- **Evidence:** Database query shows CSAT Paper 2 questions: 80 (2024), 80 (2023), 80 (2022), 80 (2021). Years 2011–2020 are not yet in the published database.
- **Affected Modules:**
  - `/csat-coach`
  - `/exam-simulator` (CSAT track)
- **Recommended Fix:** Ingest official UPSC CSAT Paper 2 PDFs for 2011–2020 (80 questions × 10 years = 800 questions), run extraction via `extract_examgoal_pdfs.py`, map to official answer keys, and promote to `Question` table.
- **Dependencies:** Official UPSC PDF papers and answer keys for 2011–2020.
- **Risk Assessment:** Low risk; purely additive question bank expansion.
- **Acceptance Criteria:** CSAT question count increases from 482 to 1,282+ with 100% official UPSC keys.
- **Required Test:** `npx tsx --test tests/iasboard_feature_database_connectivity.test.mjs`

### 4. Upgrade Password Hashing to Adaptive KDF (Argon2id / Scrypt)
- **Priority:** P1 — High
- **Problem:** Password hashing in `lib/auth.ts` currently uses single-pass `crypto.createHash("sha256")` with a static salt.
- **Evidence:** Lines 85–88 in `lib/auth.ts`.
- **Affected Files:**
  - `lib/auth.ts`
  - `app/api/v1/auth/login/route.ts`
  - `app/api/v1/auth/register/route.ts`
- **Recommended Fix:** Implement adaptive hashing via `scrypt` (native Node.js) or `argon2id` with per-user salt. Implement transparent rehashing on successful user login to migrate legacy SHA-256 hashes without forcing user password resets.
- **Dependencies:** None (Node.js native `crypto.scrypt` can be used without external C-bindings).
- **Risk Assessment:** Low if backward-compatible fallback is maintained during migration.
- **Acceptance Criteria:** New signups hash via scrypt; existing logins verify SHA-256 and re-hash to scrypt transparently.
- **Required Test:** Authentication test verifying login with legacy hash and new scrypt hash.

### 5. Cashfree Commercial Credentials Validation & Sandbox Staging
- **Priority:** P1 — High
- **Problem:** Payments are safely locked off (`ENABLE_PAYMENTS=false`). Commercial deployment requires active Cashfree production credentials and verification.
- **Evidence:** `lib/payments/payment-config.ts` enforces `ENABLE_PAYMENTS=false`.
- **Affected Files:**
  - `lib/payments/payment-config.ts`
  - Vercel environment variables (`CASHFREE_CLIENT_ID`, `CASHFREE_CLIENT_SECRET`, `CASHFREE_WEBHOOK_SECRET`)
- **Recommended Fix:**
  1. Obtain official production API keys and webhook secret from Cashfree Merchant Dashboard.
  2. Configure secrets in Vercel Production Environment.
  3. Execute automated sandbox payment order, verify webhook delivery and signature.
  4. Toggle `ENABLE_PAYMENTS=true`.
- **Dependencies:** Cashfree Merchant Account KYC and API credentials.
- **Risk Assessment:** High financial risk if enabled prematurely; safe while `ENABLE_PAYMENTS=false`.
- **Acceptance Criteria:** Order creation, hosted checkout redirect, and webhook subscription activation succeed in live test.
- **Required Test:** Cashfree sandbox payment transaction test.

---

## P2 — MEDIUM (USER EXPERIENCE & LEARNING ENHANCEMENT)

### 6. Bilingual Hindi Question Bank Parity Expansion (Remaining 1,462 Questions)
- **Priority:** P2 — Medium
- **Problem:** 1,100 of 2,562 questions have 100% verified Devanagari Hindi translations. 1,462 questions remain English-only.
- **Evidence:** `Question` table count of records with non-empty `contentHi` and `optionsHindiJson`.
- **Affected Routes:** `/prelims/pyqs`, `/practice`, `/exam-simulator` (Hindi language mode).
- **Recommended Fix:** Run automated translation pipeline with UPSC technical terminology dictionary for remaining 1,462 questions, followed by academic QA review.
- **Dependencies:** Technical glossary dictionary.
- **Acceptance Criteria:** Hindi availability reaches 100% (2,562 questions).
- **Required Test:** `node --test tests/examgoal_pdf_ingestion_and_question_bank.test.mjs`

### 7. Progressive Web App (PWA) Offline Question Caching
- **Priority:** P2 — Medium
- **Problem:** Aspirants studying in low-connectivity areas experience latency or load failures when moving between questions.
- **Affected Routes:** Mobile viewports across all practice modules.
- **Recommended Fix:** Add Next.js PWA manifest and service worker configuration to cache fetched questions, user bookmarks, and revision flashcards for offline review.
- **Acceptance Criteria:** Student can complete a 50-question mock test offline once loaded.

---

## P3 — LOW / FUTURE (LONG-TERM COMPETITIVE DIFFERENTIATION)

### 8. Multi-Perspective Mains Answer Evaluation Engine
- **Priority:** P3 — Low
- **Problem:** Mains evaluator currently evaluates answers via single-pass model evaluation.
- **Recommended Fix:** Introduce ensemble evaluation scoring: (1) Content & Substantive Coverage, (2) Structure & Flow, (3) Diagrams & Value Addition, (4) UPSC Directive Compliance (Analyze vs Evaluate vs Elucidate).

### 9. Voice & Audio Mode for UPSC Personality Test Simulation
- **Priority:** P3 — Low
- **Problem:** Interview module currently provides text-based situational dilemmas.
- **Recommended Fix:** Integrate WebRTC / WebSocket streaming for real-time oral interview simulations with speech cadence and filler-word analysis.
