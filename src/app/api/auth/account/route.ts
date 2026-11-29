import { NextResponse } from "next/server";
import { connectDB } from "@/lib/db/connection";
import { User, Session, Membership } from "@/lib/db/models";
import { getAuthContext, clearSessionCookie, verifyCsrfOrigin } from "@/lib/auth/session";

export const runtime = "nodejs";

export async function DELETE(req: Request) {
  if (!verifyCsrfOrigin(req.headers)) {
    return NextResponse.json(
      { error: { code: "forbidden", message: "CSRF origin mismatch" } },
      { status: 403 },
    );
  }

  await connectDB();
  const ctx = await getAuthContext();
  if (!ctx) {
    return NextResponse.json(
      { error: { code: "unauthorized", message: "Authentication required" } },
      { status: 401 },
    );
  }

  await Membership.deleteMany({ userId: ctx.user._id });
  await Session.deleteMany({ userId: ctx.user._id });
  await User.deleteOne({ _id: ctx.user._id });
  await clearSessionCookie();

  return NextResponse.json({ ok: true });
}
