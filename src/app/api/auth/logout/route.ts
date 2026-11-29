import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { connectDB } from "@/lib/db/connection";
import { Session } from "@/lib/db/models";
import {
  SESSION_COOKIE_NAME,
  clearSessionCookie,
  verifyCsrfOrigin,
} from "@/lib/auth/session";
import { sha256 } from "@/lib/crypto";

export const runtime = "nodejs";

export async function POST(req: Request) {
  if (!verifyCsrfOrigin(req.headers)) {
    return NextResponse.json(
      { error: { code: "forbidden", message: "CSRF origin mismatch" } },
      { status: 403 },
    );
  }
  await connectDB();
  const cookieStore = await cookies();
  const raw = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (raw) {
    await Session.deleteOne({ tokenHash: sha256(raw) }).catch(() => {});
  }
  await clearSessionCookie();
  return NextResponse.json({ ok: true });
}
