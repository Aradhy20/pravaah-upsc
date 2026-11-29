#!/usr/bin/env node
/**
 * PRAVAAH UPSC — Local Integration Test Runner
 *
 * 1. Starts docker-compose.test.yml (PostgreSQL 16 on port 5433)
 * 2. Waits for PostgreSQL to be ready
 * 3. Deploys Prisma migrations & seeds minimal test fixtures
 * 4. Starts the test server using scripts/test-server.mjs
 * 5. Waits for http://localhost:3000/api/v1/health
 * 6. Executes integration test suite
 * 7. Gracefully tears down test server
 */

import { spawn, spawnSync, execSync } from "node:child_process";
import net from "node:net";
import { assertSafeDatabaseUrl } from "../tests/helpers/safe-db.mjs";

const TEST_DB_URL = "postgresql://postgres:postgres@localhost:5433/pravaah_test";
process.env.DATABASE_URL = TEST_DB_URL;
process.env.DIRECT_URL = TEST_DB_URL;
process.env.APP_ENV = "test";
process.env.NODE_ENV = "test";

assertSafeDatabaseUrl();

async function waitForPort(port, host = "localhost", timeoutMs = 30000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      await new Promise((resolve, reject) => {
        const socket = net.createConnection(port, host);
        socket.on("connect", () => {
          socket.destroy();
          resolve(true);
        });
        socket.on("error", (err) => {
          socket.destroy();
          reject(err);
        });
      });
      return true;
    } catch {
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  throw new Error(`Timed out waiting for ${host}:${port}`);
}

async function waitForHealth(timeoutMs = 60000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch("http://localhost:3000/api/v1/health");
      if (res.ok) {
        const body = await res.json();
        if (body.services?.database?.databaseName?.includes("test")) {
          return true;
        }
      }
    } catch {
      // server still starting
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error("Timed out waiting for test server health check");
}

async function run() {
  console.log("🐳 1. Starting test PostgreSQL database (port 5433)...");
  try {
    execSync("docker compose -f docker-compose.test.yml up -d", { stdio: "inherit" });
  } catch (err) {
    console.error("Failed to start docker compose test database:", err.message);
    process.exit(1);
  }

  console.log("⏳ 2. Waiting for Postgres port 5433...");
  await waitForPort(5433);
  console.log("✓ Postgres port 5433 is open.");

  console.log("📦 3. Applying Prisma migrations to test database...");
  execSync("npx prisma migrate deploy", {
    stdio: "inherit",
    env: { ...process.env, DATABASE_URL: TEST_DB_URL, DIRECT_URL: TEST_DB_URL },
  });

  console.log("🌱 4. Seeding minimal test fixtures...");
  execSync("npx tsx prisma/seed.test.ts", {
    stdio: "inherit",
    env: { ...process.env, DATABASE_URL: TEST_DB_URL, DIRECT_URL: TEST_DB_URL },
  });

  console.log("🚀 5. Starting isolated test server...");
  const server = spawn("node", ["scripts/test-server.mjs"], {
    stdio: "inherit",
    env: {
      ...process.env,
      DATABASE_URL: TEST_DB_URL,
      DIRECT_URL: TEST_DB_URL,
      APP_ENV: "test",
      PORT: "3000",
    },
  });

  const cleanup = () => {
    console.log("\n🧹 Shutting down test server...");
    if (server && !server.killed) {
      server.kill("SIGTERM");
    }
  };

  process.on("SIGINT", () => {
    cleanup();
    process.exit(1);
  });
  process.on("SIGTERM", () => {
    cleanup();
    process.exit(1);
  });

  try {
    console.log("⏳ 6. Waiting for test server to be ready at http://localhost:3000/api/v1/health...");
    await waitForHealth();
    console.log("✓ Test server is healthy and connected to safe test DB.");

    console.log("🧪 7. Running integration tests...");
    const testResult = spawnSync("npm", ["run", "test:integration"], {
      stdio: "inherit",
      env: {
        ...process.env,
        DATABASE_URL: TEST_DB_URL,
        DIRECT_URL: TEST_DB_URL,
        APP_ENV: "test",
        TEST_BASE_URL: "http://localhost:3000",
      },
    });

    cleanup();
    process.exit(testResult.status ?? 0);
  } catch (err) {
    console.error("❌ Test run failed:", err.message);
    cleanup();
    process.exit(1);
  }
}

run();
