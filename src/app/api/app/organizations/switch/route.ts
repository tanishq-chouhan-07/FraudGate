import { NextResponse } from "next/server";
import { z } from "zod";
import mongoose from "mongoose";
import { connectDB } from "@/lib/db/connection";
import { Membership, Session } from "@/lib/db/models";
import { getAuthContext, verifyCsrfOrigin } from "@/lib/auth/session";

export const runtime = "nodejs";

const switchSchema = z.object({
  orgId: z.string().refine((v) => mongoose.isValidObjectId(v), "Invalid orgId"),
});

export async function POST(req: Request) {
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

  const body = await req.json().catch(() => null);
  const parsed = switchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: { code: "invalid_request", message: "Invalid orgId" } },
      { status: 400 },
    );
  }

  const membership = await Membership.findOne({
    orgId: parsed.data.orgId,
    userId: ctx.user._id,
  });
  if (!membership) {
    return NextResponse.json(
      { error: { code: "not_found", message: "Organization not found" } },
      { status: 404 },
    );
  }

  await Session.updateOne(
    { _id: ctx.sessionId },
    { $set: { activeOrgId: membership.orgId } },
  );

  return NextResponse.json({ ok: true, orgId: String(membership.orgId) });
}
