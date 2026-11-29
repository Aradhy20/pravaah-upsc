import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getAuthenticatedUser } from "@/lib/auth";
import { compose, withRateLimit, withValidation } from "@/lib/api/with-handler";
import { getClientIp } from "@/lib/api/rate-limit";

export const dynamic = "force-dynamic";

const VALID_CATEGORIES = [
  "ACCOUNT_LOGIN",
  "CONTENT_CORRECTION",
  "BILINGUAL",
  "TECHNICAL",
  "BILLING",
  "FEEDBACK",
  "OTHER",
] as const;

const contactSchema = z.object({
  fullName: z.string().trim().min(2, "Please enter your full name (minimum 2 characters)."),
  email: z.string().trim().email("Please provide a valid email address so our academic team can respond."),
  category: z.enum(VALID_CATEGORIES, {
    message: `Invalid category. Must be one of: ${VALID_CATEGORIES.join(", ")}`,
  }),
  subject: z.string().trim().min(5, "Subject must be at least 5 characters."),
  message: z
    .string()
    .trim()
    .min(20, "Please elaborate on your query or feedback (minimum 20 characters).")
    .max(3000, "Message exceeds maximum length of 3000 characters."),
});

type ContactInput = z.infer<typeof contactSchema>;

function generateTicketNumber(): string {
  const now = new Date();
  const yearMonth = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}`;
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let randomPart = "";
  for (let i = 0; i < 4; i++) {
    randomPart += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return `PRV-TKT-${yearMonth}-${randomPart}`;
}

export const POST = compose<ContactInput>(
  withValidation(contactSchema),
  withRateLimit("contact")
)(async (request: NextRequest, { body }) => {
  try {
    const user = await getAuthenticatedUser(request);
    const { fullName, email, category, subject, message } = body!;
    const clientIp = getClientIp(request);

    // Generate unique ticket number with collision protection
    let ticketNumber = generateTicketNumber();
    let collision = await prisma.supportTicket.findUnique({ where: { ticketNumber } });
    let attempts = 0;
    while (collision && attempts < 5) {
      ticketNumber = generateTicketNumber();
      collision = await prisma.supportTicket.findUnique({ where: { ticketNumber } });
      attempts++;
    }

    // Determine priority
    let priority = "NORMAL";
    if (category === "TECHNICAL" || category === "ACCOUNT_LOGIN") {
      priority = "HIGH";
    }

    // Persist to PostgreSQL SupportTicket
    const ticket = await prisma.supportTicket.create({
      data: {
        ticketNumber,
        userId: user ? user.id : null,
        fullName: fullName.trim(),
        email: email.trim().toLowerCase(),
        category,
        subject: subject.trim(),
        message: message.trim(),
        status: "OPEN",
        priority,
        sourceIp: clientIp,
      },
    });

    return NextResponse.json({
      success: true,
      ticketNumber: ticket.ticketNumber,
      message: "Support ticket registered successfully. Our academic and technical desk will respond via email within 2–4 hours.",
      ticket: {
        id: ticket.id,
        ticketNumber: ticket.ticketNumber,
        category: ticket.category,
        status: ticket.status,
        createdAt: ticket.createdAt,
      },
    });
  } catch (error: any) {
    console.error("Error in POST /api/v1/contact:", error);
    return NextResponse.json(
      {
        success: false,
        error: {
          code: "INTERNAL_ERROR",
          message: "Internal server error while filing support ticket.",
        },
      },
      { status: 500 }
    );
  }
});
