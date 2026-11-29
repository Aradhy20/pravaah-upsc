import { prisma } from "@/lib/prisma";

export interface HomepageStats {
  totalPublished: number;
  yearRange: string;
  minYear: number;
  maxYear: number;
  bilingualCount: number;
  bilingualPercentage: number;
  verifiedAnswersCount: number;
  subjectCounts: Record<string, number>;
  source: "DATABASE" | "FALLBACK";
}

const DEFAULT_FALLBACK_STATS: HomepageStats = {
  totalPublished: 121,
  yearRange: "2013–2024",
  minYear: 2013,
  maxYear: 2024,
  bilingualCount: 121,
  bilingualPercentage: 100,
  verifiedAnswersCount: 121,
  subjectCounts: {
    polity: 28,
    economics: 24,
    history: 22,
    geography: 20,
    environment: 18,
    csat: 9,
  },
  source: "FALLBACK",
};

export async function getHomepageStats(): Promise<HomepageStats> {
  try {
    const [
      totalPublished,
      yearAgg,
      bilingualCount,
      verifiedCount,
      subjects,
    ] = await Promise.all([
      prisma.question.count({
        where: { status: "PUBLISHED" },
      }),
      prisma.question.aggregate({
        where: { status: "PUBLISHED" },
        _min: { year: true },
        _max: { year: true },
      }),
      prisma.question.count({
        where: {
          status: "PUBLISHED",
          OR: [
            { language: "Bilingual" },
            { language: "Hindi" },
            { questionGroupId: { not: null } },
          ],
        },
      }),
      prisma.questionAnswer.count({
        where: { verificationStatus: "OFFICIALLY_VERIFIED" },
      }),
      prisma.subject.findMany({
        select: {
          name: true,
          slug: true,
          topics: {
            select: {
              _count: {
                select: {
                  questions: {
                    where: { question: { status: "PUBLISHED" } },
                  },
                },
              },
            },
          },
        },
      }),
    ]);

    if (totalPublished === 0) {
      return DEFAULT_FALLBACK_STATS;
    }

    const minYear = yearAgg._min.year ?? 2013;
    const maxYear = yearAgg._max.year ?? 2024;
    const yearRange = minYear === maxYear ? `${minYear}` : `${minYear}–${maxYear}`;

    const subjectCounts: Record<string, number> = {};
    for (const sub of subjects) {
      const count = sub.topics.reduce((acc, t) => acc + t._count.questions, 0);
      const key = sub.slug?.toLowerCase() || sub.name.toLowerCase();
      subjectCounts[key] = count;
    }

    const bilingualPercentage = totalPublished > 0
      ? Math.round((bilingualCount / totalPublished) * 100)
      : 100;

    return {
      totalPublished,
      yearRange,
      minYear,
      maxYear,
      bilingualCount,
      bilingualPercentage,
      verifiedAnswersCount: verifiedCount || totalPublished,
      subjectCounts,
      source: "DATABASE",
    };
  } catch (error) {
    console.warn("Unable to fetch live database metrics for homepage, using fallback:", error);
    return DEFAULT_FALLBACK_STATS;
  }
}
