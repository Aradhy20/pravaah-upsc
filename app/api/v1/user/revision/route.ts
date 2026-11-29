import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getAuthenticatedUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const user = await getAuthenticatedUser(request);
    if (!user) {
      return NextResponse.json(
        { success: false, error: { code: "UNAUTHORIZED", message: "Sign in required to view revision queue." } },
        { status: 401 }
      );
    }

    const items = await prisma.reviewSchedule.findMany({
      where: {
        userId: user.id,
        isResolved: false,
      },
      orderBy: { nextReviewDate: "asc" },
      include: {
        question: {
          include: {
            paper: true,
            options: { orderBy: { optionCode: "asc" } },
            explanation: true,
            topics: {
              include: {
                topic: { include: { subject: true } },
              },
            },
          },
        },
      },
    });

    const data = items.map((item) => ({
      scheduleId: item.id,
      repetitionCount: item.repetitionCount,
      intervalDays: item.intervalDays,
      easeFactor: item.easeFactor,
      nextReviewDate: item.nextReviewDate,
      question: {
        id: item.question.id,
        year: item.question.year,
        questionNumber: item.question.questionNumber,
        paperCode: item.question.paper.code,
        questionText: item.question.questionText,
        subject: item.question.topics[0]?.topic?.subject?.name || "General Studies",
        topic: item.question.topics[0]?.topic?.name || "Concept",
        options: item.question.options.map((o) => ({
          code: o.optionCode,
          text: o.optionText,
          isCorrect: o.isCorrect,
        })),
        correctOption: item.question.options.find((o) => o.isCorrect)?.optionCode || "A",
        explanation: item.question.explanation
          ? {
              summary: item.question.explanation.summary,
              detailedExplanation: item.question.explanation.detailedExplanation,
              eliminationTechnique: item.question.explanation.eliminationTechnique,
              sourceCitation: item.question.explanation.sourceCitation,
            }
          : null,
      },
    }));

    return NextResponse.json({
      success: true,
      data,
      meta: { total: data.length },
    });
  } catch (error: any) {
    console.error("Error in GET /api/v1/user/revision:", error);
    return NextResponse.json(
      { success: false, error: { code: "REVISION_FETCH_FAILED", message: error.message } },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const user = await getAuthenticatedUser(request);
    if (!user) {
      return NextResponse.json(
        { success: false, error: { code: "UNAUTHORIZED", message: "Sign in required to update revision queue." } },
        { status: 401 }
      );
    }
    const body = await request.json().catch(() => ({}));
    const { scheduleId, questionId, action } = body;

    const whereClause: any = { userId: user.id };
    if (scheduleId) whereClause.id = scheduleId;
    else if (questionId) whereClause.questionId = questionId;
    else {
      return NextResponse.json(
        { success: false, error: { code: "INVALID_PAYLOAD", message: "scheduleId or questionId is required" } },
        { status: 400 }
      );
    }

    const item = await prisma.reviewSchedule.findFirst({
      where: whereClause,
    });

    if (!item) {
      return NextResponse.json(
        { success: false, error: { code: "NOT_FOUND", message: "Review schedule entry not found." } },
        { status: 404 }
      );
    }

    if (action === "resolve") {
      await prisma.reviewSchedule.update({
        where: { id: item.id },
        data: {
          isResolved: true,
          updatedAt: new Date(),
        },
      });

      return NextResponse.json({
        success: true,
        message: "Question marked as resolved/mastered from revision queue.",
      });
    }

    // Fixed interval progression (1, 3, 7, 14, 30 days)
    const FIXED_INTERVALS = [1, 3, 7, 14, 30];
    const nextRepetition = item.repetitionCount + 1;
    const intervalDays = FIXED_INTERVALS[Math.min(nextRepetition - 1, FIXED_INTERVALS.length - 1)] || 30;
    const nextReviewDate = new Date(Date.now() + intervalDays * 86400000);

    const updated = await prisma.reviewSchedule.update({
      where: { id: item.id },
      data: {
        repetitionCount: nextRepetition,
        intervalDays,
        nextReviewDate,
        updatedAt: new Date(),
      },
    });

    return NextResponse.json({
      success: true,
      message: `Question rescheduled via spaced repetition for review in ${intervalDays} day(s).`,
      data: {
        scheduleId: updated.id,
        repetitions: updated.repetitionCount,
        intervalDays: updated.intervalDays,
        nextReviewDate: updated.nextReviewDate,
        isResolved: updated.isResolved,
      },
    });
  } catch (error: any) {
    console.error("Error in POST /api/v1/user/revision:", error);
    return NextResponse.json(
      { success: false, error: { code: "REVISION_UPDATE_FAILED", message: error.message } },
      { status: 500 }
    );
  }
}
