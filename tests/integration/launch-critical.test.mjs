import "../helpers/safe-db.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { prisma } from "../../lib/prisma.js";

const BASE_URL = process.env.TEST_BASE_URL || "http://localhost:3000";
const CASHFREE_SECRET =
  process.env.TEST_CASHFREE_WEBHOOK_SECRET ||
  (process.env.APP_ENV === "test"
    ? "test_cashfree_webhook_secret_32_chars"
    : process.env.CASHFREE_WEBHOOK_SECRET || "test_cashfree_webhook_secret_32_chars");

let ipCounter = 1;
function getHeaders(cookie = null, customIp = null) {
  const ip = customIp || `10.20.${Math.floor(ipCounter / 250)}.${(ipCounter++ % 250) + 1}`;
  const headers = {
    "Content-Type": "application/json",
    "X-Forwarded-For": ip,
  };
  if (cookie) {
    headers["Cookie"] = `pravaah_user_id=${cookie}`;
  }
  return headers;
}

function extractSessionCookie(res) {
  let cookieHeader = "";
  if (typeof res.headers.getSetCookie === "function") {
    cookieHeader = res.headers.getSetCookie().join("; ");
  } else {
    cookieHeader = res.headers.get("set-cookie") || "";
  }
  const match = cookieHeader.match(/pravaah_user_id=([^;]+)/);
  return match ? match[1] : null;
}

test("LAUNCH-CRITICAL SUITE", async (t) => {
  let userA = {
    email: `launch_user_a_${Date.now()}@example.com`,
    password: "Password123!Safe",
    fullName: "Aspirant Alpha",
    id: "",
    cookie: "",
  };

  let userB = {
    email: `launch_user_b_${Date.now()}@example.com`,
    password: "Password123!Safe",
    fullName: "Aspirant Beta",
    id: "",
    cookie: "",
  };

  let sampleQ1 = null;
  let sampleQ2 = null;

  await t.test("0. Setup: Ensure database fixtures and questions are accessible", async () => {
    const questions = await prisma.question.findMany({
      where: { paper: { code: "GS1" } },
      take: 2,
      orderBy: { questionNumber: "asc" },
      include: { options: true },
    });
    assert.ok(questions.length >= 2, "Must have at least 2 GS1 questions seeded");
    sampleQ1 = questions[0];
    sampleQ2 = questions[1];
  });

  await t.test("1. Auth Lifecycle: Register, Login, Profile & Revocation", async (t) => {
    // 1.1 Registration
    const regRes = await fetch(`${BASE_URL}/api/v1/auth/register`, {
      method: "POST",
      headers: getHeaders(),
      body: JSON.stringify({
        email: userA.email,
        password: userA.password,
        fullName: userA.fullName,
        targetYear: 2026,
      }),
    });

    assert.equal(regRes.status, 201, "Registration must return 201 Created");
    const regJson = await regRes.json();
    assert.equal(regJson.success, true);
    userA.id = regJson.data.id;
    assert.ok(userA.id, "Registered user must have an ID");

    // Also register user B for isolation tests
    const regBRes = await fetch(`${BASE_URL}/api/v1/auth/register`, {
      method: "POST",
      headers: getHeaders(),
      body: JSON.stringify({
        email: userB.email,
        password: userB.password,
        fullName: userB.fullName,
        targetYear: 2026,
      }),
    });
    assert.equal(regBRes.status, 201);
    const regBJson = await regBRes.json();
    userB.id = regBJson.data.id;

    // 1.2 Login for User A
    const loginRes = await fetch(`${BASE_URL}/api/v1/auth/login`, {
      method: "POST",
      headers: getHeaders(),
      body: JSON.stringify({
        email: userA.email,
        password: userA.password,
      }),
    });
    assert.equal(loginRes.status, 200, "Login must return 200 OK");
    const loginCookie = extractSessionCookie(loginRes);
    assert.ok(loginCookie, "Login response must set pravaah_user_id session cookie");
    userA.cookie = loginCookie;

    // Login for User B
    const loginBRes = await fetch(`${BASE_URL}/api/v1/auth/login`, {
      method: "POST",
      headers: getHeaders(),
      body: JSON.stringify({
        email: userB.email,
        password: userB.password,
      }),
    });
    assert.equal(loginBRes.status, 200);
    userB.cookie = extractSessionCookie(loginBRes);

    // 1.3 Authenticated profile retrieval
    const profileRes = await fetch(`${BASE_URL}/api/v1/user/profile`, {
      headers: getHeaders(userA.cookie),
    });
    assert.equal(profileRes.status, 200, "Profile should be accessible with active session");
    const profileJson = await profileRes.json();
    assert.equal(profileJson.data.email, userA.email);

    // 1.4 Logout & Session Revocation
    const logoutRes = await fetch(`${BASE_URL}/api/v1/auth/logout`, {
      method: "POST",
      headers: getHeaders(userA.cookie),
    });
    assert.equal(logoutRes.status, 200, "Logout must return 200 OK");

    // 1.5 Revoked session stops working
    const postLogoutProfile = await fetch(`${BASE_URL}/api/v1/user/profile`, {
      headers: getHeaders(userA.cookie),
    });
    assert.equal(postLogoutProfile.status, 401, "Revoked session must return 401 Unauthorized");

    // Re-login User A for remaining tests
    const reloginRes = await fetch(`${BASE_URL}/api/v1/auth/login`, {
      method: "POST",
      headers: getHeaders(),
      body: JSON.stringify({
        email: userA.email,
        password: userA.password,
      }),
    });
    userA.cookie = extractSessionCookie(reloginRes);
  });

  await t.test("2. Cross-User Data Isolation: Bookmarks, Notes & Attempts", async () => {
    // 2.1 User A bookmarks Question 1
    const bmRes = await fetch(`${BASE_URL}/api/v1/user/bookmarks`, {
      method: "POST",
      headers: getHeaders(userA.cookie),
      body: JSON.stringify({
        questionId: sampleQ1.id,
        folderTag: "High-Yield Polity",
      }),
    });
    assert.equal(bmRes.status, 200);

    // User A sees the bookmark
    const userABookmarks = await fetch(`${BASE_URL}/api/v1/user/bookmarks`, {
      headers: getHeaders(userA.cookie),
    });
    const aJson = await userABookmarks.json();
    assert.equal(aJson.data.length, 1);
    assert.equal(aJson.data[0].question.id, sampleQ1.id);

    // User B CANNOT see User A's bookmark
    const userBBookmarks = await fetch(`${BASE_URL}/api/v1/user/bookmarks`, {
      headers: getHeaders(userB.cookie),
    });
    const bJson = await userBBookmarks.json();
    assert.equal(bJson.data.length, 0, "User B must not see User A's bookmarks");

    // 2.2 User A writes a private study note
    const noteRes = await fetch(`${BASE_URL}/api/v1/user/notes`, {
      method: "POST",
      headers: getHeaders(userA.cookie),
      body: JSON.stringify({
        questionId: sampleQ1.id,
        content: "User A private study note on Article 14 equality doctrine.",
      }),
    });
    assert.equal(noteRes.status, 200);

    // User B CANNOT see User A's note
    const userBNotes = await fetch(`${BASE_URL}/api/v1/user/notes`, {
      headers: getHeaders(userB.cookie),
    });
    const bNotesJson = await userBNotes.json();
    assert.equal(bNotesJson.data.length, 0, "User B must not see User A's study notes");

    // 2.3 User A has a TestSession; User B attempts to submit User A's session
    const testRecord = await prisma.test.findFirst();
    assert.ok(testRecord, "Test fixture must exist");

    const sessionA = await prisma.testSession.create({
      data: {
        userId: userA.id,
        testId: testRecord.id,
        status: "IN_PROGRESS",
      },
    });

    const hijackRes = await fetch(`${BASE_URL}/api/v1/tests/session/submit`, {
      method: "POST",
      headers: {
        ...getHeaders(userB.cookie),
        "Idempotency-Key": `hijack-${Date.now()}`,
      },
      body: JSON.stringify({
        sessionId: sessionA.id,
        responses: [{ questionId: sampleQ1.id, selectedOption: "A" }],
      }),
    });

    assert.equal(hijackRes.status, 403, "Submitting another user's test session must return 403 Forbidden");
    const hijackJson = await hijackRes.json();
    assert.equal(hijackJson.error.code, "FORBIDDEN_SESSION_MISMATCH");
  });

  await t.test("3. Entitlement & Access Control: Paid Features (401/403)", async () => {
    // 3.1 Unauthenticated access to paid AI Mentor is rejected with 401
    const unauthAi = await fetch(`${BASE_URL}/api/v1/ai/mentor`, {
      method: "POST",
      headers: getHeaders(),
      body: JSON.stringify({ message: "Explain basic structure doctrine" }),
    });
    assert.equal(unauthAi.status, 401, "Unauthenticated access to paid AI mentor must return 401");

    // 3.2 Free-tier user access to paid AI Mentor is rejected with 403
    const freeTierAi = await fetch(`${BASE_URL}/api/v1/ai/mentor`, {
      method: "POST",
      headers: getHeaders(userA.cookie),
      body: JSON.stringify({ message: "Explain basic structure doctrine" }),
    });
    assert.equal(freeTierAi.status, 403, "Free-tier access to paid AI mentor must return 403 Forbidden");
    const freeAiJson = await freeTierAi.json();
    assert.equal(freeAiJson.error.code, "FORBIDDEN");

    // 3.3 Non-admin user access to Admin routes is rejected with 403
    const adminRes = await fetch(`${BASE_URL}/api/v1/admin/plans`, {
      headers: getHeaders(userA.cookie),
    });
    assert.equal(adminRes.status, 403, "Non-admin access to admin routes must return 403 Forbidden");
  });

  await t.test("4. Cashfree Webhook: Signature Validation, Single Activation & Replay Protection", async () => {
    // Setup a pending payment order for User B
    const proPlan = await prisma.plan.findUnique({ where: { code: "PRO" } });
    assert.ok(proPlan, "Plan PRO must exist in database");

    const orderId = `order_test_${Date.now()}`;
    const paymentOrder = await prisma.paymentOrder.create({
      data: {
        userId: userB.id,
        planId: proPlan.id,
        productId: "PRO",
        clientOrderId: orderId,
        gatewayOrderId: orderId,
        cashfreeOrderId: orderId,
        amount: 299,
        amountPaise: 29900,
        status: "PENDING",
        metadataJson: JSON.stringify({ billingInterval: "MONTHLY" }),
      },
    });

    const webhookPayload = JSON.stringify({
      data: {
        order: {
          order_id: orderId,
          order_amount: 299.0,
          order_currency: "INR",
        },
        payment: {
          cf_payment_id: `cf_pay_${Date.now()}`,
          payment_status: "SUCCESS",
          payment_amount: 299.0,
          payment_time: new Date().toISOString(),
          payment_message: "Paid successfully",
        },
      },
      event_time: new Date().toISOString(),
      type: "PAYMENT_SUCCESS_WEBHOOK",
    });

    const timestamp = Math.floor(Date.now() / 1000).toString();

    // 4.1 Bad Signature Rejected
    const badSigRes = await fetch(`${BASE_URL}/api/webhooks/cashfree`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-webhook-timestamp": timestamp,
        "x-webhook-signature": "bogus_invalid_signature_hex_or_base64",
      },
      body: webhookPayload,
    });
    assert.equal(badSigRes.status, 401, "Webhook with invalid signature must return 401");

    // 4.2 Valid Signature Activates Plan Once
    const payloadToSign = timestamp + webhookPayload;
    const validSignature = crypto
      .createHmac("sha256", CASHFREE_SECRET)
      .update(payloadToSign)
      .digest("base64");

    const eventId = `evt_${Date.now()}`;
    const validRes = await fetch(`${BASE_URL}/api/webhooks/cashfree`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-webhook-timestamp": timestamp,
        "x-webhook-signature": validSignature,
        "x-webhook-event-id": eventId,
      },
      body: webhookPayload,
    });

    assert.equal(validRes.status, 200, "Valid webhook must return 200 OK");
    const validJson = await validRes.json();
    assert.equal(validJson.success, true);

    // Verify order was marked PAID and user subscription updated to PRO
    const updatedOrder = await prisma.paymentOrder.findUnique({
      where: { id: paymentOrder.id },
    });
    assert.equal(updatedOrder.status, "PAID");

    const userBSub = await prisma.subscription.findFirst({
      where: { userId: userB.id, status: "ACTIVE" },
      include: { plan: true },
    });
    assert.ok(userBSub, "User B must have active subscription");
    assert.equal(userBSub.plan.code, "PRO", "Subscription must be upgraded to PRO");
    const firstPeriodEnd = userBSub.currentPeriodEnd.getTime();

    // 4.3 Replayed Webhook does not double-grant or extend period
    const replayRes = await fetch(`${BASE_URL}/api/webhooks/cashfree`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-webhook-timestamp": timestamp,
        "x-webhook-signature": validSignature,
        "x-webhook-event-id": validJson.eventId,
      },
      body: webhookPayload,
    });

    assert.equal(replayRes.status, 200, "Replayed webhook must return 200 acknowledged");
    const replayJson = await replayRes.json();
    assert.equal(replayJson.message, "EVENT_ALREADY_PROCESSED");

    const recheckSub = await prisma.subscription.findFirst({
      where: { userId: userB.id, status: "ACTIVE" },
    });
    assert.equal(
      recheckSub.currentPeriodEnd.getTime(),
      firstPeriodEnd,
      "Replayed webhook must not extend or duplicate subscription"
    );
  });

  await t.test("5. Mock Test Submission: Idempotency & UPSC Scoring Rules", async () => {
    const testRecord = await prisma.test.findFirst();
    const session = await prisma.testSession.create({
      data: {
        userId: userA.id,
        testId: testRecord.id,
        status: "IN_PROGRESS",
      },
    });

    // 1 correct answer (A: +2.0), 1 incorrect answer (B: -0.666) -> net: 1.334
    const idempotencyKey = `submit-idem-${Date.now()}`;
    const submitPayload = {
      sessionId: session.id,
      responses: [
        { questionId: sampleQ1.id, selectedOption: "A", timeSpent: 30 },
        { questionId: sampleQ2.id, selectedOption: "B", timeSpent: 45 },
      ],
    };

    // First submission
    const firstSubmit = await fetch(`${BASE_URL}/api/v1/tests/session/submit`, {
      method: "POST",
      headers: {
        ...getHeaders(userA.cookie),
        "Idempotency-Key": idempotencyKey,
      },
      body: JSON.stringify(submitPayload),
    });

    assert.equal(firstSubmit.status, 200, "First submission must return 200 OK");
    const firstJson = await firstSubmit.json();
    assert.equal(firstJson.success, true);
    assert.equal(firstJson.data.scorecard.attemptedCount, 2);
    assert.equal(firstJson.data.scorecard.correctCount, 1);
    assert.equal(firstJson.data.scorecard.incorrectCount, 1);
    // Net score: 2.0 - 0.667 = 1.33 (rounded to 2 decimal places per UPSC scoring)
    assert.equal(firstJson.data.scorecard.netScore, 1.33);

    // Duplicate submission with same Idempotency-Key
    const replaySubmit = await fetch(`${BASE_URL}/api/v1/tests/session/submit`, {
      method: "POST",
      headers: {
        ...getHeaders(userA.cookie),
        "Idempotency-Key": idempotencyKey,
      },
      body: JSON.stringify(submitPayload),
    });

    assert.equal(replaySubmit.status, 200);
    assert.equal(replaySubmit.headers.get("X-Idempotent-Replay"), "true");
    const replayJson = await replaySubmit.json();
    assert.equal(replayJson.data.scorecard.netScore, firstJson.data.scorecard.netScore);
  });

  await t.test("6. Daily Quiz: Exactly One Attempt Allowed per User per Day", async () => {
    const todayQuiz = await prisma.dailyQuiz.findFirst({
      include: { questions: true },
    });
    assert.ok(todayQuiz, "Daily quiz must exist");

    const answersMap = {};
    for (const q of todayQuiz.questions) {
      answersMap[q.id] = q.correctOption;
    }

    // Attempt 1
    const firstAttempt = await fetch(`${BASE_URL}/api/v1/quiz/daily/submit`, {
      method: "POST",
      headers: getHeaders(userA.cookie),
      body: JSON.stringify({
        quizId: todayQuiz.id,
        answers: answersMap,
      }),
    });

    assert.equal(firstAttempt.status, 200);
    const attempt1Json = await firstAttempt.json();
    assert.equal(attempt1Json.success, true);
    assert.equal(attempt1Json.result.correctCount, todayQuiz.questions.length);

    const attemptsCount1 = await prisma.dailyQuizAttempt.count({
      where: { userId: userA.id, dailyQuizId: todayQuiz.id },
    });
    assert.equal(attemptsCount1, 1, "Must have exactly 1 attempt record for this user and daily quiz");

    // Attempt 2 (resubmission on same day)
    const secondAttempt = await fetch(`${BASE_URL}/api/v1/quiz/daily/submit`, {
      method: "POST",
      headers: getHeaders(userA.cookie),
      body: JSON.stringify({
        quizId: todayQuiz.id,
        answers: answersMap,
      }),
    });

    assert.equal(secondAttempt.status, 200);
    const attemptsCount2 = await prisma.dailyQuizAttempt.count({
      where: { userId: userA.id, dailyQuizId: todayQuiz.id },
    });
    assert.equal(
      attemptsCount2,
      1,
      "Daily quiz must preserve exactly one attempt record per user per day"
    );
  });

  await t.test("7. Rate Limiter: Enforces 429 Status After Configured Limit", async () => {
    const burstEmail = `burst_${Date.now()}@test.pravaah.com`;

    // Limit is 5 login requests per minute per IP:email identifier
    for (let i = 0; i < 5; i++) {
      const res = await fetch(`${BASE_URL}/api/v1/auth/login`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Forwarded-For": "198.51.100.22",
        },
        body: JSON.stringify({
          email: burstEmail,
          password: "DefinitivelyWrongPassword",
        }),
      });
      // 401 invalid credentials is expected within quota
      assert.equal(res.status, 401, `Attempt ${i + 1} must be within rate limit`);
    }

    // 6th attempt must be rejected by rate limiter with 429
    const blockedRes = await fetch(`${BASE_URL}/api/v1/auth/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Forwarded-For": "198.51.100.22",
      },
      body: JSON.stringify({
        email: burstEmail,
        password: "DefinitivelyWrongPassword",
      }),
    });

    assert.equal(blockedRes.status, 429, "6th attempt must return HTTP 429 Rate Limited");
    const blockedJson = await blockedRes.json();
    assert.equal(blockedJson.success, false);
    assert.equal(blockedJson.error.code, "RATE_LIMITED");
    assert.ok(blockedRes.headers.get("Retry-After"), "Must include Retry-After header");
  });
});
