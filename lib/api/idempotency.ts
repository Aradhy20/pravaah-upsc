import { NextResponse } from "next/server";
import { Redis } from "@upstash/redis";
import { isSafeTestEnvironment } from "./rate-limit";

interface CachedResponse {
  status: number;
  body: any;
  createdAt: number;
}

const memoryIdempotencyStore = new Map<string, CachedResponse>();
const IDEMPOTENCY_TTL_SECONDS = 24 * 60 * 60; // 24 hours

let redisClient: Redis | null = null;

function getRedis(): Redis | null {
  if (isSafeTestEnvironment()) {
    return null;
  }

  const isProduction =
    process.env.NODE_ENV === "production" || process.env.VERCEL_ENV === "production";
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;

  if (!url || !token) {
    if (isProduction) {
      throw new Error(
        "Missing required UPSTASH_REDIS_REST_URL or UPSTASH_REDIS_REST_TOKEN in production environment."
      );
    }
    return null;
  }

  if (!redisClient) {
    redisClient = new Redis({ url, token });
  }
  return redisClient;
}

export function getIdempotencyKey(request: Request): string | null {
  return (
    request.headers.get("idempotency-key") ||
    request.headers.get("Idempotency-Key") ||
    request.headers.get("x-idempotency-key") ||
    null
  );
}

export async function getIdempotentResponse(
  scopedKey: string
): Promise<CachedResponse | null> {
  try {
    const redis = getRedis();
    if (redis) {
      const data = await redis.get<CachedResponse>(scopedKey);
      return data || null;
    }
  } catch (err) {
    console.warn("[Idempotency] Redis lookup failed, falling back to in-memory:", err);
  }

  const inMemory = memoryIdempotencyStore.get(scopedKey);
  if (inMemory) {
    // Check expiration
    if (Date.now() - inMemory.createdAt > IDEMPOTENCY_TTL_SECONDS * 1000) {
      memoryIdempotencyStore.delete(scopedKey);
      return null;
    }
    return inMemory;
  }
  return null;
}

export async function saveIdempotentResponse(
  scopedKey: string,
  status: number,
  body: any
): Promise<void> {
  const record: CachedResponse = {
    status,
    body,
    createdAt: Date.now(),
  };

  try {
    const redis = getRedis();
    if (redis) {
      await redis.set(scopedKey, record, { ex: IDEMPOTENCY_TTL_SECONDS });
      return;
    }
  } catch (err) {
    console.warn("[Idempotency] Redis save failed, falling back to in-memory:", err);
  }

  memoryIdempotencyStore.set(scopedKey, record);
}

export function _resetMemoryIdempotency() {
  memoryIdempotencyStore.clear();
}
