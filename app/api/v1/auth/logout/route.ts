import { NextResponse } from "next/server";
import { COOKIE_USER_ID, invalidateSession } from "@/lib/auth";
import { cookies } from "next/headers";

export const dynamic = "force-dynamic";

export async function POST() {
  const cookieStore = cookies();
  const sessionId = cookieStore.get(COOKIE_USER_ID)?.value;

  if (sessionId) {
    await invalidateSession(sessionId);
  }

  cookieStore.delete(COOKIE_USER_ID);

  return NextResponse.json({
    success: true,
    message: "Logged out successfully",
  });
}
