import test from "node:test";
import assert from "node:assert/strict";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  checkRateLimit,
  _resetMemoryRateLimit,
  getClientIp,
} from "../../lib/api/rate-limit.ts";
import {
  compose,
  withValidation,
  withRateLimit,
  withIdempotency,
} from "../../lib/api/with-handler.ts";
import {
  _resetMemoryIdempotency,
} from "../../lib/api/idempotency.ts";

test.beforeEach(() => {
  _resetMemoryRateLimit();
  _resetMemoryIdempotency();
});

test("Rate Limiting: 429 is returned after exceeding rate limit", async () => {
  const testIp = `192.168.${Math.floor(Math.random() * 200)}.${Math.floor(Math.random() * 200)}`;
  const identifier = `${testIp}:test-${Date.now()}@example.com`;

  // Limit is 5 requests per minute for login
  for (let i = 0; i < 5; i++) {
    const res = await checkRateLimit("login", identifier);
    assert.equal(res.success, true, `Request ${i + 1} should succeed`);
    assert.equal(res.remaining, 4 - i);
  }

  // 6th request must fail with success = false
  const blocked = await checkRateLimit("login", identifier);
  assert.equal(blocked.success, false);
  assert.equal(blocked.remaining, 0);
  assert.ok(blocked.reset > 0);
});

test("Handler Wrapper: withRateLimit returns 429 with RATE_LIMITED code and Retry-After header", async () => {
  const uniqueIp = `10.0.${Math.floor(Math.random() * 200)}.${Math.floor(Math.random() * 200)}`;
  const uniqueEmail = `student-${Date.now()}-${Math.random()}@example.com`;

  const handler = withRateLimit("login")(async () => {
    return NextResponse.json({ success: true });
  });

  const makeReq = () =>
    new NextRequest("http://localhost:3000/api/v1/auth/login", {
      method: "POST",
      headers: {
        "x-forwarded-for": uniqueIp,
        "content-type": "application/json",
      },
    });

  // Exhaust 5 allowed attempts
  for (let i = 0; i < 5; i++) {
    const res = await handler(makeReq(), {
      body: { email: uniqueEmail },
    });
    assert.equal(res.status, 200);
  }

  // 6th attempt should be blocked
  const blockedRes = await handler(makeReq(), {
    body: { email: uniqueEmail },
  });
  assert.equal(blockedRes.status, 429);
  const data = await blockedRes.json();
  assert.equal(data.success, false);
  assert.equal(data.error.code, "RATE_LIMITED");
  assert.ok(blockedRes.headers.get("Retry-After"));
});

test("Validation: Invalid body returns 400 with VALIDATION_ERROR code and details", async () => {
  const schema = z.object({
    email: z.string().email("Invalid email format"),
    password: z.string().min(6, "Password too short"),
  });

  const handler = withValidation(schema)(async (_req, ctx) => {
    return NextResponse.json({ success: true, user: ctx.body });
  });

  // Invalid email and too-short password
  const req = new NextRequest("http://localhost:3000/api/v1/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "invalid-email", password: "123" }),
  });

  const res = await handler(req, {});
  assert.equal(res.status, 400);
  const json = await res.json();
  assert.equal(json.success, false);
  assert.equal(json.error.code, "VALIDATION_ERROR");
  assert.ok(Array.isArray(json.error.details));
  assert.equal(json.error.details.length >= 1, true);
});

test("Validation: Malformed JSON returns 400 with VALIDATION_ERROR code", async () => {
  const schema = z.object({ query: z.string() });
  const handler = withValidation(schema)(async () => {
    return NextResponse.json({ success: true });
  });

  const req = new NextRequest("http://localhost:3000/api/v1/ai/assistant", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "not a json string {{{",
  });

  const res = await handler(req, {});
  assert.equal(res.status, 400);
  const json = await res.json();
  assert.equal(json.success, false);
  assert.equal(json.error.code, "VALIDATION_ERROR");
});

test("Validation: Valid body successfully passes through to handler", async () => {
  const schema = z.object({
    fullName: z.string().min(2),
    email: z.string().email(),
  });

  let capturedBody = null;
  const handler = withValidation(schema)(async (_req, ctx) => {
    capturedBody = ctx.body;
    return NextResponse.json({ success: true, data: ctx.body });
  });

  const req = new NextRequest("http://localhost:3000/api/v1/contact", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      fullName: "Aradhya Jain",
      email: "aradhya@example.com",
    }),
  });

  const res = await handler(req, {});
  assert.equal(res.status, 200);
  const json = await res.json();
  assert.equal(json.success, true);
  assert.equal(capturedBody.fullName, "Aradhya Jain");
  assert.equal(capturedBody.email, "aradhya@example.com");
});

test("Idempotency: Missing Idempotency-Key returns 400 MISSING_IDEMPOTENCY_KEY", async () => {
  const handler = withIdempotency("test_scope")(async () => {
    return NextResponse.json({ success: true });
  });

  const req = new NextRequest("http://localhost:3000/api/v1/payments/create-order", {
    method: "POST",
  });

  const res = await handler(req, {});
  assert.equal(res.status, 400);
  const json = await res.json();
  assert.equal(json.success, false);
  assert.equal(json.error.code, "MISSING_IDEMPOTENCY_KEY");
});

test("Idempotency: Duplicate request with same Idempotency-Key returns identical initial response", async () => {
  let callCount = 0;
  const testKey = `unique-idem-key-${Date.now()}-${Math.random()}`;
  const handler = withIdempotency("payments_create_order")(async () => {
    callCount++;
    return NextResponse.json(
      { success: true, orderId: `ORDER_${callCount}` },
      { status: 201 }
    );
  });

  const makeReq = () =>
    new NextRequest("http://localhost:3000/api/v1/payments/create-order", {
      method: "POST",
      headers: {
        "idempotency-key": testKey,
      },
    });

  // First execution
  const firstRes = await handler(makeReq(), { user: { id: "user_1" } });
  assert.equal(firstRes.status, 201);
  const firstJson = await firstRes.json();
  assert.equal(firstJson.orderId, "ORDER_1");
  assert.equal(callCount, 1);

  // Duplicate execution with identical key
  const secondRes = await handler(makeReq(), { user: { id: "user_1" } });
  assert.equal(secondRes.status, 201);
  assert.equal(secondRes.headers.get("X-Idempotent-Replay"), "true");
  const secondJson = await secondRes.json();
  assert.equal(secondJson.orderId, "ORDER_1");
  assert.equal(callCount, 1); // Handler was not executed a second time
});

test("Rate Limiting: Upstash Redis is strictly required in production mode", async () => {
  const origNodeEnv = process.env.NODE_ENV;
  const origUrl = process.env.UPSTASH_REDIS_REST_URL;
  const origToken = process.env.UPSTASH_REDIS_REST_TOKEN;

  try {
    process.env.NODE_ENV = "production";
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;

    await assert.rejects(
      async () => {
        await checkRateLimit("login", "test");
      },
      /Missing required UPSTASH_REDIS_REST_URL or UPSTASH_REDIS_REST_TOKEN in production environment/
    );
  } finally {
    process.env.NODE_ENV = origNodeEnv;
    if (origUrl) process.env.UPSTASH_REDIS_REST_URL = origUrl;
    if (origToken) process.env.UPSTASH_REDIS_REST_TOKEN = origToken;
  }
});

test("Rate Limiting: APP_ENV=test flag is strictly ignored in production (VERCEL_ENV=production or non-test DB)", async () => {
  const origNodeEnv = process.env.NODE_ENV;
  const origVercelEnv = process.env.VERCEL_ENV;
  const origAppEnv = process.env.APP_ENV;
  const origDbUrl = process.env.DATABASE_URL;
  const origUrl = process.env.UPSTASH_REDIS_REST_URL;
  const origToken = process.env.UPSTASH_REDIS_REST_TOKEN;

  try {
    process.env.NODE_ENV = "production";
    process.env.APP_ENV = "test";
    process.env.DATABASE_URL = "postgresql://user:pass@localhost:5432/pravaah_production";
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;

    // Case A: Non-test database name - flag must be ignored
    await assert.rejects(
      async () => {
        await checkRateLimit("login", "test-prod-bypass");
      },
      /Missing required UPSTASH_REDIS_REST_URL or UPSTASH_REDIS_REST_TOKEN in production environment/
    );

    // Case B: VERCEL_ENV=production even with test database - flag must be ignored
    process.env.DATABASE_URL = "postgresql://user:pass@localhost:5432/pravaah_test";
    process.env.VERCEL_ENV = "production";

    await assert.rejects(
      async () => {
        await checkRateLimit("login", "test-vercel-prod");
      },
      /Missing required UPSTASH_REDIS_REST_URL or UPSTASH_REDIS_REST_TOKEN in production environment/
    );
  } finally {
    process.env.NODE_ENV = origNodeEnv;
    process.env.VERCEL_ENV = origVercelEnv;
    process.env.APP_ENV = origAppEnv;
    process.env.DATABASE_URL = origDbUrl;
    if (origUrl) process.env.UPSTASH_REDIS_REST_URL = origUrl;
    else delete process.env.UPSTASH_REDIS_REST_URL;
    if (origToken) process.env.UPSTASH_REDIS_REST_TOKEN = origToken;
    else delete process.env.UPSTASH_REDIS_REST_TOKEN;
  }
});

test("Rate Limiting: Safe runtime degradation to in-memory when Upstash is unreachable", async () => {
  const origNodeEnv = process.env.NODE_ENV;
  const origUrl = process.env.UPSTASH_REDIS_REST_URL;
  const origToken = process.env.UPSTASH_REDIS_REST_TOKEN;

  try {
    process.env.NODE_ENV = "development";
    // Configure invalid Upstash endpoint that cannot connect
    process.env.UPSTASH_REDIS_REST_URL = "https://invalid-non-existent-redis-endpoint.upstash.io";
    process.env.UPSTASH_REDIS_REST_TOKEN = "dummy_token";

    // Calling checkRateLimit must NOT throw; it falls back to in-memory and succeeds
    const res = await checkRateLimit("login", "test-fallback-user@example.com");
    assert.equal(res.success, true);
    assert.ok(res.remaining >= 0);
  } finally {
    process.env.NODE_ENV = origNodeEnv;
    if (origUrl) process.env.UPSTASH_REDIS_REST_URL = origUrl;
    else delete process.env.UPSTASH_REDIS_REST_URL;
    if (origToken) process.env.UPSTASH_REDIS_REST_TOKEN = origToken;
    else delete process.env.UPSTASH_REDIS_REST_TOKEN;
  }
});
