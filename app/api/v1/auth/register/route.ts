import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { hashPassword, COOKIE_USER_ID, createSession } from "@/lib/auth";
import { cookies } from "next/headers";
import { compose, withValidation, withRateLimit } from "@/lib/api/with-handler";

export const dynamic = "force-dynamic";

const registerSchema = z.object({
  fullName: z.string().trim().min(1, "Please enter your full name."),
  email: z.string().trim().email("Please provide a valid email address."),
  password: z.string().min(6, "Password must be at least 6 characters long."),
  targetYear: z.union([z.number(), z.string()]).optional().default(2027),
  optionalSubject: z.string().optional().default("General"),
  preferredLanguage: z.string().optional().default("en"),
});

type RegisterInput = z.infer<typeof registerSchema>;

export const POST = compose<RegisterInput>(
  withValidation(registerSchema),
  withRateLimit("register")
)(async (_request: NextRequest, { body }) => {
  try {
    const { email, password, fullName, targetYear, optionalSubject, preferredLanguage } = body!;
    const cleanEmail = email.toLowerCase().trim();

    // Check for duplicate account
    const existingUser = await prisma.user.findUnique({
      where: { email: cleanEmail },
      select: { id: true },
    });

    if (existingUser) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: "EMAIL_ALREADY_EXISTS",
            message: "An account with this email address already exists. Please sign in instead.",
          },
        },
        { status: 409 }
      );
    }

    const parsedYear = typeof targetYear === "number" ? targetYear : parseInt(String(targetYear), 10) || 2027;
    const cleanOptional = typeof optionalSubject === "string" && optionalSubject.trim() ? optionalSubject.trim() : "General";

    // Atomic transaction for User, Profile, Role, and Subscription
    const user = await prisma.$transaction(async (tx) => {
      let role = await tx.role.findUnique({
        where: { name: "ASPIRANT" },
      });

      if (!role) {
        role = await tx.role.create({
          data: { name: "ASPIRANT", description: "Standard Civil Services Aspirant" },
        });
      }

      const hashedPassword = await hashPassword(password);
      const newUser = await tx.user.create({
        data: {
          email: cleanEmail,
          fullName: fullName.trim(),
          passwordHash: hashedPassword,
          roleId: role.id,
          profile: {
            create: {
              targetYear: parsedYear,
              targetExam: "UPSC_CSE",
              optionalSubject: cleanOptional,
              dailyGoalMinutes: 60,
              dailyStudyHours: 4.0,
              preferredLanguage: preferredLanguage || "en",
              preparationStage: "BEGINNER",
              readinessIndex: 0.0,
            },
          },
        },
        include: {
          role: true,
          profile: true,
        },
      });

      const freePlan = await tx.plan.findFirst({
        where: { code: { in: ["FREE", "ASPIRANT_FOUNDATION"] } },
      });

      if (freePlan) {
        const tenYearsLater = new Date();
        tenYearsLater.setFullYear(tenYearsLater.getFullYear() + 10);

        await tx.subscription.create({
          data: {
            userId: newUser.id,
            planId: freePlan.id,
            status: "ACTIVE",
            billingInterval: "ANNUAL",
            currentPeriodStart: new Date(),
            currentPeriodEnd: tenYearsLater,
            cancelAtPeriodEnd: false,
          },
        });
      }

      return newUser;
    });

    // Create revocable database session and set cookie
    const sessionId = await createSession(user.id);
    const cookieStore = cookies();
    cookieStore.set(COOKIE_USER_ID, sessionId, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 24 * 30, // 30 days
    });

    return NextResponse.json(
      {
        success: true,
        data: {
          id: user.id,
          email: user.email,
          fullName: user.fullName,
          role: user.role.name,
          profile: user.profile,
        },
      },
      { status: 201 }
    );
  } catch (error: any) {
    console.error("POST /api/v1/auth/register unexpected failure:", {
      message: error?.message,
      code: error?.code,
    });

    return NextResponse.json(
      {
        success: false,
        error: {
          code: "REGISTRATION_UNAVAILABLE",
          message: "Registration is temporarily unavailable. Please try again in a few moments.",
        },
      },
      { status: 500 }
    );
  }
});
