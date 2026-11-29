import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import {
  hashPassword,
  verifyPassword,
  isLegacyPasswordHash,
  verifyLegacyPassword,
  createSession,
  invalidateSession,
  invalidateAllUserSessions,
  getAuthenticatedUser,
  COOKIE_USER_ID,
} from "../../lib/auth.js";
import { prisma } from "../../lib/prisma.js";

test("Passwords: Legacy SHA-256 hash verification triggers upgrade", async () => {
  const plainPassword = "AspirantSecure2026!";
  const legacyHash = crypto
    .createHash("sha256")
    .update(plainPassword + "_pravaah_salt_2026")
    .digest("hex");

  assert.equal(isLegacyPasswordHash(legacyHash), true, "64-char hex hash must be recognized as legacy");
  assert.equal(verifyLegacyPassword(plainPassword, legacyHash), true, "Correct password must verify legacy hash");

  const checkResult = await verifyPassword(plainPassword, legacyHash);
  assert.equal(checkResult.isValid, true, "Legacy hash must successfully authenticate");
  assert.equal(checkResult.needsUpgrade, true, "Legacy hash must signal needsUpgrade=true for re-hashing");

  // Re-hash with modern Argon2id
  const modernHash = await hashPassword(plainPassword);
  assert.ok(modernHash.startsWith("$argon2id$"), "Modern hash must use Argon2id format");
  assert.equal(isLegacyPasswordHash(modernHash), false, "Argon2id hash is not legacy");

  // Verify modern hash
  const modernCheck = await verifyPassword(plainPassword, modernHash);
  assert.equal(modernCheck.isValid, true, "Argon2id hash must verify");
  assert.equal(modernCheck.needsUpgrade, false, "Argon2id hash does not need upgrade");
});

test("Passwords: Wrong password is rejected for both legacy and Argon2id hashes", async () => {
  const password = "ValidPassword123!";
  const wrongPassword = "WrongPassword456!";

  // 1. Legacy hash with wrong password
  const legacyHash = crypto
    .createHash("sha256")
    .update(password + "_pravaah_salt_2026")
    .digest("hex");

  const legacyWrongCheck = await verifyPassword(wrongPassword, legacyHash);
  assert.equal(legacyWrongCheck.isValid, false, "Wrong password against legacy hash must fail");
  assert.equal(legacyWrongCheck.needsUpgrade, false);

  // 2. Argon2id hash with wrong password
  const modernHash = await hashPassword(password);
  const modernWrongCheck = await verifyPassword(wrongPassword, modernHash);
  assert.equal(modernWrongCheck.isValid, false, "Wrong password against Argon2id hash must fail");
});

test("Revocable Sessions: Active session successfully resolves authenticated user", async () => {
  const originalFindUnique = prisma.session.findUnique;
  const mockSessionId = "sess_valid_1234567890";
  const mockUser = {
    id: "usr_aspirant_1",
    email: "aspirant@pravaah.in",
    fullName: "Aspirant Learner",
    avatarUrl: null,
    googleId: null,
    role: { name: "ASPIRANT" },
  };

  prisma.session.findUnique = async ({ where }) => {
    if (where.id === mockSessionId) {
      return {
        id: mockSessionId,
        userId: mockUser.id,
        tokenHash: "mock_token_hash",
        isRevoked: false,
        expiresAt: new Date(Date.now() + 1000 * 60 * 60 * 24 * 30), // 30 days
        user: mockUser,
      };
    }
    return null;
  };

  try {
    const mockRequest = {
      headers: new Headers(),
      cookies: {
        get: (name) => (name === COOKIE_USER_ID ? { value: mockSessionId } : undefined),
      },
    };

    const authUser = await getAuthenticatedUser(mockRequest);
    assert.ok(authUser, "Valid session must return authenticated user");
    assert.equal(authUser.id, mockUser.id);
    assert.equal(authUser.email, mockUser.email);
    assert.equal(authUser.role, "ASPIRANT");
  } finally {
    prisma.session.findUnique = originalFindUnique;
  }
});

test("Revocable Sessions: Expired session (> 30 days) is strictly rejected", async () => {
  const originalFindUnique = prisma.session.findUnique;
  const mockSessionId = "sess_expired_123";

  prisma.session.findUnique = async ({ where }) => {
    if (where.id === mockSessionId) {
      return {
        id: mockSessionId,
        userId: "usr_1",
        tokenHash: "mock_hash",
        isRevoked: false,
        expiresAt: new Date(Date.now() - 1000 * 60), // expired 1 minute ago
        user: {
          id: "usr_1",
          email: "user@pravaah.in",
          fullName: "Expired User",
          role: { name: "ASPIRANT" },
        },
      };
    }
    return null;
  };

  try {
    const mockRequest = {
      headers: new Headers(),
      cookies: {
        get: (name) => (name === COOKIE_USER_ID ? { value: mockSessionId } : undefined),
      },
    };

    const authUser = await getAuthenticatedUser(mockRequest);
    assert.equal(authUser, null, "Expired session must return null");
  } finally {
    prisma.session.findUnique = originalFindUnique;
  }
});

test("Revocable Sessions: Revoked or logged out session is rejected", async () => {
  const originalFindUnique = prisma.session.findUnique;
  const mockSessionId = "sess_revoked_123";

  // Simulate session marked revoked
  prisma.session.findUnique = async ({ where }) => {
    if (where.id === mockSessionId) {
      return {
        id: mockSessionId,
        userId: "usr_1",
        tokenHash: "mock_hash",
        isRevoked: true,
        expiresAt: new Date(Date.now() + 1000 * 60 * 60),
        user: {
          id: "usr_1",
          email: "revoked@pravaah.in",
          fullName: "Revoked User",
          role: { name: "ASPIRANT" },
        },
      };
    }
    return null;
  };

  try {
    const mockRequest = {
      headers: new Headers(),
      cookies: {
        get: (name) => (name === COOKIE_USER_ID ? { value: mockSessionId } : undefined),
      },
    };

    const authUser = await getAuthenticatedUser(mockRequest);
    assert.equal(authUser, null, "Revoked session must return null");
  } finally {
    prisma.session.findUnique = originalFindUnique;
  }
});

test("Revocable Sessions: Cookie tampering cannot produce an ADMIN session", async () => {
  const originalFindUnique = prisma.session.findUnique;
  const originalEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = "production";

  // In production, the DB contains only normal session records
  prisma.session.findUnique = async () => null; // Attacker's forged session id does NOT exist in DB

  try {
    const tamperedCookies = [
      "admin",
      "usr_admin_pravaah",
      "cmforgedadmin999",
      "admin:1700000000:badhash",
      "guest-aspirant",
    ];

    for (const forgedCookie of tamperedCookies) {
      const mockRequest = {
        headers: new Headers(),
        cookies: {
          get: (name) => (name === COOKIE_USER_ID ? { value: forgedCookie } : undefined),
        },
      };

      const result = await getAuthenticatedUser(mockRequest);
      assert.equal(result, null, `Forged cookie "${forgedCookie}" must be rejected as null`);
    }
  } finally {
    process.env.NODE_ENV = originalEnv;
    prisma.session.findUnique = originalFindUnique;
  }
});

test("Revocable Sessions: Invalidate session deletes row from database", async () => {
  const originalDelete = prisma.session.delete;
  let deletedSessionId = null;

  prisma.session.delete = async ({ where }) => {
    deletedSessionId = where.id;
    return { id: where.id };
  };

  try {
    await invalidateSession("sess_target_to_delete");
    assert.equal(deletedSessionId, "sess_target_to_delete", "invalidateSession must delete the target session row");
  } finally {
    prisma.session.delete = originalDelete;
  }
});

test("Revocable Sessions: Invalidate all user sessions deletes all user session rows", async () => {
  const originalDeleteMany = prisma.session.deleteMany;
  let deletedUserId = null;

  prisma.session.deleteMany = async ({ where }) => {
    deletedUserId = where.userId;
    return { count: 3 };
  };

  try {
    await invalidateAllUserSessions("usr_changed_password_or_role");
    assert.equal(deletedUserId, "usr_changed_password_or_role", "invalidateAllUserSessions must delete all user sessions");
  } finally {
    prisma.session.deleteMany = originalDeleteMany;
  }
});
