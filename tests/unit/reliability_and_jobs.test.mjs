import test from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { GET as healthHandler } from "../../app/api/v1/health/route.ts";
import { logger } from "../../lib/logger.ts";
import { evaluateMainsAnswer } from "../../lib/mains-evaluation.ts";
import { GET as reconcileHandler } from "../../app/api/v1/cron/reconcile-payments/route.ts";

test("Health Endpoint: Returns structured system telemetry without leaking secrets", async () => {
  const res = await healthHandler();
  assert.ok(res.status === 200 || res.status === 503);

  const data = await res.json();
  assert.ok(data.status === "healthy" || data.status === "degraded");
  assert.ok(typeof data.timestamp === "string");
  assert.ok(typeof data.uptimeSeconds === "number");
  assert.ok(typeof data.version?.commit === "string");
  assert.ok(data.services?.database);

  // Strict check that no sensitive strings are leaked
  const jsonStr = JSON.stringify(data);
  assert.equal(jsonStr.includes("postgres:"), false);
  assert.equal(jsonStr.includes("secret"), false);
  assert.equal(jsonStr.includes("password"), false);
});

test("Structured Logger: Emits valid formatted JSON logs", () => {
  let capturedLog = "";
  const origLog = console.log;
  try {
    console.log = (msg) => {
      capturedLog = msg;
    };

    logger.info("Test audit message", { testKey: "testValue", runId: 101 });
    assert.ok(capturedLog.length > 0);
    const parsed = JSON.parse(capturedLog);
    assert.equal(parsed.level, "info");
    assert.equal(parsed.message, "Test audit message");
    assert.equal(parsed.context.testKey, "testValue");
    assert.equal(parsed.context.runId, 101);
    assert.ok(parsed.timestamp);
  } finally {
    console.log = origLog;
  }
});

test("Mains Evaluation Engine: Evaluates answer with fallback provider when external API unavailable", async () => {
  const dummyQuestion = {
    marks: 10,
    wordLimit: 150,
    paperCode: "GS2",
    questionText: "Discuss the essential constitutional safeguards for civil servants under Article 311.",
    frameworkGuidance: "Article 311 doctrine of pleasure exceptions inquiry natural justice administrative efficiency",
  };

  const dummyAnswer = `Article 311 of the Constitution of India provides critical institutional safeguards to civil servants against arbitrary dismissal, removal, or reduction in rank. Under Article 311(1), no civil servant can be dismissed by an authority subordinate to that by which they were appointed. Furthermore, Article 311(2) mandates a reasonable opportunity of being heard through a formal inquiry before any major penalty is imposed. 

However, this protection is not absolute. Clause 2 provides three specific exceptions: where a person is dismissed on the ground of conduct which has led to their conviction on a criminal charge; where the authority is satisfied that for reasons recorded in writing it is not reasonably practicable to hold such an inquiry; and in the interest of the security of the State.

The Supreme Court in Tulsiram Patel (1985) balanced administrative efficiency with constitutional natural justice. Thus, Article 311 creates an enduring civil service framework upholding institutional autonomy while ensuring accountability.`;

  const { data, provider } = await evaluateMainsAnswer(dummyQuestion, dummyAnswer);
  assert.ok(provider === "gemini" || provider === "heuristic_fallback");
  assert.ok(typeof data.totalScore === "number");
  assert.ok(data.totalScore > 0 && data.totalScore <= dummyQuestion.marks);
  assert.ok(Array.isArray(data.dimensions));
  assert.equal(data.dimensions.length, 4);
  assert.ok(Array.isArray(data.strengths));
  assert.ok(Array.isArray(data.missingPoints));
  assert.ok(data.wordCountCompliance);
});

test("Payment Reconcile Job: Rejects unauthorized requests without Bearer CRON_SECRET", async () => {
  const reqNoAuth = new NextRequest("http://localhost:3000/api/v1/cron/reconcile-payments");
  const resNoAuth = await reconcileHandler(reqNoAuth);
  assert.equal(resNoAuth.status, 401);

  const reqBadToken = new NextRequest("http://localhost:3000/api/v1/cron/reconcile-payments", {
    headers: { Authorization: "Bearer wrong-secret" },
  });
  const resBadToken = await reconcileHandler(reqBadToken);
  assert.equal(resBadToken.status, 401);
});
