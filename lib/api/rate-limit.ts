import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";

export type RateLimitType =
  | "login"
  | "register"
  | "ai"
  | "payments_create_order"
  | "contact";

interface RateLimitConfig {
  requests: number;
  windowMs: number;
  upstashWindow: `${number} ${"s" | "m" | "h" | "d"}`;
}

const RATE_LIMIT_CONFIGS: Record<RateLimitType, RateLimitConfig> = {
  login: {
    requests: 5,
    windowMs: 60 * 1000,
    upstashWindow: "1 m",
  },
  register: {
    requests: 5,
    windowMs: 60 * 60 * 1000,
    upstashWindow: "1 h",
  },
  ai: {
    requests: 20,
    windowMs: 60 * 1000,
    upstashWindow: "1 m",
  },
  payments_create_order: {
    requests: 10,
    windowMs: 60 * 60 * 1000,
    upstashWindow: "1 h",
  },
  contact: {
    requests: 5,
    windowMs: 60 * 60 * 1000,
    upstashWindow: "1 h",
  },
};

// In-memory fallback for development and testing
interface MemoryRecord {
  timestamps: number[];
}

const memoryStore = new Map<string, MemoryRecord>();

function memoryRateLimit(
  key: string,
  maxRequests: number,
  windowMs: number
): { success: boolean; limit: number; remaining: number; reset: number } {
  const now = Date.now();
  const record = memoryStore.get(key) || { timestamps: [] };
  // Remove timestamps outside window
  const validTimestamps = record.timestamps.filter((ts) => now - ts < windowMs);

  if (validTimestamps.length >= maxRequests) {
    const oldest = validTimestamps[0];
    const reset = Math.ceil((oldest + windowMs - now) / 1000);
    return {
      success: false,
      limit: maxRequests,
      remaining: 0,
      reset: Math.max(1, reset),
    };
  }

  validTimestamps.push(now);
  memoryStore.set(key, { timestamps: validTimestamps });

  return {
    success: true,
    limit: maxRequests,
    remaining: maxRequests - validTimestamps.length,
    reset: Math.ceil(windowMs / 1000),
  };
}

let redisInstance: Redis | null = null;
const upstashLimiters = new Map<RateLimitType, Ratelimit>();

function getRedisClient(): Redis | null {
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

  if (!redisInstance) {
    redisInstance = new Redis({
      url,
      token,
    });
  }
  return redisInstance;
}

function getUpstashLimiter(type: RateLimitType): Ratelimit | null {
  const redis = getRedisClient();
  if (!redis) return null;

  if (!upstashLimiters.has(type)) {
    const config = RATE_LIMIT_CONFIGS[type];
    const limiter = new Ratelimit({
      redis,
      limiter: Ratelimit.slidingWindow(config.requests, config.upstashWindow),
      prefix: `pravaah:ratelimit:${type}`,
    });
    upstashLimiters.set(type, limiter);
  }

  return upstashLimiters.get(type)!;
}

export function getClientIp(req: Request): string {
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) {
    const ip = forwarded.split(",")[0].trim();
    if (ip) return ip;
  }
  const realIp = req.headers.get("x-real-ip");
  if (realIp) {
    return realIp.trim();
  }
  return "127.0.0.1";
}

export async function checkRateLimit(
  type: RateLimitType,
  identifier: string
): Promise<{ success: boolean; limit: number; remaining: number; reset: number }> {
  const config = RATE_LIMIT_CONFIGS[type];
  const upstash = getUpstashLimiter(type);

  if (upstash) {
    const result = await upstash.limit(identifier);
    return {
      success: result.success,
      limit: result.limit,
      remaining: result.remaining,
      reset: Math.ceil((result.reset - Date.now()) / 1000),
    };
  }

  // Development / test in-memory fallback
  return memoryRateLimit(
    `${type}:${identifier}`,
    config.requests,
    config.windowMs
  );
}

// Reset helper for testing
export function _resetMemoryRateLimit() {
  memoryStore.clear();
}
