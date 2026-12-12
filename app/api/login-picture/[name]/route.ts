import { NextResponse } from "next/server";
import { getObject } from "@/server/storage/s3";

// GET /api/login-picture/<name> -> one picture of the sign-in page. Public: it is shown before anyone signs in.
// Only names the app itself generates are passed on to storage, so nothing else in it can be asked for.

const NAME = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$/;
const TYPES: Record<string, string> = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" };

export async function GET(_request: Request, { params }: { params: Promise<{ name: string }> }) {
  const { name } = await params;
  const ext = name.match(NAME)?.[1];
  if (!ext) return new NextResponse(null, { status: 404 });

  try {
    const stored = await getObject(name);
    if (!stored) return new NextResponse(null, { status: 404 });
    return new NextResponse(stored.body, {
      headers: {
        "Content-Type": TYPES[ext],
        "X-Content-Type-Options": "nosniff",
        // A name is never reused for another picture.
        "Cache-Control": "public, max-age=31536000, immutable",
      },
    });
  } catch (err) {
    console.error("[login-picture]", err);
    return new NextResponse(null, { status: 502 });
  }
}
