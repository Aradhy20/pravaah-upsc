import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import {
  getAuthSecret,
  getCronSecret,
  getAdminJwtSecret,
  isTestAuthBypassAllowed,
  signSessionToken,
  verifySessionToken,
} from "../../lib/auth.js";
import { POST as cronPost } from "../../app/api/v1/cron/daily-ingest/route.js";
import { validatePaymentSecrets } from "../../lib/payments/payment-config.js";

const VALID_TEST_SECRET = "super_secure_32_character_long_auth_secret_for_tests";

test("Secrets Hardening: Production fails at runtime without AUTH_SECRET or if under 32 chars", () => {
  const originalEnv = process.env.NODE_ENV;
  const originalVercelEnv = process.env.VERCEL_ENV;
  const originalSecret = process.env.AUTH_SECRET;

  try {
    process.env.NODE_ENV = "production";
    delete process.env.VERCEL_ENV;
    delete process.env.AUTH_SECRET;

    // 1. Missing secret in production must throw
    assert.throws(
      () => getAuthSecret(),
      /AUTH_SECRET must be set and contain at least 32 characters in production/,
      "getAuthSecret must throw when AUTH_SECRET is missing in production"
    );

    assert.throws(
      () => signSessionToken("user_123"),
      /AUTH_SECRET must be set and contain at least 32 characters in production/,
      "signSessionToken must fail at runtime if AUTH_SECRET is missing in production"
    );

    // 2. Secret less than 32 chars must throw
    process.env.AUTH_SECRET = "short_secret_under_32";
    assert.throws(
      () => getAuthSecret(),
      /AUTH_SECRET must be set and contain at least 32 characters in production/,
      "getAuthSecret must throw when AUTH_SECRET has < 32 characters in production"
    );

    // 3. VERCEL_ENV=production must also enforce strict secret requirements
    delete process.env.NODE_ENV;
    process.env.VERCEL_ENV = "production";
    delete process.env.AUTH_SECRET;
    assert.throws(
      () => getAuthSecret(),
      /AUTH_SECRET must be set and contain at least 32 characters in production/,
      "getAuthSecret must throw when VERCEL_ENV is production"
    );
  } finally {
    process.env.NODE_ENV = originalEnv;
    if (originalVercelEnv !== undefined) process.env.VERCEL_ENV = originalVercelEnv;
    else delete process.env.VERCEL_ENV;
    if (originalSecret !== undefined) process.env.AUTH_SECRET = originalSecret;
    else delete process.env.AUTH_SECRET;
  }
});

test("Secrets Hardening: Forged or tampered tokens are strictly rejected", () => {
  const originalSecret = process.env.AUTH_SECRET;
  process.env.AUTH_SECRET = VALID_TEST_SECRET;

  try {
    const userId = "cmtestuser_secure_aspirant";
    const validToken = signSessionToken(userId);

    // Valid token must verify
    const verified = verifySessionToken(validToken);
    assert.equal(verified, userId, "Valid token must resolve to original userId");

    // Tampered payload
    const parts = validToken.split(":");
    const tamperedPayload = `cmforgeduser999:${parts[1]}:${parts[2]}`;
    assert.equal(verifySessionToken(tamperedPayload), null, "Tampered user ID must be rejected");

    // Tampered timestamp
    const tamperedTime = `${parts[0]}:1000000000000:${parts[2]}`;
    assert.equal(verifySessionToken(tamperedTime), null, "Tampered timestamp must be rejected");

    // Forged signature
    const forgedSig = crypto.createHmac("sha256", "different_random_secret_attacker_key_32c").update(`${parts[0]}:${parts[1]}`).digest("hex");
    const forgedToken = `${parts[0]}:${parts[1]}:${forgedSig}`;
    assert.equal(verifySessionToken(forgedToken), null, "Token signed with different secret must be rejected");

    // Expired token (> 30 days)
    const thirtyOneDaysAgo = Date.now() - 31 * 24 * 60 * 60 * 1000;
    const oldPayload = `${userId}:${thirtyOneDaysAgo}`;
    const oldSig = crypto.createHmac("sha256", VALID_TEST_SECRET).update(oldPayload).digest("hex");
    const expiredToken = `${oldPayload}:${oldSig}`;
    assert.equal(verifySessionToken(expiredToken), null, "Expired token (> 30 days) must be rejected");
  } finally {
    if (originalSecret !== undefined) process.env.AUTH_SECRET = originalSecret;
    else delete process.env.AUTH_SECRET;
  }
});

test("Secrets Hardening: Test auth bypass is strictly impossible in production mode", () => {
  const originalEnv = process.env.NODE_ENV;
  const originalVercelEnv = process.env.VERCEL_ENV;
  const originalBypass = process.env.ENABLE_TEST_AUTH_BYPASS;
  const originalSecret = process.env.AUTH_SECRET;

  process.env.AUTH_SECRET = VALID_TEST_SECRET;

  try {
    // 1. NODE_ENV = production with ENABLE_TEST_AUTH_BYPASS = true
    process.env.NODE_ENV = "production";
    delete process.env.VERCEL_ENV;
    process.env.ENABLE_TEST_AUTH_BYPASS = "true";

    assert.equal(isTestAuthBypassAllowed(), false, "Bypass must be false in NODE_ENV=production");
    assert.equal(verifySessionToken("cmtestrawcuid12345"), null, "Raw CUID must return null in production");
    assert.equal(verifySessionToken("usr-admin-user"), null, "Raw usr- prefix must return null in production");
    assert.equal(verifySessionToken("guest-aspirant"), null, "Raw guest-aspirant must return null in production");

    // 2. VERCEL_ENV = production with ENABLE_TEST_AUTH_BYPASS = true
    delete process.env.NODE_ENV;
    process.env.VERCEL_ENV = "production";

    assert.equal(isTestAuthBypassAllowed(), false, "Bypass must be false in VERCEL_ENV=production");
    assert.equal(verifySessionToken("cmtestrawcuid12345"), null, "Raw CUID must return null in VERCEL_ENV=production");

    // 3. In non-production test mode, bypass should function as expected for test suites
    process.env.NODE_ENV = "test";
    delete process.env.VERCEL_ENV;
    assert.equal(isTestAuthBypassAllowed(), true, "Bypass is allowed in NODE_ENV=test");
    assert.equal(verifySessionToken("cmtestrawcuid12345"), "cmtestrawcuid12345", "Raw CUID resolves in test mode");
  } finally {
    process.env.NODE_ENV = originalEnv;
    if (originalVercelEnv !== undefined) process.env.VERCEL_ENV = originalVercelEnv;
    else delete process.env.VERCEL_ENV;
    if (originalBypass !== undefined) process.env.ENABLE_TEST_AUTH_BYPASS = originalBypass;
    else delete process.env.ENABLE_TEST_AUTH_BYPASS;
    if (originalSecret !== undefined) process.env.AUTH_SECRET = originalSecret;
    else delete process.env.AUTH_SECRET;
  }
});

test("Secrets Hardening: Cron route rejects query param secret and enforces Bearer auth", async () => {
  const originalEnv = process.env.NODE_ENV;
  const originalVercelEnv = process.env.VERCEL_ENV;
  const originalCronSecret = process.env.CRON_SECRET;

  try {
    // 1. Missing CRON_SECRET in production must throw
    process.env.NODE_ENV = "production";
    delete process.env.VERCEL_ENV;
    delete process.env.CRON_SECRET;

    assert.throws(
      () => getCronSecret(),
      /CRON_SECRET must be configured in production/,
      "getCronSecret must throw if missing in production"
    );

    // 2. With valid CRON_SECRET configured:
    const testCronSecret = "test_cron_secret_token_123456789";
    process.env.CRON_SECRET = testCronSecret;

    // A. Query parameter ?secret= must be REJECTED (401)
    const queryOnlyReq = new Request(`http://localhost:3000/api/v1/cron/daily-ingest?secret=${testCronSecret}`, {
      method: "POST",
    });
    const queryRes = await cronPost(queryOnlyReq);
    assert.equal(queryRes.status, 401, "Query param secret must be rejected with 401");
    const queryJson = await queryRes.json();
    assert.equal(queryJson.success, false);

    // B. Missing authorization header must be REJECTED (401)
    const noAuthReq = new Request("http://localhost:3000/api/v1/cron/daily-ingest", {
      method: "POST",
    });
    const noAuthRes = await cronPost(noAuthReq);
    assert.equal(noAuthRes.status, 401, "Missing auth header must be rejected with 401");

    // C. Wrong bearer token must be REJECTED (401)
    const badAuthReq = new Request("http://localhost:3000/api/v1/cron/daily-ingest", {
      method: "POST",
      headers: { Authorization: "Bearer wrong_secret_key" },
    });
    const badAuthRes = await cronPost(badAuthReq);
    assert.equal(badAuthRes.status, 401, "Wrong bearer token must be rejected with 401");
  } finally {
    process.env.NODE_ENV = originalEnv;
    if (originalVercelEnv !== undefined) process.env.VERCEL_ENV = originalVercelEnv;
    else delete process.env.VERCEL_ENV;
    if (originalCronSecret !== undefined) process.env.CRON_SECRET = originalCronSecret;
    else delete process.env.CRON_SECRET;
  }
});

test("Secrets Hardening: ADMIN_JWT_SECRET runtime production validation", () => {
  const originalEnv = process.env.NODE_ENV;
  const originalVercelEnv = process.env.VERCEL_ENV;
  const originalAdminSecret = process.env.ADMIN_JWT_SECRET;

  try {
    process.env.NODE_ENV = "production";
    delete process.env.VERCEL_ENV;
    delete process.env.ADMIN_JWT_SECRET;

    assert.throws(
      () => getAdminJwtSecret(),
      /ADMIN_JWT_SECRET must be configured in production/,
      "getAdminJwtSecret must throw if missing in production"
    );

    process.env.ADMIN_JWT_SECRET = "valid_admin_secret_token";
    assert.equal(getAdminJwtSecret(), "valid_admin_secret_token", "Returns configured secret in production");
  } finally {
    process.env.NODE_ENV = originalEnv;
    if (originalVercelEnv !== undefined) process.env.VERCEL_ENV = originalVercelEnv;
    else delete process.env.VERCEL_ENV;
    if (originalAdminSecret !== undefined) process.env.ADMIN_JWT_SECRET = originalAdminSecret;
    else delete process.env.ADMIN_JWT_SECRET;
  }
});

test("Secrets Hardening: Payment secrets runtime validation in production when payments enabled", () => {
  const originalEnv = process.env.NODE_ENV;
  const originalVercelEnv = process.env.VERCEL_ENV;
  const originalPayments = process.env.ENABLE_PAYMENTS;
  const originalClientId = process.env.CASHFREE_CLIENT_ID;
  const originalClientSecret = process.env.CASHFREE_CLIENT_SECRET;
  const originalWebhookSecret = process.env.CASHFREE_WEBHOOK_SECRET;

  try {
    process.env.NODE_ENV = "production";
    delete process.env.VERCEL_ENV;
    process.env.ENABLE_PAYMENTS = "true";

    // 1. Missing CASHFREE_CLIENT_ID
    delete process.env.CASHFREE_CLIENT_ID;
    delete process.env.CASHFREE_CLIENT_SECRET;
    delete process.env.CASHFREE_WEBHOOK_SECRET;

    assert.throws(
      () => validatePaymentSecrets(),
      /CASHFREE_CLIENT_ID must be set in production when payments are enabled/,
      "validatePaymentSecrets must throw when CASHFREE_CLIENT_ID is missing"
    );

    // 2. Missing CASHFREE_CLIENT_SECRET
    process.env.CASHFREE_CLIENT_ID = "cf_app_id_test";
    assert.throws(
      () => validatePaymentSecrets(),
      /CASHFREE_CLIENT_SECRET must be set in production when payments are enabled/,
      "validatePaymentSecrets must throw when CASHFREE_CLIENT_SECRET is missing"
    );

    // 3. Missing CASHFREE_WEBHOOK_SECRET
    process.env.CASHFREE_CLIENT_SECRET = "cf_secret_key_test";
    assert.throws(
      () => validatePaymentSecrets(),
      /CASHFREE_WEBHOOK_SECRET must be set in production when payments are enabled/,
      "validatePaymentSecrets must throw when CASHFREE_WEBHOOK_SECRET is missing"
    );

    // 4. Valid credentials pass
    process.env.CASHFREE_WEBHOOK_SECRET = "cf_webhook_secret_test";
    assert.doesNotThrow(
      () => validatePaymentSecrets(),
      "validatePaymentSecrets must pass when all payment secrets are set"
    );
  } finally {
    process.env.NODE_ENV = originalEnv;
    if (originalVercelEnv !== undefined) process.env.VERCEL_ENV = originalVercelEnv;
    else delete process.env.VERCEL_ENV;
    if (originalPayments !== undefined) process.env.ENABLE_PAYMENTS = originalPayments;
    else delete process.env.ENABLE_PAYMENTS;
    if (originalClientId !== undefined) process.env.CASHFREE_CLIENT_ID = originalClientId;
    else delete process.env.CASHFREE_CLIENT_ID;
    if (originalClientSecret !== undefined) process.env.CASHFREE_CLIENT_SECRET = originalClientSecret;
    else delete process.env.CASHFREE_CLIENT_SECRET;
    if (originalWebhookSecret !== undefined) process.env.CASHFREE_WEBHOOK_SECRET = originalWebhookSecret;
    else delete process.env.CASHFREE_WEBHOOK_SECRET;
  }
});
