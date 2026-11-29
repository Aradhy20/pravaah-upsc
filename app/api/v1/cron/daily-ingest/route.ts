import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCronSecret } from "@/lib/auth";
import { getKolkataDate, dateSeededShuffle } from "@/lib/daily-quiz";

export const dynamic = "force-dynamic";

async function handleCron(request: NextRequest) {
  try {
    const expectedSecret = getCronSecret();

    // Accept cron secret ONLY via Authorization: Bearer header
    const authHeader = request.headers.get("authorization");
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return NextResponse.json(
        { success: false, error: "Unauthorized: Missing Authorization Bearer token." },
        { status: 401 }
      );
    }

    const providedSecret = authHeader.slice(7).trim();
    if (!providedSecret || providedSecret !== expectedSecret) {
      return NextResponse.json(
        { success: false, error: "Unauthorized: Invalid cron credentials." },
        { status: 401 }
      );
    }

    // 1. Calculate today in Asia/Kolkata
    const { dateString, startOfDay, endOfDay } = getKolkataDate();

    // 2. Check if Daily Quiz for today (in IST) already exists (Idempotent)
    let dailyQuiz = await prisma.dailyQuiz.findFirst({
      where: {
        quizDate: {
          gte: startOfDay,
          lte: endOfDay,
        },
      },
      include: { questions: true },
    });

    let quizCreated = false;

    if (!dailyQuiz) {
      // 3. Exclude questions used in any DailyQuiz within the last 60 days
      const sixtyDaysAgo = new Date(startOfDay.getTime() - 60 * 24 * 60 * 60 * 1000);
      const recentQuizzes = await prisma.dailyQuiz.findMany({
        where: {
          quizDate: { gte: sixtyDaysAgo },
        },
        include: { questions: { select: { questionText: true } } },
      });

      const recentlyUsedTexts = new Set(
        recentQuizzes.flatMap((q) => q.questions.map((item) => item.questionText))
      );

      // Fetch all PUBLISHED questions
      const allPublished = await prisma.question.findMany({
        where: { status: "PUBLISHED" },
        include: {
          options: true,
          explanation: true,
          paper: true,
        },
      });

      // Filter out recently used questions
      let candidatePool = allPublished.filter((q) => !recentlyUsedTexts.has(q.questionText));

      // If pool has fewer than 5 questions, fall back to all published questions to ensure quiz creation
      if (candidatePool.length < 5) {
        candidatePool = allPublished;
      }

      // Stably sort candidate pool before date-seeded shuffling
      candidatePool.sort((a, b) => a.id.localeCompare(b.id));

      // Date-seeded deterministic shuffle
      const shuffled = dateSeededShuffle(candidatePool, dateString);
      const selected = shuffled.slice(0, 5);

      if (selected.length >= 3) {
        const formattedDate = startOfDay.toLocaleDateString("en-IN", {
          timeZone: "Asia/Kolkata",
          day: "numeric",
          month: "short",
          year: "numeric",
        });

        dailyQuiz = await prisma.dailyQuiz.create({
          data: {
            quizDate: startOfDay,
            title: `Daily Prelims Diagnostic (${formattedDate})`,
            description: "5 curated high-yield questions covering core constitutional, economic, and environmental concepts.",
            totalQuestions: selected.length,
            isPublished: true,
            questions: {
              create: selected.map((q, idx) => {
                const optA = q.options.find((o) => o.optionCode === "A")?.optionText || "Option A";
                const optB = q.options.find((o) => o.optionCode === "B")?.optionText || "Option B";
                const optC = q.options.find((o) => o.optionCode === "C")?.optionText || "Option C";
                const optD = q.options.find((o) => o.optionCode === "D")?.optionText || "Option D";
                const correct = q.options.find((o) => o.isCorrect)?.optionCode || "A";

                return {
                  orderIndex: idx + 1,
                  questionText: q.questionText,
                  optionA: optA,
                  optionB: optB,
                  optionC: optC,
                  optionD: optD,
                  correctOption: correct,
                  explanation: q.explanation?.summary || "Official UPSC question and key.",
                };
              }),
            },
          },
          include: { questions: true },
        });
        quizCreated = true;
      }
    }

    // 4. Housekeeping: expire abandoned test sessions older than 48 hours
    const staleCutoff = new Date(Date.now() - 48 * 60 * 60 * 1000);
    const staleSessions = await prisma.testSession.updateMany({
      where: {
        status: "IN_PROGRESS",
        startedAt: { lt: staleCutoff },
      },
      data: {
        status: "EXPIRED",
      },
    });

    // 5. Platform Telemetry Metrics
    const [publishedCount, activeSubs, storiesCount] = await Promise.all([
      prisma.question.count({ where: { status: "PUBLISHED" } }),
      prisma.subscription.count({ where: { status: "ACTIVE" } }),
      prisma.currentAffairsStory.count({ where: { status: "PUBLISHED" } }),
    ]);

    return NextResponse.json({
      success: true,
      timestamp: new Date().toISOString(),
      cronExecution: {
        dateIST: dateString,
        dailyQuizReady: !!dailyQuiz,
        dailyQuizId: dailyQuiz?.id,
        quizNewlyCreated: quizCreated,
        staleSessionsCleaned: staleSessions.count,
        telemetry: {
          publishedQuestions: publishedCount,
          activeSubscriptions: activeSubs,
          publishedStories: storiesCount,
        },
      },
    });
  } catch (error: any) {
    console.error("Cron execution error:", error);
    return NextResponse.json(
      { success: false, error: error.message || "Cron job failed" },
      { status: 500 }
    );
  }
}

export const GET = handleCron;
export const POST = handleCron;
