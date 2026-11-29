import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getRateLimiterStatus } from "@/lib/api/rate-limit";

export const dynamic = "force-dynamic";

export async function GET() {
  const startTime = Date.now();
  let dbStatus = "unreachable";
  let latencyMs = 0;

  try {
    await prisma.$queryRaw`SELECT 1`;
    dbStatus = "healthy";
    latencyMs = Date.now() - startTime;
  } catch {
    dbStatus = "disconnected";
    latencyMs = Date.now() - startTime;
  }

  const isHealthy = dbStatus === "healthy";
  const commitSha =
    process.env.VERCEL_GIT_COMMIT_SHA ||
    process.env.GIT_COMMIT ||
    process.env.VERCEL_GITHUB_COMMIT_SHA ||
    "development";

  // In test mode only (APP_ENV=test), report database name for test guard verification
  let dbName: string | undefined;
  if (process.env.APP_ENV === "test" && process.env.DATABASE_URL) {
    try {
      const u = new URL(process.env.DATABASE_URL);
      dbName = u.pathname.replace(/^\//, "");
    } catch {
      dbName = "unknown";
    }
  }

  const responseBody = {
    status: isHealthy ? "healthy" : "degraded",
    timestamp: new Date().toISOString(),
    uptimeSeconds: Math.floor(process.uptime()),
    environment: process.env.NODE_ENV || "development",
    version: {
      commit: commitSha.slice(0, 7),
      fullCommit: commitSha,
    },
    services: {
      database: {
        status: dbStatus,
        latencyMs,
        ...(process.env.APP_ENV === "test" && dbName ? { databaseName: dbName } : {}),
      },
      rateLimiter: getRateLimiterStatus(),
    },
  };

  return NextResponse.json(responseBody, {
    status: isHealthy ? 200 : 503,
    headers: {
      "Cache-Control": "no-store, max-age=0",
    },
  });
}
