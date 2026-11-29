import { NextRequest, NextResponse } from "next/server";
import { ZodSchema } from "zod";
import { getAuthenticatedUser, CurrentUser } from "@/lib/auth";
import { checkEntitlement } from "@/lib/entitlements";
import { logger } from "@/lib/logger";
import {
  checkRateLimit,
  getClientIp,
  RateLimitType,
  memoryRateLimit,
  RATE_LIMIT_CONFIGS,
} from "./rate-limit";
import {
  getIdempotencyKey,
  getIdempotentResponse,
  saveIdempotentResponse,
} from "./idempotency";

export interface HandlerContext<TBody = any> {
  user?: CurrentUser;
  body?: TBody;
  params?: any;
  idempotencyKey?: string;
  [key: string]: any;
}

export type ApiHandler<TBody = any> = (
  request: NextRequest,
  context: HandlerContext<TBody>
) => Promise<NextResponse | Response>;

export type HandlerWrapper<TBody = any> = (
  handler: ApiHandler<TBody>
) => ApiHandler<TBody>;

/**
 * Ensures the incoming request is authenticated via an active session.
 * Attaches user to context.user.
 */
export function withAuth<TBody = any>(
  handler: ApiHandler<TBody>
): ApiHandler<TBody> {
  return async (req: NextRequest, ctx: HandlerContext<TBody>) => {
    const user = ctx.user || (await getAuthenticatedUser(req));
    if (!user) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: "UNAUTHORIZED",
            message: "Authentication required to access this resource.",
          },
        },
        { status: 401 }
      );
    }
    ctx.user = user;
    return handler(req, ctx);
  };
}

/**
 * Ensures the authenticated user has ADMIN role.
 * Automatically runs withAuth if not already run.
 */
export function withAdmin<TBody = any>(
  handler: ApiHandler<TBody>
): ApiHandler<TBody> {
  return withAuth(async (req: NextRequest, ctx: HandlerContext<TBody>) => {
    if (!ctx.user || ctx.user.role !== "ADMIN") {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: "FORBIDDEN",
            message: "Administrator access required.",
          },
        },
        { status: 403 }
      );
    }
    return handler(req, ctx);
  });
}

/**
 * Ensures the authenticated user is entitled to a specific feature flag or tier.
 */
export function withEntitlement<TBody = any>(
  featureKey: string
): HandlerWrapper<TBody> {
  return (handler: ApiHandler<TBody>) => {
    return withAuth(async (req: NextRequest, ctx: HandlerContext<TBody>) => {
      if (!ctx.user) {
        return NextResponse.json(
          {
            success: false,
            error: {
              code: "UNAUTHORIZED",
              message: "Authentication required.",
            },
          },
          { status: 401 }
        );
      }

      const entitlement = await checkEntitlement(ctx.user.id, featureKey);
      if (!entitlement.hasAccess) {
        return NextResponse.json(
          {
            success: false,
            error: {
              code: "FORBIDDEN",
              message:
                entitlement.reason ||
                `Subscription tier upgrade required to access ${featureKey}.`,
            },
          },
          { status: 403 }
        );
      }

      return handler(req, ctx);
    });
  };
}

/**
 * Validates the request body against a Zod schema.
 * Replaces or populates context.body with the parsed data.
 */
export function withValidation<TBody>(
  schema: ZodSchema<TBody>
): HandlerWrapper<TBody> {
  return (handler: ApiHandler<TBody>) => {
    return async (req: NextRequest, ctx: HandlerContext<TBody>) => {
      let rawJson: any;
      try {
        rawJson = await req.json();
      } catch {
        return NextResponse.json(
          {
            success: false,
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid or malformed JSON payload.",
            },
          },
          { status: 400 }
        );
      }

      const parsed = schema.safeParse(rawJson);
      if (!parsed.success) {
        const issues = parsed.error.issues.map((i) => ({
          path: i.path.join("."),
          message: i.message,
        }));
        logger.warn("Validation failed for incoming request", {
          url: req.nextUrl?.pathname || req.url,
          issues,
        });
        return NextResponse.json(
          {
            success: false,
            error: {
              code: "VALIDATION_ERROR",
              message: issues[0]?.message || "Request validation failed.",
              details: issues,
            },
          },
          { status: 400 }
        );
      }

      ctx.body = parsed.data;
      return handler(req, ctx);
    };
  };
}

/**
 * Enforces rate limiting on the request.
 */
export function withRateLimit<TBody = any>(
  type: RateLimitType,
  getCustomIdentifier?: (
    req: NextRequest,
    ctx: HandlerContext<TBody>
  ) => string | Promise<string>
): HandlerWrapper<TBody> {
  return (handler: ApiHandler<TBody>) => {
    return async (req: NextRequest, ctx: HandlerContext<TBody>) => {
      const clientIp = getClientIp(req);
      let identifier: string;

      if (getCustomIdentifier) {
        identifier = await getCustomIdentifier(req, ctx);
      } else {
        switch (type) {
          case "login": {
            const email = (ctx.body as any)?.email
              ? String((ctx.body as any).email).trim().toLowerCase()
              : "anon";
            identifier = `${clientIp}:${email}`;
            break;
          }
          case "register":
          case "contact": {
            identifier = clientIp;
            break;
          }
          case "ai":
          case "payments_create_order": {
            identifier = ctx.user?.id || clientIp;
            break;
          }
          default:
            identifier = clientIp;
        }
      }

      let result: { success: boolean; limit: number; remaining: number; reset: number };
      try {
        result = await checkRateLimit(type, identifier);
      } catch (err: any) {
        logger.error(
          "Rate limiter failed at runtime; degrading safely to in-memory rate limiting:",
          err,
          { type, identifier }
        );
        const cfg = RATE_LIMIT_CONFIGS[type];
        result = memoryRateLimit(`${type}:${identifier}`, cfg.requests, cfg.windowMs);
      }

      if (!result.success) {
        logger.warn("Rate limit exceeded", {
          type,
          identifier,
          clientIp,
          limit: result.limit,
          reset: result.reset,
        });
        return NextResponse.json(
          {
            success: false,
            error: {
              code: "RATE_LIMITED",
              message: "Too many requests. Please try again later.",
            },
          },
          {
            status: 429,
            headers: {
              "Retry-After": String(result.reset),
              "X-RateLimit-Limit": String(result.limit),
              "X-RateLimit-Remaining": String(result.remaining),
              "X-RateLimit-Reset": String(result.reset),
            },
          }
        );
      }

      return handler(req, ctx);
    };
  };
}

/**
 * Enforces Idempotency-Key on the request.
 * If duplicate, returns the cached previous response.
 */
export function withIdempotency<TBody = any>(
  scope: string
): HandlerWrapper<TBody> {
  return (handler: ApiHandler<TBody>) => {
    return async (req: NextRequest, ctx: HandlerContext<TBody>) => {
      const key = getIdempotencyKey(req);
      if (!key) {
        return NextResponse.json(
          {
            success: false,
            error: {
              code: "MISSING_IDEMPOTENCY_KEY",
              message: "Idempotency-Key header is required for this operation.",
            },
          },
          { status: 400 }
        );
      }

      ctx.idempotencyKey = key;
      const scopedKey = `pravaah:idempotency:${scope}:${ctx.user?.id || "anon"}:${key}`;
      const cached = await getIdempotentResponse(scopedKey);
      if (cached) {
        return NextResponse.json(cached.body, {
          status: cached.status,
          headers: {
            "X-Idempotent-Replay": "true",
          },
        });
      }

      const response = await handler(req, ctx);

      // Cache successful response (status < 400)
      if (response.status >= 200 && response.status < 400) {
        try {
          const bodyClone = await response.clone().json();
          await saveIdempotentResponse(scopedKey, response.status, bodyClone);
        } catch {
          // If response is not JSON, ignore caching
        }
      }

      return response;
    };
  };
}

/**
 * Helper to compose multiple handler wrappers into one.
 */
export function compose<TBody = any>(
  ...wrappers: Array<HandlerWrapper<TBody>>
): (handler: ApiHandler<TBody>) => (req: NextRequest, params?: any) => Promise<NextResponse | Response> {
  return (handler: ApiHandler<TBody>) => {
    const wrapped = wrappers.reduceRight((acc, wrapper) => wrapper(acc), handler);
    return async (req: NextRequest, params?: any) => {
      const ctx: HandlerContext<TBody> = { params };
      try {
        return await wrapped(req, ctx);
      } catch (err: any) {
        logger.error("Unhandled API error in composed route handler", err, {
          url: req.nextUrl?.pathname || req.url,
          method: req.method,
        });
        throw err;
      }
    };
  };
}
