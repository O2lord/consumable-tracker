import { NextResponse } from "next/server";

// GET /api/version -> the build now being served. Open tabs compare it with their own to offer a reload.
export function GET() {
  return NextResponse.json({ version: process.env.NEXT_PUBLIC_APP_BUILD_ID ?? "" }, { headers: { "Cache-Control": "no-store" } });
}
