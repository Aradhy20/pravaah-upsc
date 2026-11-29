import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getAuthenticatedUser } from "@/lib/auth";
import {
  checkAiCreditAllowance,
  deductAiCredit,
  getOrCreateUsageLedger,
} from "@/lib/entitlements";
import { logger } from "@/lib/logger";
import { evaluateMainsAnswer } from "@/lib/mains-evaluation";

export const dynamic = "force-dynamic";

/**
 * Background worker task executing evaluation and updating BackgroundJob record.
 */
async function processEvaluationAsync(
  jobId: string,
  userId: string,
  question: any,
  userAnswer: string
): Promise<void> {
  const startTime = Date.now();
  try {
    await prisma.backgroundJob.update({
      where: { id: jobId },
      data: { status: "RUNNING" },
    });

    const { data: evaluationResult, provider } = await evaluateMainsAnswer(question, userAnswer);

    const durationMs = Date.now() - startTime;

    await prisma.backgroundJob.update({
      where: { id: jobId },
      data: {
        status: "SUCCESS",
        summary: JSON.stringify({
          ...evaluationResult,
          evaluationProvider: provider,
        }),
        durationMs,
        completedAt: new Date(),
      },
    });

    // Deduct evaluation credit upon successful completion
    await deductAiCredit(userId, "MAINS_EVALUATION");

    logger.info("Mains evaluation background job succeeded", {
      jobId,
      userId,
      provider,
      durationMs,
    });
  } catch (err: any) {
    const durationMs = Date.now() - startTime;
    logger.error("Mains evaluation background job failed", err, { jobId, userId });

    await prisma.backgroundJob.update({
      where: { id: jobId },
      data: {
        status: "FAILED",
        errorDetails: err.message || "Failed to complete evaluation",
        durationMs,
        completedAt: new Date(),
      },
    });
  }
}

export async function POST(request: NextRequest) {
  try {
    const user = await getAuthenticatedUser(request);
    if (!user) {
      return NextResponse.json(
        { success: false, error: { code: "UNAUTHORIZED", message: "Authentication required to evaluate answers" } },
        { status: 401 }
      );
    }

    const body = await request.json().catch(() => ({}));
    const { mainsQuestionId, userAnswer } = body;

    if (!mainsQuestionId || !userAnswer || typeof userAnswer !== "string") {
      return NextResponse.json(
        { success: false, error: { code: "VALIDATION_ERROR", message: "mainsQuestionId and userAnswer string are required" } },
        { status: 400 }
      );
    }

    const question = await prisma.mainsQuestion.findUnique({
      where: { id: mainsQuestionId },
    });

    if (!question) {
      return NextResponse.json(
        { success: false, error: { code: "NOT_FOUND", message: "Mains question not found" } },
        { status: 404 }
      );
    }

    const words = userAnswer.trim().split(/\s+/).filter(Boolean);
    if (words.length < 30) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: "ANSWER_TOO_SHORT",
            message: "Answer is too short for meaningful UPSC evaluation (minimum 30 words required).",
          },
        },
        { status: 400 }
      );
    }

    // 1. Verify user daily usage and periodic credit allowance
    const creditCheck = await checkAiCreditAllowance(user.id, "MAINS_EVALUATION");
    if (!creditCheck.allowed) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: "CREDIT_LIMIT_REACHED",
            message:
              "You have reached your included Mains Answer Evaluation credits for this billing period. Upgrade to Aspirant Pro/Elite for more credits.",
            usage: creditCheck,
          },
        },
        { status: 403 }
      );
    }

    // Verify UserUsageLedger
    const ledger = await getOrCreateUsageLedger(user.id);
    if (ledger.mainsEvaluationsLimit > 0 && ledger.mainsEvaluationsUsed >= ledger.mainsEvaluationsLimit) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: "DAILY_LIMIT_REACHED",
            message: "Daily evaluation limit reached. Please try again tomorrow.",
          },
        },
        { status: 403 }
      );
    }

    // 2. Create BackgroundJob record in QUEUED status
    const job = await prisma.backgroundJob.create({
      data: {
        jobType: "MAINS_EVALUATION",
        status: "QUEUED",
        summary: null,
        startedAt: new Date(),
      },
    });

    // 3. Initiate asynchronous execution without blocking response
    // In Node.js / Next.js server runtime, this continues processing in the event loop
    processEvaluationAsync(job.id, user.id, question, userAnswer).catch((err) => {
      logger.error("Unhandled error in processEvaluationAsync", err, { jobId: job.id });
    });

    // 4. Return 202 Accepted with jobId for client polling
    return NextResponse.json(
      {
        success: true,
        jobId: job.id,
        status: "QUEUED",
        message: "Answer evaluation submitted. Poll /api/v1/jobs/[id] for completion status.",
      },
      { status: 202 }
    );
  } catch (error: any) {
    logger.error("Error initiating mains evaluation job", error);
    return NextResponse.json(
      { success: false, error: { code: "EVALUATION_INIT_FAILED", message: error.message } },
      { status: 500 }
    );
  }
}
