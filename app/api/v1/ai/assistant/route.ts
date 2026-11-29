import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { RAGEngine } from "@/lib/services/rag-engine";
import { compose, withRateLimit, withValidation } from "@/lib/api/with-handler";

export const dynamic = "force-dynamic";

const assistantSchema = z.object({
  query: z.string().trim().min(1, "A non-empty query string is required."),
  examFamily: z.string().optional().default("CSE"),
  year: z.union([z.number(), z.string()]).optional(),
  subject: z.string().optional(),
  maxResults: z.union([z.number(), z.string()]).optional().default(5),
});

type AssistantInput = z.infer<typeof assistantSchema>;

export const POST = compose<AssistantInput>(
  withValidation(assistantSchema),
  withRateLimit("ai")
)(async (_request: NextRequest, { body }) => {
  try {
    const { query, examFamily, year, subject, maxResults } = body!;

    const ragResult = await RAGEngine.query({
      query,
      examFamily: examFamily || "CSE",
      year: year ? parseInt(String(year), 10) : undefined,
      subject: subject || undefined,
      maxResults: maxResults ? parseInt(String(maxResults), 10) : 5,
    });

    return NextResponse.json({
      success: true,
      data: ragResult,
    });
  } catch (error: any) {
    console.error("Error in POST /api/v1/ai/assistant:", error);
    return NextResponse.json(
      {
        success: false,
        error: {
          code: "INTERNAL_ERROR",
          message: error.message || "Failed to process RAG query",
        },
      },
      { status: 500 }
    );
  }
});
