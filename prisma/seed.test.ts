import { PrismaClient } from "@prisma/client";
import { assertSafeDatabaseUrl } from "../tests/helpers/safe-db.mjs";

assertSafeDatabaseUrl();

const prisma = new PrismaClient();

async function main() {
  console.log("🌱 Seeding minimal test fixtures into test database...");

  // 1. Roles
  const userRole = await prisma.role.upsert({
    where: { name: "USER" },
    update: {},
    create: { name: "USER", description: "Standard Aspirant User" },
  });

  await prisma.role.upsert({
    where: { name: "ASPIRANT" },
    update: {},
    create: { name: "ASPIRANT", description: "Standard Civil Services Aspirant" },
  });

  await prisma.role.upsert({
    where: { name: "ADMIN" },
    update: {},
    create: { name: "ADMIN", description: "System Administrator" },
  });

  // 2. Canonical Plans & Prices
  const canonicalPlans = [
    {
      code: "FREE",
      name: "Free Aspirant",
      tagline: "Essential UPSC PYQ practice with official answer keys",
      tier: 0,
      orderIndex: 1,
      prices: [
        { billingInterval: "MONTHLY", amountRupees: 0, discountPercent: 0 },
        { billingInterval: "QUARTERLY", amountRupees: 0, discountPercent: 0 },
        { billingInterval: "ANNUAL", amountRupees: 0, discountPercent: 0 },
      ],
    },
    {
      code: "PLUS",
      name: "Aspirant Plus",
      tagline: "Structured practice, verified explanations and smart revision",
      tier: 1,
      orderIndex: 2,
      prices: [
        { billingInterval: "MONTHLY", amountRupees: 149, discountPercent: 0 },
        { billingInterval: "QUARTERLY", amountRupees: 399, discountPercent: 11 },
        { billingInterval: "ANNUAL", amountRupees: 999, discountPercent: 44 },
      ],
    },
    {
      code: "PRO",
      name: "Prelims Pro",
      tagline: "Unlimited practice, full mock exam simulation and AI mentor",
      tier: 2,
      orderIndex: 3,
      prices: [
        { billingInterval: "MONTHLY", amountRupees: 299, discountPercent: 0 },
        { billingInterval: "QUARTERLY", amountRupees: 799, discountPercent: 11 },
        { billingInterval: "ANNUAL", amountRupees: 1999, discountPercent: 44 },
      ],
    },
    {
      code: "ELITE",
      name: "Mains & Interview Elite",
      tagline: "Comprehensive end-to-end preparation across all UPSC stages",
      tier: 3,
      orderIndex: 4,
      prices: [
        { billingInterval: "MONTHLY", amountRupees: 499, discountPercent: 0 },
        { billingInterval: "QUARTERLY", amountRupees: 1299, discountPercent: 13 },
        { billingInterval: "ANNUAL", amountRupees: 3499, discountPercent: 42 },
      ],
    },
  ];

  for (const p of canonicalPlans) {
    const plan = await prisma.plan.upsert({
      where: { code: p.code },
      update: {
        name: p.name,
        tagline: p.tagline,
        tier: p.tier,
        orderIndex: p.orderIndex,
        isActive: true,
      },
      create: {
        code: p.code,
        name: p.name,
        tagline: p.tagline,
        tier: p.tier,
        orderIndex: p.orderIndex,
        isActive: true,
      },
    });

    for (const pr of p.prices) {
      const existing = await prisma.planPrice.findFirst({
        where: { planId: plan.id, billingInterval: pr.billingInterval },
      });
      if (existing) {
        await prisma.planPrice.update({
          where: { id: existing.id },
          data: { amountRupees: pr.amountRupees, discountPercent: pr.discountPercent },
        });
      } else {
        await prisma.planPrice.create({
          data: {
            planId: plan.id,
            billingInterval: pr.billingInterval,
            amountRupees: pr.amountRupees,
            discountPercent: pr.discountPercent,
            currency: "INR",
            isActive: true,
          },
        });
      }
    }
  }

  // 3. Exam & ExamStage & Papers
  const exam = await prisma.exam.upsert({
    where: { code: "CSE" },
    update: {},
    create: {
      code: "CSE",
      name: "Civil Services Examination",
    },
  });

  const stage = await prisma.examStage.upsert({
    where: { id: "test-stage-prelims" },
    update: {},
    create: {
      id: "test-stage-prelims",
      examId: exam.id,
      name: "Preliminary Examination",
      orderIndex: 1,
    },
  });

  const gs1Paper = await prisma.paper.upsert({
    where: { code: "GS1" },
    update: {},
    create: {
      stageId: stage.id,
      code: "GS1",
      name: "General Studies Paper I",
      totalQuestions: 100,
      totalMarks: 200,
      durationMinutes: 120,
      positiveMark: 2.0,
      negativeMark: 0.666,
    },
  });

  const gs2Paper = await prisma.paper.upsert({
    where: { code: "GS2" },
    update: {},
    create: {
      stageId: stage.id,
      code: "GS2",
      name: "General Studies Paper II (CSAT)",
      totalQuestions: 80,
      totalMarks: 200,
      durationMinutes: 120,
      positiveMark: 2.5,
      negativeMark: 0.833,
    },
  });

  // 4. Sample GS1 Questions
  const gs1QuestionsData = [
    {
      num: 1,
      text: "With reference to the Constitution of India, which one of the following articles deals with the Right to Equality?",
      format: "SINGLE_CHOICE",
      options: [
        { code: "A", text: "Article 14", isCorrect: true },
        { code: "B", text: "Article 19", isCorrect: false },
        { code: "C", text: "Article 21", isCorrect: false },
        { code: "D", text: "Article 32", isCorrect: false },
      ],
      summary: "Article 14 guarantees equality before law and equal protection of laws.",
    },
    {
      num: 2,
      text: "Which of the following bodies is constitutional in nature according to the Constitution of India?",
      format: "SINGLE_CHOICE",
      options: [
        { code: "A", text: "Finance Commission", isCorrect: true },
        { code: "B", text: "NITI Aayog", isCorrect: false },
        { code: "C", text: "National Development Council", isCorrect: false },
        { code: "D", text: "Central Vigilance Commission", isCorrect: false },
      ],
      summary: "Finance Commission is constituted under Article 280.",
    },
  ];

  let sampleQ1Id = "";

  for (const qData of gs1QuestionsData) {
    let q = await prisma.question.findFirst({
      where: { paperId: gs1Paper.id, questionNumber: qData.num, year: 2024 },
    });

    if (!q) {
      q = await prisma.question.create({
        data: {
          paperId: gs1Paper.id,
          year: 2024,
          questionNumber: qData.num,
          questionType: "MCQ",
          questionText: qData.text,
          questionTextEn: qData.text,
          questionFormat: qData.format,
          translationStatus: "ORIGINAL_SOURCE",
          examStage: "PRELIMS",
          status: "PUBLISHED",
          difficulty: "MEDIUM",
          isStatic: true,
          options: {
            create: qData.options.map((opt, idx) => ({
              optionCode: opt.code,
              optionLabel: opt.code,
              optionText: opt.text,
              optionTextEn: opt.text,
              optionOrder: idx + 1,
              isCorrect: opt.isCorrect,
            })),
          },
          explanation: {
            create: {
              summary: qData.summary,
              detailedExplanation: `${qData.summary} Complete verified pedagogical explanation.`,
              explanationEn: qData.summary,
              explanationType: "PEDAGOGICAL",
            },
          },
        },
      });
    }
    if (qData.num === 1) sampleQ1Id = q.id;
  }

  // 5. Sample GS2 Questions
  const gs2QuestionsData = [
    {
      num: 1,
      text: "A person travels from town A to town B at 40 km/h and returns at 60 km/h. What is the average speed?",
      format: "SINGLE_CHOICE",
      options: [
        { code: "A", text: "48 km/h", isCorrect: true },
        { code: "B", text: "50 km/h", isCorrect: false },
        { code: "C", text: "52 km/h", isCorrect: false },
        { code: "D", text: "54 km/h", isCorrect: false },
      ],
      summary: "Harmonic mean: 2 * 40 * 60 / (40 + 60) = 48 km/h.",
    },
  ];

  for (const qData of gs2QuestionsData) {
    const existing = await prisma.question.findFirst({
      where: { paperId: gs2Paper.id, questionNumber: qData.num, year: 2024 },
    });
    if (!existing) {
      await prisma.question.create({
        data: {
          paperId: gs2Paper.id,
          year: 2024,
          questionNumber: qData.num,
          questionType: "MCQ",
          questionText: qData.text,
          questionTextEn: qData.text,
          questionFormat: qData.format,
          translationStatus: "ORIGINAL_SOURCE",
          examStage: "PRELIMS",
          status: "PUBLISHED",
          difficulty: "MEDIUM",
          isStatic: true,
          options: {
            create: qData.options.map((opt, idx) => ({
              optionCode: opt.code,
              optionLabel: opt.code,
              optionText: opt.text,
              optionTextEn: opt.text,
              optionOrder: idx + 1,
              isCorrect: opt.isCorrect,
            })),
          },
          explanation: {
            create: {
              summary: qData.summary,
              detailedExplanation: qData.summary,
              explanationEn: qData.summary,
              explanationType: "PEDAGOGICAL",
            },
          },
        },
      });
    }
  }

  // 6. Sample CurrentAffairsStory
  const sampleStory = await prisma.currentAffairsStory.upsert({
    where: { slug: "constitutional-developments-test-story" },
    update: {},
    create: {
      title: "Constitutional Developments in Judicial Review",
      slug: "constitutional-developments-test-story",
      summary: "Recent landmark constitutional bench judgments on federalism and governance.",
      content: "Detailed examination of Article 14 and constitutional protections...",
      sourceName: "PIB Delhi",
      sourceUrl: "https://pib.gov.in/test-article",
      status: "PUBLISHED",
    },
  });

  if (sampleQ1Id) {
    await prisma.storyQuestionLink.upsert({
      where: {
        storyId_questionId: {
          storyId: sampleStory.id,
          questionId: sampleQ1Id,
        },
      },
      update: {},
      create: {
        storyId: sampleStory.id,
        questionId: sampleQ1Id,
        relationshipRationale: "Tests constitutional provisions referenced in judicial reviews.",
      },
    });
  }

  // 7. Sample MainsQuestion
  await prisma.mainsQuestion.upsert({
    where: {
      paperCode_year_questionNumber: {
        paperCode: "GS1",
        year: 2024,
        questionNumber: 1,
      },
    },
    update: {},
    create: {
      paperCode: "GS1",
      year: 2024,
      questionNumber: 1,
      marks: 10,
      wordLimit: 150,
      theme: "Modern Indian History",
      questionText: "Evaluate the role of constitutional values in shaping India's socio-economic development.",
      frameworkGuidance: "Introduction: Define constitutional vision. Body: 3 key dimensions. Conclusion: Forward looking synthesis.",
    },
  });

  // 8. Sample InterviewQuestion
  const existingInterview = await prisma.interviewQuestion.findFirst({
    where: { topic: "Governance" },
  });
  if (!existingInterview) {
    await prisma.interviewQuestion.create({
      data: {
        questionTextEn: "What are the structural reforms needed in local self-governance institutions in India?",
        sourceType: "CANDIDATE_REPORTED",
        sourceAttribution: "Mock Interview Candidate Review",
        topic: "Governance",
        year: 2024,
        frameworkGuidance: "Structure answer across 3 Fs: Funds, Functions, Functionaries.",
      },
    });
  }

  // 9. Sample MapFeature
  const existingMap = await prisma.mapFeature.findFirst({
    where: { name: "Kaziranga National Park" },
  });
  if (!existingMap) {
    await prisma.mapFeature.create({
      data: {
        name: "Kaziranga National Park",
        nameHi: "काजीरंगा राष्ट्रीय उद्यान",
        category: "NATIONAL_PARK",
        stateOrCountry: "Assam",
        latitude: 26.5775,
        longitude: 93.1711,
        keyFacts: "Famous for the great Indian one-horned rhinoceros.",
      },
    });
  }

  // 10. Sample Test User
  const plusPlan = await prisma.plan.findUnique({ where: { code: "PLUS" } });
  const existingUser = await prisma.user.findUnique({
    where: { email: "test-aspirant@example.com" },
  });

  if (!existingUser) {
    const user = await prisma.user.create({
      data: {
        email: "test-aspirant@example.com",
        fullName: "Test Aspirant",
        passwordHash: "$2b$10$abcdefghijklmnopqrstuvwxyz0123456789dummyhashfortesting",
        roleId: userRole.id,
        profile: {
          create: {
            preferredLanguage: "en",
            targetYear: 2025,
            optionalSubject: "Political Science",
          },
        },
      },
    });

    if (plusPlan) {
      await prisma.subscription.create({
        data: {
          userId: user.id,
          planId: plusPlan.id,
          billingInterval: "MONTHLY",
          status: "ACTIVE",
          currentPeriodStart: new Date(),
          currentPeriodEnd: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        },
      });
    }
  }

  // 11. Sample Test & TestQuestions
  const testRecord = await prisma.test.upsert({
    where: { id: "test-gs1-mock" },
    update: {},
    create: {
      id: "test-gs1-mock",
      paperId: gs1Paper.id,
      title: "Prelims GS1 Diagnostic Mock Test",
      description: "Standard 2-Question Sample Diagnostic Test",
      isFullPaper: false,
      year: 2024,
    },
  });

  const sampleGs1Questions = await prisma.question.findMany({
    where: { paperId: gs1Paper.id },
    take: 2,
    orderBy: { questionNumber: "asc" },
  });

  for (let i = 0; i < sampleGs1Questions.length; i++) {
    await prisma.testQuestion.upsert({
      where: {
        testId_questionId: {
          testId: testRecord.id,
          questionId: sampleGs1Questions[i].id,
        },
      },
      update: {},
      create: {
        testId: testRecord.id,
        questionId: sampleGs1Questions[i].id,
        orderIndex: i + 1,
      },
    });
  }

  // 12. Sample DailyQuiz
  const todayDate = new Date();
  todayDate.setUTCHours(0, 0, 0, 0);

  await prisma.dailyQuiz.upsert({
    where: { quizDate: todayDate },
    update: {},
    create: {
      quizDate: todayDate,
      title: "Daily Prelims Practice Drill",
      description: "Daily high-yield Prelims questions",
      totalQuestions: 2,
      isPublished: true,
      questions: {
        create: [
          {
            orderIndex: 1,
            questionText: "Which Article guarantees equality before law in the Indian Constitution?",
            optionA: "Article 14",
            optionB: "Article 19",
            optionC: "Article 21",
            optionD: "Article 32",
            correctOption: "A",
            explanation: "Article 14 guarantees equality before law and equal protection of laws.",
          },
          {
            orderIndex: 2,
            questionText: "Under which Article is the Finance Commission constituted?",
            optionA: "Article 280",
            optionB: "Article 324",
            optionC: "Article 352",
            optionD: "Article 360",
            correctOption: "A",
            explanation: "Finance Commission is constituted under Article 280 by the President.",
          },
        ],
      },
    },
  });

  console.log("✅ Minimal test fixtures seeded successfully.");
}

main()
  .catch((e) => {
    console.error("❌ Error seeding test database:", e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
