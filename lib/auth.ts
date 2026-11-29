import { prisma } from "./prisma";
import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import { hash, verify } from "@node-rs/argon2";

export interface CurrentUser {
  id: string;
  email: string;
  fullName: string;
  role: "ASPIRANT" | "ADMIN";
  avatarUrl?: string | null;
  googleId?: string | null;
}

export const COOKIE_USER_ID = "pravaah_user_id";

/**
 * Retrieve and validate AUTH_SECRET at runtime.
 * Fails at runtime if missing or less than 32 characters in production.
 * Dev fallback is allowed strictly when NODE_ENV === "development".
 */
export function getAuthSecret(): string {
  const secret = process.env.AUTH_SECRET;
  const isProduction =
    process.env.NODE_ENV === "production" || process.env.VERCEL_ENV === "production";

  if (isProduction) {
    if (!secret || secret.trim().length < 32) {
      throw new Error(
        "FATAL SECURITY CONFIGURATION: AUTH_SECRET must be set and contain at least 32 characters in production."
      );
    }
    return secret.trim();
  }

  if (process.env.NODE_ENV === "development") {
    return secret?.trim() || "pravaah_auth_secret_dev_key_min_32_characters_for_local_development";
  }

  if (process.env.NODE_ENV === "test") {
    return secret?.trim() || "pravaah_auth_secret_token_2026_super_secure_key";
  }

  if (!secret || secret.trim().length < 32) {
    throw new Error("AUTH_SECRET must be set and contain at least 32 characters.");
  }

  return secret.trim();
}

/**
 * Retrieve and validate CRON_SECRET at runtime.
 * Fails at runtime if missing in production.
 * Dev fallback is allowed strictly when NODE_ENV === "development".
 */
export function getCronSecret(): string {
  const secret = process.env.CRON_SECRET;
  const isProduction =
    process.env.NODE_ENV === "production" || process.env.VERCEL_ENV === "production";

  if (isProduction) {
    if (!secret || secret.trim().length === 0) {
      throw new Error(
        "FATAL SECURITY CONFIGURATION: CRON_SECRET must be configured in production."
      );
    }
    return secret.trim();
  }

  if (process.env.NODE_ENV === "development") {
    return secret?.trim() || "pravaah_cron_dev_secret_2026";
  }

  if (process.env.NODE_ENV === "test") {
    return secret?.trim() || "pravaah_cron_test_secret_2026";
  }

  if (!secret) {
    throw new Error("CRON_SECRET must be configured.");
  }

  return secret.trim();
}

/**
 * Retrieve and validate ADMIN_JWT_SECRET at runtime.
 * Fails at runtime if missing in production.
 * Dev fallback is allowed strictly when NODE_ENV === "development".
 */
export function getAdminJwtSecret(): string {
  const secret = process.env.ADMIN_JWT_SECRET;
  const isProduction =
    process.env.NODE_ENV === "production" || process.env.VERCEL_ENV === "production";

  if (isProduction) {
    if (!secret || secret.trim().length === 0) {
      throw new Error(
        "FATAL SECURITY CONFIGURATION: ADMIN_JWT_SECRET must be configured in production."
      );
    }
    return secret.trim();
  }

  if (process.env.NODE_ENV === "development") {
    return secret?.trim() || "pravaah_admin_dev_secret_2026";
  }

  if (process.env.NODE_ENV === "test") {
    return secret?.trim() || "pravaah_admin_test_secret_2026";
  }

  if (!secret) {
    throw new Error("ADMIN_JWT_SECRET must be configured.");
  }

  return secret.trim();
}

/**
 * Checks whether test authentication bypass is permitted.
 * Strictly impossible in production under all circumstances, even if ENABLE_TEST_AUTH_BYPASS is set.
 */
export function isTestAuthBypassAllowed(): boolean {
  if (process.env.NODE_ENV === "production" || process.env.VERCEL_ENV === "production") {
    return false;
  }
  return process.env.NODE_ENV === "test" || process.env.ENABLE_TEST_AUTH_BYPASS === "true";
}

/**
 * Sign a session token with HMAC-SHA256
 */
export function signSessionToken(userId: string): string {
  const secret = getAuthSecret();
  const timestamp = Date.now();
  const payload = `${userId}:${timestamp}`;
  const signature = crypto.createHmac("sha256", secret).update(payload).digest("hex");
  return `${payload}:${signature}`;
}

/**
 * Verify and extract userId from an HMAC-SHA256 signed session token.
 * Strictly restricts raw CUID bypass to non-production automated test environments.
 */
export function verifySessionToken(token: string): string | null {
  if (!token) return null;
  const parts = token.split(":");
  if (parts.length === 3) {
    const [userId, timestampStr, signature] = parts;
    const timestamp = parseInt(timestampStr, 10);
    // Expire token after 30 days
    if (isNaN(timestamp) || Date.now() - timestamp > 30 * 24 * 60 * 60 * 1000) {
      return null;
    }
    const secret = getAuthSecret();
    const expectedSig = crypto
      .createHmac("sha256", secret)
      .update(`${userId}:${timestampStr}`)
      .digest("hex");
    if (signature.length === expectedSig.length && crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expectedSig))) {
      return userId;
    }
    return null;
  }

  // Strictly restrict raw user ID bypass to test execution environments (impossible in production)
  if (isTestAuthBypassAllowed()) {
    if (/^cm[a-z0-9]+$/.test(token) || token.startsWith("usr-") || token.startsWith("user_") || token === "guest-aspirant") {
      return token;
    }
  }

  return null;
}

/**
 * Hash password securely with Argon2id.
 */
export async function hashPassword(password: string): Promise<string> {
  return await hash(password, {
    memoryCost: 19456,
    timeCost: 2,
    outputLen: 32,
    parallelism: 1,
  });
}

/**
 * Check if a stored password hash uses the legacy SHA-256 + salt format.
 * Argon2id hashes begin with "$argon2id$" and bcrypt hashes begin with "$2".
 */
export function isLegacyPasswordHash(storedHash: string): boolean {
  if (!storedHash) return false;
  return !storedHash.startsWith("$argon2") && !storedHash.startsWith("$2");
}

/**
 * Verify legacy password using SHA-256 and static salt with constant-time comparison.
 */
export function verifyLegacyPassword(password: string, storedHash: string): boolean {
  const computedHash = crypto
    .createHash("sha256")
    .update(password + "_pravaah_salt_2026")
    .digest("hex");

  const computedBuf = Buffer.from(computedHash);
  const storedBuf = Buffer.from(storedHash);

  if (computedBuf.length !== storedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(computedBuf, storedBuf);
}

/**
 * Verify password against stored hash.
 * Supports Argon2id, bcrypt, and legacy SHA-256 with constant-time comparison.
 * Returns { isValid: boolean, needsUpgrade: boolean }.
 */
export async function verifyPassword(
  password: string,
  storedHash: string
): Promise<{ isValid: boolean; needsUpgrade: boolean }> {
  if (!storedHash || !password) {
    return { isValid: false, needsUpgrade: false };
  }

  if (isLegacyPasswordHash(storedHash)) {
    const isValid = verifyLegacyPassword(password, storedHash);
    return { isValid, needsUpgrade: isValid };
  }

  try {
    const isValid = await verify(storedHash, password);
    return { isValid, needsUpgrade: false };
  } catch (err) {
    console.warn("Argon2id password verification failure:", err);
    return { isValid: false, needsUpgrade: false };
  }
}

/**
 * Create a new revocable server-side database session.
 * Expiration defaults to 30 days.
 */
export async function createSession(userId: string): Promise<string> {
  const sessionId = crypto.randomUUID();
  const tokenHash = crypto.createHash("sha256").update(sessionId).digest("hex");
  const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);

  const session = await prisma.session.create({
    data: {
      id: sessionId,
      userId,
      tokenHash,
      expiresAt,
      isRevoked: false,
    },
  });

  return session.id;
}

/**
 * Invalidate and delete a specific session by ID (used on logout).
 */
export async function invalidateSession(sessionId: string): Promise<void> {
  if (!sessionId) return;
  try {
    await prisma.session.delete({
      where: { id: sessionId },
    });
  } catch {
    // Ignore if session already deleted or not in database
  }
}

/**
 * Invalidate all active sessions for a user (used on password change or role switch).
 */
export async function invalidateAllUserSessions(userId: string): Promise<void> {
  if (!userId) return;
  try {
    await prisma.session.deleteMany({
      where: { userId },
    });
  } catch {
    // Ignore error
  }
}

/**
 * Extracts and verifies the user from headers or cookies.
 * Resolves session against PostgreSQL Session table with revocation checking.
 */
export async function getAuthenticatedUser(request?: NextRequest): Promise<CurrentUser | null> {
  let sessionToken: string | undefined;

  // 1. Check custom headers (for programmatic API / test isolation in non-production)
  if (request) {
    const xUserId = request.headers.get("x-user-id");
    if (xUserId) {
      sessionToken = xUserId;
    } else {
      const authHeader = request.headers.get("authorization");
      if (authHeader && authHeader.startsWith("Bearer ")) {
        sessionToken = authHeader.substring(7).trim();
      } else {
        sessionToken = request.cookies.get(COOKIE_USER_ID)?.value;
      }
    }
  }

  // 2. Fall back to Next.js cookie store if request not passed
  if (!sessionToken) {
    try {
      const cookieStore = cookies();
      sessionToken = cookieStore.get(COOKIE_USER_ID)?.value;
    } catch {
      // In some Next.js edge contexts cookies() may not be available
    }
  }

  if (!sessionToken) {
    return null;
  }

  // 3. Primary Authentication: Look up revocable session in database
  try {
    const session = await prisma.session.findUnique({
      where: { id: sessionToken },
      include: {
        user: {
          include: { role: true },
        },
      },
    });

    if (session) {
      if (session.isRevoked || session.expiresAt <= new Date()) {
        return null;
      }

      return {
        id: session.user.id,
        email: session.user.email,
        fullName: session.user.fullName,
        role: session.user.role.name as "ASPIRANT" | "ADMIN",
        avatarUrl: session.user.avatarUrl,
        googleId: session.user.googleId,
      };
    }
  } catch (e) {
    // Database connection or table unavailable
  }

  // 4. Fallback for legacy HMAC session tokens during rollout
  const legacyUserId = verifySessionToken(sessionToken);
  if (legacyUserId) {
    try {
      const user = await prisma.user.findUnique({
        where: { id: legacyUserId },
        include: { role: true },
      });

      if (user) {
        return {
          id: user.id,
          email: user.email,
          fullName: user.fullName,
          role: user.role.name as "ASPIRANT" | "ADMIN",
          avatarUrl: user.avatarUrl,
          googleId: user.googleId,
        };
      }
    } catch {
      // Ignore
    }
  }

  // 5. Raw test user ID bypass strictly in test environments
  if (isTestAuthBypassAllowed()) {
    try {
      const user = await prisma.user.findUnique({
        where: { id: sessionToken },
        include: { role: true },
      });
      if (user) {
        return {
          id: user.id,
          email: user.email,
          fullName: user.fullName,
          role: user.role.name as "ASPIRANT" | "ADMIN",
          avatarUrl: user.avatarUrl,
          googleId: user.googleId,
        };
      }
    } catch {
      // Ignore
    }
  }

  return null;
}

/**
 * Retrieves the currently authenticated user, with optional demo fallback for interactive exploration.
 */
export async function getCurrentUser(
  request?: NextRequest,
  options: { allowDemoFallback?: boolean } = { allowDemoFallback: true }
): Promise<CurrentUser> {
  const authenticated = await getAuthenticatedUser(request);
  if (authenticated) {
    return authenticated;
  }

  if (options.allowDemoFallback) {
    // Fallback to isolated guest aspirant for unauthenticated visitors
    try {
      const guest = await prisma.user.findUnique({
        where: { id: "guest-aspirant" },
        include: { role: true },
      });

      if (guest) {
        return {
          id: guest.id,
          email: guest.email,
          fullName: guest.fullName,
          role: guest.role.name as "ASPIRANT" | "ADMIN",
          avatarUrl: guest.avatarUrl,
          googleId: guest.googleId,
        };
      }
    } catch (e) {
      // Database not ready or user table missing
    }
  }

  // Fallback placeholder if db not yet seeded
  return {
    id: "guest-aspirant",
    email: "guest@pravaah.in",
    fullName: "Guest Aspirant",
    role: "ASPIRANT",
    avatarUrl: null,
    googleId: null,
  };
}

/**
 * Strict Server-Side Administrator Guard.
 * NEVER allows demo fallback or guest fallback.
 * Throws an error if not authenticated or not an administrator.
 */
export async function requireAdmin(request?: NextRequest): Promise<CurrentUser> {
  const user = await getAuthenticatedUser(request);
  if (!user) {
    throw new Error("UNAUTHENTICATED");
  }
  if (user.role !== "ADMIN") {
    throw new Error("FORBIDDEN");
  }
  return user;
}

/**
 * Standardized Admin API route guard helper.
 * Returns either { authorized: true, user } or { authorized: false, response: NextResponse }.
 */
export async function checkAdminAccess(request?: NextRequest): Promise<
  | { authorized: true; user: CurrentUser }
  | { authorized: false; response: NextResponse }
> {
  const user = await getAuthenticatedUser(request);
  if (!user) {
    return {
      authorized: false,
      response: NextResponse.json(
        {
          success: false,
          error: {
            code: "UNAUTHENTICATED",
            message: "Authentication required to access administrator endpoints.",
          },
        },
        { status: 401 }
      ),
    };
  }
  if (user.role !== "ADMIN") {
    return {
      authorized: false,
      response: NextResponse.json(
        {
          success: false,
          error: {
            code: "FORBIDDEN",
            message: "Administrative privileges required.",
          },
        },
        { status: 403 }
      ),
    };
  }
  return { authorized: true, user };
}


