import { logger } from "@/lib/logger";

const PROVIDER_TIMEOUT_MS = 20000; // 20s provider timeout

/**
 * Executes evaluation with primary provider (Gemini) with 20s timeout,
 * and automatically falls back to secondary provider (Pedagogical Heuristic Engine) with 20s timeout.
 */
export async function evaluateMainsAnswer(
  question: any,
  userAnswer: string
): Promise<{ data: any; provider: "gemini" | "heuristic_fallback" }> {
  const wordCount = userAnswer.trim().split(/\s+/).filter(Boolean).length;
  const targetWords = question.wordLimit || 150;
  const maxMarks = question.marks || 10;
  const geminiApiKey = process.env.GEMINI_API_KEY;

  // 1. Try Primary Provider (Gemini API with 20s timeout)
  if (geminiApiKey) {
    try {
      const prompt = `You are a strict, veteran UPSC Civil Services Mains answer evaluator.
Evaluate the following student answer for a ${question.paperCode} question.

Question (${question.marks} Marks, ${question.wordLimit} Words Limit):
"${question.questionText}"

Ideal Framework / Official Themes:
${question.frameworkGuidance || "Comprehensive multi-dimensional analysis with constitutional, statutory, and empirical evidence."}

Student Submitted Answer (${wordCount} words):
"${userAnswer}"

Evaluate strictly on 4 UPSC parameters:
1. Introduction (Definition, context, clarity)
2. Body (Multi-dimensional aspects: legal, social, economic, administrative, environmental)
3. Value Additions (Case laws, constitutional articles, committee reports, facts)
4. Conclusion (Forward-looking, balanced, pragmatic)

Provide your response in JSON format with this exact structure:
{
  "totalScore": number (out of ${question.marks}),
  "summaryCritique": "string",
  "dimensions": [
    {"name": "Introduction & Conceptual Definition", "score": number, "maxScore": number, "feedback": "string"},
    {"name": "Multi-Dimensional Arguments", "score": number, "maxScore": number, "feedback": "string"},
    {"name": "Constitutional & Empirical Citations", "score": number, "maxScore": number, "feedback": "string"},
    {"name": "Conclusion & Way Forward", "score": number, "maxScore": number, "feedback": "string"}
  ],
  "strengths": ["string", "string"],
  "missingPoints": ["string", "string"],
  "wordCountCompliance": "UNDER" | "OPTIMAL" | "OVER"
}`;

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), PROVIDER_TIMEOUT_MS);

      const geminiRes = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${geminiApiKey}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: { responseMimeType: "application/json" },
          }),
        }
      ).finally(() => clearTimeout(timeoutId));

      if (geminiRes.ok) {
        const geminiJson = await geminiRes.json();
        const rawText = geminiJson.candidates?.[0]?.content?.parts?.[0]?.text;
        if (rawText) {
          const parsed = JSON.parse(rawText);
          return { data: parsed, provider: "gemini" };
        }
      } else {
        logger.warn("Primary Gemini provider returned non-200 status", {
          status: geminiRes.status,
        });
      }
    } catch (geminiError: any) {
      const isTimeout = geminiError.name === "AbortError";
      logger.warn(
        isTimeout
          ? "Primary Gemini provider timed out after 20s, falling back"
          : "Primary Gemini provider failed, falling back",
        { error: geminiError.message, isTimeout }
      );
    }
  }

  // 2. Fallback Provider: Pedagogical Heuristic Evaluation Engine (20s safety limit)
  logger.info("Executing fallback pedagogical heuristic evaluation engine");
  const guidanceTerms = (question.frameworkGuidance || "")
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, " ")
    .split(" ")
    .filter((w: string) => w.length > 4);

  const lowerAnswer = userAnswer.toLowerCase();
  let matchedTermsCount = 0;
  for (const term of guidanceTerms) {
    if (lowerAnswer.includes(term)) matchedTermsCount++;
  }

  let wordComplianceScore = 1.0;
  let wordStatus: "UNDER" | "OPTIMAL" | "OVER" = "OPTIMAL";
  if (wordCount < targetWords * 0.7) {
    wordComplianceScore = 0.75;
    wordStatus = "UNDER";
  } else if (wordCount > targetWords * 1.3) {
    wordComplianceScore = 0.85;
    wordStatus = "OVER";
  }

  const paragraphs = userAnswer.split(/\n+/).filter((p: string) => p.trim().length > 0);
  const hasHeadings = /body|dimensions|reasons|challenges|way forward|conclusion|recommendations/i.test(
    userAnswer
  );
  const hasCitations = /article|section|committee|report|act|judgement|v\.|survey|ministry/i.test(
    userAnswer
  );

  const introMax = maxMarks * 0.15;
  const introScore = Math.round((introMax * (paragraphs.length > 1 ? 0.75 : 0.5)) * 10) / 10;

  const bodyMax = maxMarks * 0.5;
  const keywordRatio = Math.min(1.0, (matchedTermsCount + 2) / Math.max(5, guidanceTerms.length * 0.4));
  const bodyScore =
    Math.round(
      (bodyMax * (0.5 + 0.3 * keywordRatio + (hasHeadings ? 0.2 : 0)) * wordComplianceScore) * 10
    ) / 10;

  const citationsMax = maxMarks * 0.2;
  const citationsScore = Math.round((citationsMax * (hasCitations ? 0.8 : 0.4)) * 10) / 10;

  const conclusionMax = maxMarks * 0.15;
  const conclusionScore =
    Math.round((conclusionMax * (paragraphs.length >= 3 ? 0.8 : 0.45)) * 10) / 10;

  const rawTotal = introScore + bodyScore + citationsScore + conclusionScore;
  const totalScore = Math.min(maxMarks * 0.78, Math.max(maxMarks * 0.35, Math.round(rawTotal * 10) / 10));

  const heuristicData = {
    totalScore,
    summaryCritique: `Answer demonstrates ${
      keywordRatio > 0.6 ? "solid" : "moderate"
    } thematic alignment with standard civil service expectations. ${
      hasCitations ? "Good inclusion of statutory/constitutional references." : "Needs more constitutional/statutory citations."
    }`,
    dimensions: [
      {
        name: "Introduction & Conceptual Definition",
        score: introScore,
        maxScore: introMax,
        feedback:
          paragraphs.length > 1
            ? "Clear contextual opening."
            : "Expand introductory definition into a distinct paragraph.",
      },
      {
        name: "Multi-Dimensional Arguments",
        score: bodyScore,
        maxScore: bodyMax,
        feedback: `Identified ${matchedTermsCount} syllabus-linked thematic dimensions. Structuring with headings improves readability.`,
      },
      {
        name: "Constitutional & Empirical Citations",
        score: citationsScore,
        maxScore: citationsMax,
        feedback: hasCitations
          ? "Authoritative referencing observed."
          : "Incorporate explicit Articles, Committees, or Supreme Court rulings.",
      },
      {
        name: "Conclusion & Way Forward",
        score: conclusionScore,
        maxScore: conclusionMax,
        feedback:
          paragraphs.length >= 3
            ? "Balanced concluding outlook."
            : "Conclude with an actionable constitutional vision (e.g. SDG or Directive Principles).",
      },
    ],
    strengths: [
      hasHeadings ? "Clear sectioning and structural discipline" : "Legible paragraph flow",
      wordStatus === "OPTIMAL" ? "Disciplined word limit management" : "Relevant keyword integration",
    ],
    missingPoints: [
      hasCitations ? "Incorporate latest Law Commission recommendations" : "Cite specific constitutional articles or committee reports",
      wordStatus === "UNDER" ? "Broaden analytical dimensions to reach target length" : "Synthesize arguments more compactly",
    ],
    wordCountCompliance: wordStatus,
  };

  return { data: heuristicData, provider: "heuristic_fallback" };
}
