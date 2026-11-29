import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { verifyPassword, hashPassword, createSession, COOKIE_USER_ID } from "@/lib/auth";
import { cookies } from "next/headers";
import { compose, withValidation, withRateLimit } from "@/lib/api/with-handler";

export const dynamic = "force-dynamic";

const loginSchema = z.object({
  email: z.string().email("A valid email address is required"),
  password: z.string().min(1, "Password is required"),
});

type LoginInput = z.infer<typeof loginSchema>;

export const POST = compose<LoginInput>(
  withValidation(loginSchema),
  withRateLimit("login")
)(async (_request: NextRequest, { body }) => {
  try {
    const { email, password } = body!;

    const user = await prisma.user.findUnique({
      where: { email: email.toLowerCase().trim() },
      include: {
        role: true,
        profile: true,
      },
    });

    if (!user) {
      return NextResponse.json(
        {
          success: false,
          error: { code: "INVALID_CREDENTIALS", message: "Invalid email or password" },
        },
        { status: 401 }
      );
    }

    const { isValid, needsUpgrade } = await verifyPassword(password, user.passwordHash);

    if (!isValid) {
      return NextResponse.json(
        {
          success: false,
          error: { code: "INVALID_CREDENTIALS", message: "Invalid email or password" },
        },
        { status: 401 }
      );
    }

    // In-place upgrade legacy hash to Argon2id
    if (needsUpgrade) {
      try {
        const upgradedHash = await hashPassword(password);
        await prisma.user.update({
          where: { id: user.id },
          data: { passwordHash: upgradedHash },
        });
      } catch (upgradeErr) {
        console.warn("Failed to upgrade legacy password hash:", upgradeErr);
      }
    }

    // Create revocable database session
    const sessionId = await createSession(user.id);

    // Set cryptographically secure authentication session cookie
    const cookieStore = cookies();
    cookieStore.set(COOKIE_USER_ID, sessionId, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 24 * 30, // 30 days
    });

    return NextResponse.json({
      success: true,
      data: {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        role: user.role.name,
        profile: user.profile,
      },
    });
  } catch (error: any) {
    console.error("Error in POST /api/v1/auth/login:", error);
    return NextResponse.json(
      { success: false, error: { code: "LOGIN_FAILED", message: error.message } },
      { status: 500 }
    );
  }
});
