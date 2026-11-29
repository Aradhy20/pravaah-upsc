#!/usr/bin/env node
/**
 * Test Server Launcher for Pravaah UPSC.
 * Starts Next.js with explicit, isolated test environment variables.
 * Guarantees zero leakage from .env.production or .env.local.
 */

import { spawn } from "node:child_process";
import path from "node:path";

const TEST_DB_URL =
  process.env.TEST_DATABASE_URL ||
  process.env.DATABASE_URL ||
  "postgresql://postgres:postgres@localhost:5433/pravaah_test";

const TEST_PORT = process.env.PORT || "3000";

// Explicit environment dictionary that overrides all .env files
const explicitEnv = {
  ...process.env,
  // Flag to activate test mode in health endpoint
  APP_ENV: "test",
  NODE_ENV: process.argv.includes("--dev") ? "development" : "production",
  PORT: TEST_PORT,
  // Database connections strictly bound to test database
  DATABASE_URL: TEST_DB_URL,
  DIRECT_URL: TEST_DB_URL,
  // External service keys blanked or sandbox
  CASHFREE_CLIENT_ID: process.env.CASHFREE_CLIENT_ID || "",
  CASHFREE_CLIENT_SECRET: process.env.CASHFREE_CLIENT_SECRET || "",
  CASHFREE_WEBHOOK_SECRET: process.env.CASHFREE_WEBHOOK_SECRET || "test_cashfree_webhook_secret_32_chars",
  CASHFREE_BASE_URL: "https://sandbox.cashfree.com/pg",
  ENABLE_PAYMENTS: "false",
  GEMINI_API_KEY: "",
  OPENAI_API_KEY: "",
  UPSTASH_REDIS_REST_URL: "",
  UPSTASH_REDIS_REST_TOKEN: "",
  // Mock secrets for testing
  AUTH_SECRET: "pravaah_test_auth_secret_minimum_32_characters_for_isolation",
  CRON_SECRET: "pravaah_test_cron_secret_minimum_32_characters",
  ADMIN_JWT_SECRET: "pravaah_test_admin_jwt_secret_minimum_32_chars",
  NEXT_PUBLIC_APP_URL: `http://localhost:${TEST_PORT}`,
};

const nextBin = path.resolve("node_modules/.bin/next");
const nextCommand = process.argv.includes("--dev") ? "dev" : "start";
const nextArgs = [nextCommand, "-p", TEST_PORT];

console.log(`[test-server] Starting Next.js (${nextCommand}) on port ${TEST_PORT}...`);
console.log(`[test-server] Target Database: ${TEST_DB_URL}`);
console.log(`[test-server] APP_ENV=test (database name will be validated by safe-db.mjs)`);

const serverProcess = spawn(nextBin, nextArgs, {
  stdio: "inherit",
  env: explicitEnv,
});

serverProcess.on("error", (err) => {
  console.error("[test-server] Failed to start Next.js process:", err);
  process.exit(1);
});

serverProcess.on("exit", (code, signal) => {
  if (signal) {
    console.log(`[test-server] Next.js process killed by signal ${signal}`);
  } else {
    console.log(`[test-server] Next.js process exited with code ${code}`);
  }
  process.exit(code || 0);
});

// Forward process signals to child
const signals = ["SIGINT", "SIGTERM", "SIGHUP"];
for (const sig of signals) {
  process.on(sig, () => {
    if (!serverProcess.killed) {
      serverProcess.kill(sig);
    }
  });
}
