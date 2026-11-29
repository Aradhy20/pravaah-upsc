import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getAuthenticatedUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const user = await getAuthenticatedUser(request);
    if (!user) {
      return NextResponse.json(
        { success: false, error: { code: "UNAUTHORIZED", message: "Authentication required to query job status" } },
        { status: 401 }
      );
    }

    const jobId = params?.id;
    if (!jobId) {
      return NextResponse.json(
        { success: false, error: { code: "INVALID_JOB_ID", message: "Job ID parameter is required" } },
        { status: 400 }
      );
    }

    const job = await prisma.backgroundJob.findUnique({
      where: { id: jobId },
    });

    if (!job) {
      return NextResponse.json(
        { success: false, error: { code: "NOT_FOUND", message: `Job '${jobId}' not found` } },
        { status: 404 }
      );
    }

    let parsedResult: any = null;
    if (job.status === "SUCCESS" && job.summary) {
      try {
        parsedResult = JSON.parse(job.summary);
      } catch {
        parsedResult = job.summary;
      }
    }

    return NextResponse.json({
      success: true,
      job: {
        id: job.id,
        jobType: job.jobType,
        status: job.status, // "QUEUED" | "RUNNING" | "SUCCESS" | "FAILED"
        durationMs: job.durationMs,
        startedAt: job.startedAt,
        completedAt: job.completedAt,
        result: parsedResult,
        error: job.errorDetails || null,
      },
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: { code: "JOB_QUERY_FAILED", message: error.message } },
      { status: 500 }
    );
  }
}
